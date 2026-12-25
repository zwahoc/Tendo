// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { CloudService, deriveSupabaseProjectRef, normalizeCloudConfiguration, realtimeTargetAccount, reconcilePendingCreate } from '../src/main/services/cloud-service';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { plannerSyncPayload } from '../src/shared/planner-sync';

describe('Planner replication', () => {
  it.each(['null', 'omitted'])('does not echo %s optional fields after a Cloud pull', async (format) => {
    const db = new DatabaseService(':memory:');
    try {
      const account = db.upsertCloudProfileShell({ id: 'profile', studentId: 'DEMO', label: 'Demo',
        fullName: null, preferredDeviceId: null, preferredDeviceModel: null });
      const accountId = account.id;
      const now = '2026-12-22T21:00:00.000Z';
      const link = { accountId, cloudUserId: 'user', cloudProfileId: 'profile', cloudDeviceId: 'device', linkedAt: now };
      db.saveCloudInstallationBinding({ ...link, projectUrl: 'https://example.supabase.co', projectRef: 'example',
        email: 'demo@example.test', generation: 1, syncPaused: false, initialCloudRestore: false, boundAt: now });
      db.saveCloudLink(link);
      const item = { id: 'test', accountId, semesterId: db.getCurrentSemester(accountId)!.id,
        title: 'Sync test', type: 'assignment' as const, status: 'planned' as const, priority: 'none' as const,
        courseCode: null, dueDate: '2027-01-06', dueTime: null, notes: '', link: null, submissionUrl: null,
        attachmentPaths: [], createdAt: now, updatedAt: now };
      const payload = plannerSyncPayload(item);
      if (format === 'omitted') {
        delete payload.reminders;
        delete payload.officialExamLink;
      }
      const cloud = { sequence: 1, entityType: 'planner_item' as const, entityId: item.id, revision: 1,
        fieldVersions: {}, deleted: false, payload, payloadHash: null };
      db.applyWorkspaceCloudChanges(accountId, [cloud], 1);
      const service = new CloudService(db, new TestCredentialCipher());
      const create = { accountId, mutationId: 'create', entityType: 'planner_item' as const, entityId: item.id,
        operation: 'create' as const, baseRevision: null, payload: plannerSyncPayload(item),
        changedFields: ['title'], createdAt: now, attemptCount: 0, lastError: null };
      expect(reconcilePendingCreate(create, cloud)).toEqual({ action: 'acknowledge', changedFields: [] });
      const rpc = vi.fn();
      const worker = service as unknown as {
        pushWorkspaceMutations(client: { rpc: typeof rpc }, id: string, profile: typeof link): Promise<void>;
        reconcilePendingMutations(id: string, changes: typeof cloud[]): void;
      };
      const stale = { ...create, operation: 'update' as const, baseRevision: 1,
        changedFields: ['reminders', 'officialExamLink'], payload };
      db.enqueueSyncMutation(stale);
      await worker.pushWorkspaceMutations({ rpc }, accountId, link);
      expect(rpc).not.toHaveBeenCalled();
      expect(db.getPendingSyncMutation(accountId, 'planner_item', item.id)).toBeNull();
      db.enqueueSyncMutation(stale);
      const incoming = { ...cloud, revision: 2, sequence: 2, payload: { ...payload, status: 'started' } };
      worker.reconcilePendingMutations(accountId, [incoming]);
      db.applyWorkspaceCloudChanges(accountId, [incoming], 2);
      expect(db.getPlannerItem(accountId, item.id)?.status).toBe('started');
      service.queueLocalChanges(accountId);
      expect(db.getPendingSyncMutation(accountId, 'planner_item', item.id)).toBeNull();
      db.savePlannerItem({ ...item, status: 'started', title: 'Mac confirmed', reminders: [] });
      service.queueLocalChanges(accountId);
      expect(db.getPendingSyncMutation(accountId, 'planner_item', item.id)?.changedFields.sort())
        .toEqual(['reminders', 'title']);
    } finally {
      db.close();
    }
  });
});

