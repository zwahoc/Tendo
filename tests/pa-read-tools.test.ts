// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { runPaReadTool } from '../src/main/services/pa-context';

describe('Gemini-led Profile read tools', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  it('pages Planner records and refuses another Profile item', () => {
    database = new DatabaseService(':memory:');
    const selected = '00000000-0000-4000-8000-000000000001';
    const other = '00000000-0000-4000-8000-000000000002';
    for (const accountId of [selected, other]) database.upsertAccount({ id: accountId,
      label: 'Demo', studentId: accountId === selected ? '24FIRST' : '24OTHER', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(selected);
    for (let index = 0; index < 20; index += 1) database.savePlannerItem({ id: `item-${index}`,
      accountId: selected, type: 'assignment', title: `Assignment ${index}`, courseCode: null,
      dueDate: '2026-10-09', dueTime: '17:00', priority: 'medium', status: 'planned', notes: `Note ${index}`,
      link: null, submissionUrl: null, attachmentPaths: [], createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z' });
    database.savePlannerItem({ id: 'other-item', accountId: other, type: 'assignment', title: 'Private task',
      courseCode: null, dueDate: '2026-10-09', dueTime: null, priority: 'none', status: 'planned',
      notes: 'OTHER-PROFILE-ONLY', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' });
    const first = runPaReadTool(database, selected, { kind: 'planner_list', id: '', page: 0 });
    const second = runPaReadTool(database, selected, { kind: 'planner_list', id: '', page: 1 });
    expect(first.record).toMatchObject({ total: 20, hasMore: true, items: expect.arrayContaining([
      expect.objectContaining({ id: 'item-0' }),
    ]) });
    expect(first.sources).toHaveLength(16);
    expect(second.record).toMatchObject({ total: 20, hasMore: false });
    expect(second.sources).toHaveLength(4);
    expect(runPaReadTool(database, selected, { kind: 'planner_detail', id: 'item-0' }).record)
      .toMatchObject({ notes: 'Note 0' });
    expect(runPaReadTool(database, selected, { kind: 'planner_detail', id: 'other-item' }).found).toBe(false);
    expect(JSON.stringify(first.record)).not.toContain('OTHER-PROFILE-ONLY');
    expect(runPaReadTool(database, selected, { kind: 'planner_list', id: '',
      from: '2026-10-08', to: '2026-10-10' }).record).toMatchObject({ total: 20 });
    expect(runPaReadTool(database, selected, { kind: 'planner_list', id: '',
      from: '2026-10-08T00:00:00+08:00', to: '2026-10-09T01:00:00+08:00' }).record)
      .toMatchObject({ total: 20 });
    expect(runPaReadTool(database, selected, { kind: 'planner_list', id: '',
      from: '2026-10-11', to: '2026-10-12' }).record).toMatchObject({ total: 0 });
    expect(runPaReadTool(database, selected, { kind: 'planner_list', id: '',
      from: '2026-10-11', to: '2026-10-10' }).found).toBe(false);
  });

  it('refuses stale Calendar events when refresh was unavailable', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaGoogleConnection(accountId, 'client', 'encrypted-secret', 'encrypted-token');
    database.savePaGoogleCalendars(accountId, [{ id: 'personal', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['personal']);
    const result = runPaReadTool(database, accountId, { kind: 'calendar_list', id: '' }, false);
    expect(result).toMatchObject({ found: false, error: expect.stringContaining('could not be refreshed') });
  });

  it('pages a bounded activity snapshot without exposing another Profile', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    const other = '00000000-0000-4000-8000-000000000002';
    for (const id of [accountId, other]) database.upsertAccount({ id, label: 'Demo',
      studentId: id === accountId ? '24FIRST' : '24OTHER', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    for (let index = 0; index < 20; index += 1) database.connection.prepare(`INSERT INTO pa_activity
      (id, account_id, entity_type, entity_id, title, kind, observed_at)
      VALUES (?, ?, 'planner_item', ?, ?, 'updated', ?)`)
      .run(`activity-${index}`, accountId, `task-${index}`, `Task ${index}`,
        new Date(Date.parse('2025-04-01T00:00:00Z') + index * 1_000).toISOString());
    database.connection.prepare(`INSERT INTO pa_activity
      (id, account_id, entity_type, entity_id, title, kind, observed_at)
      VALUES ('private-activity', ?, 'planner_item', 'private-task', 'OTHER-PROFILE-ONLY', 'updated', '2025-04-01T00:00:00Z')`)
      .run(other);
    const first = runPaReadTool(database, accountId, { kind: 'activity_list', id: '', page: 0,
      to: '2025-04-02T00:00:00Z' });
    const second = runPaReadTool(database, accountId, { kind: 'activity_list', id: '', page: 1,
      to: '2025-04-02T00:00:00Z' });
    expect(first.record).toMatchObject({ total: 20, hasMore: true });
    expect(second.record).toMatchObject({ total: 20, hasMore: false });
    expect(JSON.stringify(first.record)).not.toContain('OTHER-PROFILE-ONLY');
    expect(runPaReadTool(database, other, { kind: 'activity_list', id: '' }).found).toBe(false);
  });

  it('retains more than 250 unread changes for Cloud until both catch-up scopes read them', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    for (let index = 0; index < 300; index += 1) database.connection.prepare(`INSERT INTO pa_activity
      (id, account_id, entity_type, entity_id, title, kind, observed_at)
      VALUES (?, ?, 'planner_item', ?, ?, 'updated', ?)`)
      .run(`activity-${index}`, accountId, `task-${index}`, `Task ${index}`,
        new Date(Date.parse('2026-10-01T00:00:00Z') + index * 1_000).toISOString());
    expect(database.listPaActivityForSync(accountId)).toHaveLength(300);
    expect(database.listWorkspaceRecords(accountId).filter((item) => item.entityType === 'pa_activity'))
      .toHaveLength(300);
    database.advancePaCatchupPosition(accountId, '2026-10-02T00:00:00Z');
    expect(database.listPaActivityForSync(accountId)).toHaveLength(300);
    database.advancePaCatchupPosition(accountId, '2026-10-02T00:00:00Z', 'all');
    expect(database.listPaActivityForSync(accountId)).toHaveLength(250);
  });
});
