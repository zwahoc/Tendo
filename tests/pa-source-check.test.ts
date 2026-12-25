// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { checkPaSource } from '../src/main/services/pa-source-check';

describe('Tendo AI current source checks', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  it('compares with the saved snapshot and does not cross Profiles', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    const other = '00000000-0000-4000-8000-000000000002';
    for (const id of [accountId, other]) database.upsertAccount({ id, label: 'Demo',
      studentId: id === accountId ? '24FIRST' : '24OTHER', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePlannerItem({ id: 'item-1', accountId, type: 'assignment', title: 'Report',
      courseCode: null, dueDate: '2026-10-10', dueTime: '17:00', priority: 'medium',
      status: 'planned', notes: 'Check rubric', link: null, submissionUrl: null,
      attachmentPaths: [], createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z' });
    const source = { kind: 'planner' as const, id: 'item-1', label: 'Report',
      snapshot: { checkedAt: '2026-10-01T00:00:00.000Z', fields: [
        { label: 'Due date', value: '2026-10-09' },
      ] } };
    expect((await checkPaSource(database, accountId, source)).ok).toBe(true);
    expect((await checkPaSource(database, accountId, source))).toMatchObject({ ok: true,
      data: { status: 'changed', fields: expect.arrayContaining([{ label: 'Due date', value: '2026-10-10' }]) } });
    expect((await checkPaSource(database, accountId, { ...source, id: 'missing' }))).toMatchObject({
      ok: true, data: { status: 'removed' },
    });
    expect((await checkPaSource(database, other, source)).ok).toBe(false);
  });
});