describe('Cloud configuration', () => {
  it('normalizes the public project URL and derives its project reference', () => {
    expect(normalizeCloudConfiguration({
      projectUrl: 'https://AbCdEf.supabase.co/',
      publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz',
    })).toEqual({
      projectUrl: 'https://abcdef.supabase.co',
      publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz',
      projectRef: 'abcdef',
      source: 'settings',
    });
    expect(deriveSupabaseProjectRef('https://abcdef.supabase.co')).toBe('abcdef');
  });

  it('rejects administrator-looking or malformed configuration', () => {
    expect(() => normalizeCloudConfiguration({
      projectUrl: 'https://user:password@example.supabase.co',
      publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz',
    })).toThrow('only the public');
    expect(() => normalizeCloudConfiguration({
      projectUrl: 'https://example.supabase.co',
      publishableKey: 'sb_secret_do-not-accept-this-key',
    })).toThrow('publishable key');
  });

  it('allows an HTTP localhost project for local Supabase development only', () => {
    expect(normalizeCloudConfiguration({
      projectUrl: 'http://127.0.0.1:54321',
      publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz',
    })).toMatchObject({ projectUrl: 'http://127.0.0.1:54321', projectRef: null });
    expect(() => normalizeCloudConfiguration({
      projectUrl: 'http://example.supabase.co',
      publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz',
    })).toThrow('HTTPS');
  });

  it('queues local aggregate changes while synchronization is paused', () => {
    const database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({
      id: accountId, label: 'Main', studentId: '24CLOUD', fullName: null, email: null,
      campusCode: null, deviceId: 'tarumt-device', deviceModel: 'Mac', encryptedPassword: 'encrypted',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null,
    });
    database.saveCloudInstallationBinding({
      projectUrl: 'https://example.supabase.co', projectRef: 'example',
      cloudUserId: '10000000-0000-4000-8000-000000000001', email: 'owner@example.test',
      cloudDeviceId: '30000000-0000-4000-8000-000000000001', generation: 4,
      syncPaused: true, initialCloudRestore: false, boundAt: '2026-08-25T00:00:00.000Z',
    });
    database.saveCloudLink({
      accountId, cloudUserId: '10000000-0000-4000-8000-000000000001',
      cloudProfileId: '20000000-0000-4000-8000-000000000001',
      cloudDeviceId: '30000000-0000-4000-8000-000000000001', linkedAt: '2026-08-25T00:00:00.000Z',
    });
    const now = '2026-08-25T00:00:00.000Z';
    database.savePlannerItem({
      id: 'planner-paused', accountId, type: 'assignment', title: 'Offline report', courseCode: null,
      dueDate: '2026-09-01', dueTime: null, priority: 'none', status: 'planned', notes: '',
      link: null, submissionUrl: null, attachmentPaths: [], createdAt: now, updatedAt: now,
    });
    const service = new CloudService(database, new TestCredentialCipher(), { deviceLabel: 'Test Mac', platform: 'macos' });
    service.queueLocalChanges(accountId);
    expect(database.listPendingSyncMutations(accountId)).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityType: 'planner_item', entityId: 'planner-paused', generation: 4 }),
      expect.objectContaining({ entityType: 'semester_state', entityId: 'state', generation: 4 }),
    ]));
    database.close();
  });

  it('finishes an immediate synchronization cycle before Resume sync returns', async () => {
    const database = new DatabaseService(':memory:');
    database.saveCloudInstallationBinding({
      projectUrl: 'https://example.supabase.co', projectRef: 'example',
      cloudUserId: '10000000-0000-4000-8000-000000000001', email: 'owner@example.test',
      cloudDeviceId: '30000000-0000-4000-8000-000000000001', generation: 1,
      syncPaused: true, initialCloudRestore: false, boundAt: '2026-08-25T00:00:00.000Z',
    });
    const service = new CloudService(database, new TestCredentialCipher(), {
      deviceLabel: 'Test Mac', platform: 'macos',
    });
    const internals = service as unknown as {
      ensureRealtimeSubscription: () => Promise<void>;
      syncLinkedAccounts: () => Promise<void>;
    };
    internals.ensureRealtimeSubscription = vi.fn().mockResolvedValue(undefined);
    internals.syncLinkedAccounts = vi.fn().mockResolvedValue(undefined);

    const result = await service.resumeSync();

    expect(internals.syncLinkedAccounts).toHaveBeenCalledOnce();
    expect(database.getCloudInstallationBinding()?.syncPaused).toBe(false);
    expect(result.ok).toBe(true);
    database.close();
  });

  it('rebases an upgraded-device create when the Cloud Record already exists', () => {
    const mutation = {
      mutationId: 'mutation', accountId: 'account', entityType: 'attendance_detail_record' as const,
      entityId: 'BMCS2003', operation: 'create' as const, baseRevision: null,
      changedFields: ['courseCode', 'updatedAt'],
      payload: { courseCode: 'BMCS2003', updatedAt: '2026-08-25T02:00:00Z' },
      createdAt: '2026-08-25T02:00:00Z', attemptCount: 8, lastError: 'already exists', generation: 1,
    };
    const cloud = {
      sequence: 10, entityType: 'attendance_detail_record' as const, entityId: 'BMCS2003',
      revision: 2, fieldVersions: { courseCode: 1, updatedAt: 2 }, deleted: false,
      payload: { courseCode: 'BMCS2003', updatedAt: '2026-08-25T01:00:00Z' }, payloadHash: 'cloud',
    };
    expect(reconcilePendingCreate(mutation, cloud)).toEqual({ action: 'acknowledge', changedFields: [] });
    expect(reconcilePendingCreate({ ...mutation, payload: cloud.payload }, cloud)).toEqual({ action: 'acknowledge', changedFields: [] });
    expect(reconcilePendingCreate({
      ...mutation,
      payload: { ...mutation.payload, courseCode: 'BMCS3003' },
    }, cloud)).toEqual({ action: 'rebase', changedFields: ['courseCode'] });
  });

  it('routes Realtime wakeups only to the linked account in the active generation', () => {
    const binding = { projectUrl: 'https://example.supabase.co', projectRef: 'example', cloudUserId: 'user', email: 'owner@example.test', cloudDeviceId: 'device', generation: 3, syncPaused: false, initialCloudRestore: false, boundAt: '2026-08-25' };
    const links = [{ accountId: 'local-account', cloudUserId: 'user', cloudProfileId: 'profile', cloudDeviceId: 'device', linkedAt: '2026-08-25' }];
    expect(realtimeTargetAccount({ generation: 3, tarumt_profile_id: 'profile' }, binding, links)).toBe('local-account');
    expect(realtimeTargetAccount({ generation: 2, tarumt_profile_id: 'profile' }, binding, links)).toBeNull();
    expect(realtimeTargetAccount({ generation: 3, tarumt_profile_id: 'other' }, binding, links)).toBeNull();
    expect(realtimeTargetAccount({ generation: 3, tarumt_profile_id: 'profile' }, { ...binding, syncPaused: true }, links)).toBeNull();
  });

  it('keeps unresolved records out of the upload queue while unrelated changes continue', () => {
    const database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    const cloudUserId = '10000000-0000-4000-8000-000000000001';
    const cloudDeviceId = '30000000-0000-4000-8000-000000000001';
    const now = '2026-08-25T00:00:00.000Z';
    database.upsertAccount({
      id: accountId, label: 'Main', studentId: '25CONFLICT', fullName: null, email: null,
      campusCode: null, deviceId: 'tarumt-device', deviceModel: 'Mac', encryptedPassword: 'encrypted',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null,
    });
    database.saveCloudInstallationBinding({
      projectUrl: 'https://example.supabase.co', projectRef: 'example', cloudUserId,
      email: 'owner@example.test', cloudDeviceId, generation: 1, syncPaused: false,
      initialCloudRestore: false, boundAt: now,
    });
    database.saveCloudLink({ accountId, cloudUserId, cloudProfileId: '20000000-0000-4000-8000-000000000001', cloudDeviceId, linkedAt: now });
    for (const [id, title] of [['conflicted', 'Needs review'], ['unrelated', 'Keep syncing']]) {
      database.savePlannerItem({
        id, accountId, type: 'assignment', title, courseCode: null, dueDate: '2026-09-01',
        dueTime: null, priority: 'none', status: 'planned', notes: '', link: null,
        submissionUrl: null, attachmentPaths: [], createdAt: now, updatedAt: now,
      });
    }
    database.saveSyncConflict({
      id: '60000000-0000-4000-8000-000000000001', mutationId: '40000000-0000-4000-8000-000000000001',
      accountId, entityType: 'planner_item', entityId: 'conflicted', operation: 'update',
      baseRevision: 1, cloudRevision: 2, changedFields: ['title'], localPayload: { title: 'Needs review' },
      cloudPayload: { title: 'Cloud title' }, status: 'pending', createdAt: now, resolvedAt: null,
    });

    const service = new CloudService(database, new TestCredentialCipher(), { deviceLabel: 'Test Mac', platform: 'macos' });
    expect(service.listConflicts(accountId)).toEqual({ ok: true, data: [expect.objectContaining({ entityId: 'conflicted' })] });
    expect(service.listConflicts('unrelated-account')).toEqual({ ok: true, data: [] });
    service.queueLocalChanges(accountId);
    expect(database.listPendingSyncMutations(accountId)).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityType: 'planner_item', entityId: 'unrelated' }),
      expect.objectContaining({ entityType: 'semester_state', entityId: 'state' }),
    ]));
    database.close();
  });

  it('does not upload a Cloud-applied record again when only its local timestamp changes', () => {
    const database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    const cloudUserId = '10000000-0000-4000-8000-000000000001';
    const cloudDeviceId = '30000000-0000-4000-8000-000000000001';
    const now = '2026-08-25T00:00:00.000Z';
    database.upsertAccount({
      id: accountId, label: 'Main', studentId: '25METADATA', fullName: null, email: null,
      campusCode: null, deviceId: 'tarumt-device', deviceModel: 'Mac', encryptedPassword: 'encrypted',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null,
    });
    database.saveCloudInstallationBinding({
      projectUrl: 'https://example.supabase.co', projectRef: 'example', cloudUserId,
      email: 'owner@example.test', cloudDeviceId, generation: 1, syncPaused: false,
      initialCloudRestore: false, boundAt: now,
    });
    database.saveCloudLink({
      accountId, cloudUserId, cloudProfileId: '20000000-0000-4000-8000-000000000001',
      cloudDeviceId, linkedAt: now,
    });
    database.applyWorkspaceCloudChanges(accountId, [{
      sequence: 1,
      entityType: 'grade_settings',
      entityId: 'settings',
      revision: 4,
      fieldVersions: { priorCgpa: 4, updatedAt: 4 },
      deleted: false,
      payload: {
        priorCgpa: 3.8,
        totalEarnedCredits: 85,
        transferredCredits: 39,
        otherUngradedCredits: 2,
        updatedAt: now,
      },
      payloadHash: 'cloud-payload-hash',
    }], 1);

    const service = new CloudService(database, new TestCredentialCipher(), {
      deviceLabel: 'Test Mac', platform: 'macos',
    });
    service.queueLocalChanges(accountId);

    expect(database.listPendingSyncMutations(accountId)).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityType: 'grade_settings', changedFields: ['semesterId'] }),
      expect.objectContaining({ entityType: 'semester_state', entityId: 'state' }),
    ]));
    database.close();
  });

  it('dismisses timestamp-only conflicts while preserving genuine decisions', () => {
    const database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    const now = '2026-08-25T00:00:00.000Z';
    database.upsertAccount({
      id: accountId, label: 'Main', studentId: '25CLEANUP', fullName: null, email: null,
      campusCode: null, deviceId: 'tarumt-device', deviceModel: 'Mac', encryptedPassword: 'encrypted',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null,
    });
    for (const [index, fields] of [
      ['1', ['updatedAt']],
      ['2', ['observedAt', 'updatedAt']],
      ['3', ['status', 'updatedAt']],
    ] as const) {
      database.saveSyncConflict({
        id: `60000000-0000-4000-8000-00000000000${index}`,
        mutationId: `40000000-0000-4000-8000-00000000000${index}`,
        accountId,
        entityType: 'planner_item',
        entityId: `record-${index}`,
        operation: 'update',
        baseRevision: 1,
        cloudRevision: 2,
        changedFields: [...fields],
        localPayload: { status: 'started', updatedAt: now },
        cloudPayload: { status: 'submitted', updatedAt: '2026-08-25T01:00:00.000Z' },
        status: 'pending',
        createdAt: now,
        resolvedAt: null,
      });
    }

    expect(database.dismissMetadataOnlySyncConflicts(accountId)).toBe(2);
    expect(database.needsSyncInventoryRepair(accountId)).toBe(true);
    expect(database.listSyncConflicts(accountId)).toEqual([
      expect.objectContaining({ entityId: 'record-3', changedFields: ['status', 'updatedAt'] }),
    ]);
    database.finishSyncInventoryRepair(accountId);
    expect(database.needsSyncInventoryRepair(accountId)).toBe(false);
    database.close();
  });

  it('removes a Profile from this device while preserving the Cloud installation binding', async () => {
    const database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    const cloudUserId = '10000000-0000-4000-8000-000000000001';
    const profileId = '20000000-0000-4000-8000-000000000001';
    const cloudDeviceId = '30000000-0000-4000-8000-000000000001';
    const now = '2026-08-25T00:00:00.000Z';
    database.upsertAccount({
      id: accountId, label: 'Local Profile', studentId: 'TEST-STUDENT-01', fullName: null, email: null,
      campusCode: null, deviceId: 'tarumt-device', deviceModel: 'Mac', encryptedPassword: 'encrypted',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null,
    });
    database.saveCloudInstallationBinding({
      projectUrl: 'https://example.supabase.co', projectRef: 'example', cloudUserId,
      email: 'owner@example.test', cloudDeviceId, generation: 1, syncPaused: false,
      initialCloudRestore: false, boundAt: now,
    });
    database.saveCloudLink({ accountId, cloudUserId, cloudProfileId: profileId, cloudDeviceId, linkedAt: now });
    const service = new CloudService(database, new TestCredentialCipher(), { deviceLabel: 'Test Mac', platform: 'macos' });
    const reset = vi.fn();
    service.onLocalReset(reset);

    const rejected = await service.removeTarumtProfile({ profileId, scope: 'device', confirmation: 'TEST-STUDENT-01' });
    expect(rejected).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(database.getPrivateAccount(accountId)).not.toBeNull();

    const removed = await service.removeTarumtProfile({ profileId, scope: 'device', confirmation: 'REMOVE TEST-STUDENT-01' });
    expect(removed.ok).toBe(true);
    expect(database.getPrivateAccount(accountId)).toBeNull();
    expect(database.getCloudInstallationBinding()?.cloudUserId).toBe(cloudUserId);
    expect(reset).toHaveBeenCalledOnce();
    database.close();
  });
});
