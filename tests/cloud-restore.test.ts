// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { CloudService, restoreOnlyFetch } from '../src/main/services/cloud-service';

afterEach(() => { vi.unstubAllGlobals(); });

it.each(['complete', 'truncated', 'duplicate', 'changed'] as const)(
  'verifies a %s paginated Cloud restore before releasing the initial restore gate',
  async (scenario) => {
    const database = new DatabaseService(':memory:');
    const service = new CloudService(database, new TestCredentialCipher(), {
      platform: 'windows', restoreOnly: true, projectUrl: 'https://example.supabase.co',
      publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz',
    });
    const profile = { id: 'profile', student_id: 'TEST', label: 'Synthetic' };
    const records = Array.from({ length: 1153 }, (_, index) => ({
      entity_id: String(index).padStart(4, '0'), entity_type: 'grade_component', revision: 2,
      payload: { score: index }, field_versions: {}, deleted_at: null,
    }));
    const offsets: number[] = [];
    let cursorReads = 0;
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (request: Request) => {
      const url = new URL(request.url);
      requests.push(request.method + ' ' + url.pathname);
      const response = (body: unknown, count?: number) => new Response(
        request.method === 'HEAD' ? null : JSON.stringify(body),
        { headers: { 'Content-Type': 'application/json', 'Content-Range': '*/' + (count ?? 1) } },
      );
      switch (url.pathname) {
        case '/auth/v1/token':
          return response({ access_token: 'test', refresh_token: 'test', expires_in: 3600,
            token_type: 'bearer', user: { id: 'user', email: 'test@example.test' } });
        case '/auth/v1/logout': return response({});
        case '/rest/v1/rpc/get_tendo_cloud_schema_version': return response(16);
        case '/rest/v1/tendo_workspaces': return response({ generation: 1 });
        case '/rest/v1/tarumt_profiles': return response([profile]);
        case '/rest/v1/sync_changes':
          cursorReads++;
          return response([{ sequence: scenario === 'changed' && cursorReads > 1 ? 43 : 42 }]);
        case '/rest/v1/workspace_records': {
          if (request.method === 'HEAD') return response(null, records.length);
          expect(url.searchParams.get('order')).toBe('entity_type.asc,entity_id.asc');
          const start = Number(url.searchParams.get('offset'));
          offsets.push(start);
          const end = start + Math.min(200, Number(url.searchParams.get('limit')));
          const rows = records.slice(start, end);
          if (start === 1000 && scenario === 'truncated') return response([], records.length);
          if (start === 1000 && scenario === 'duplicate') rows[0] = records[0];
          return response(rows, records.length);
        }
        default: throw new Error('Unexpected Cloud request');
      }
    });
    try {
      const result = await service.signIn({ email: 'test@example.test', password: 'synthetic' });
      expect(offsets).toEqual([0, 200, 400, 600, 800, 1000]);
      const complete = scenario === 'complete';
      expect(result.ok).toBe(complete);
      expect(database.getCloudInstallationBinding()).toMatchObject({ syncPaused: true, initialCloudRestore: !complete });
      expect(database.listSyncRecordVersions(profile.id)).toHaveLength(complete ? records.length : 0);
      expect(database.getSyncState(profile.id).pullCursor).toBe(complete ? 42 : 0);
      expect((await service.resumeSync()).ok).toBe(false);
      service.queueLocalChanges(profile.id);
      await service.syncAccount(profile.id);
      expect(database.listPendingSyncMutations(profile.id)).toEqual([]);
      expect(requests.some(request => request.includes('register_tendo_device'))).toBe(false);
    } finally {
      await service.dispose();
      database.close();
    }
  },
);

it('blocks direct Cloud mutations while the recovery lock is active', async () => {
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  for (const endpoint of ['tarumt_profiles', 'rpc/erase_tendo_workspace', 'rpc/apply_workspace_record_mutation']) {
    await expect(restoreOnlyFetch('https://example.supabase.co/rest/v1/' + endpoint, { method: 'POST' }))
      .rejects.toThrow('Cloud writes are disabled');
  }
  expect(network).not.toHaveBeenCalled();
});
