// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import type { PaFollowUp } from '../src/shared/pa';

describe('Cloud follow-up state replication', () => {
  const opened: DatabaseService[] = [];
  afterEach(() => { opened.forEach((database) => database.close()); opened.length = 0; });

  function account(database: DatabaseService, accountId: string) {
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
  }

  it('copies a delivered, read follow-up without raw chat history', () => {
    const source = new DatabaseService(':memory:'); const target = new DatabaseService(':memory:');
    opened.push(source, target);
    const accountId = '00000000-0000-4000-8000-000000000001';
    account(source, accountId); account(target, accountId);
    const followUp: PaFollowUp = { id: '00000000-0000-4000-8000-000000000100', accountId,
      text: 'Print the exam slip', condition: 'time', dueAt: '2026-09-25T12:00:00+08:00',
      courseCode: null, state: 'delivered', createdAt: '2026-09-24T00:00:00.000Z',
      updatedAt: '2026-09-25T04:02:00.000Z', deliveredAt: '2026-09-25T04:00:00.000Z',
      readAt: '2026-09-25T04:02:00.000Z' };
    source.savePaFollowUp(followUp);
    const record = source.listWorkspaceRecords(accountId).find((item) => item.entityType === 'pa_followup');
    expect(record).toBeDefined();
    target.applyWorkspaceCloudChanges(accountId, [{ sequence: 1, entityType: 'pa_followup',
      entityId: followUp.id, revision: 1, fieldVersions: {}, deleted: false,
      payload: record!.payload, payloadHash: null }], 1);
    expect(target.getPaFollowUp(accountId, followUp.id)).toMatchObject({ state: 'delivered',
      readAt: followUp.readAt, deliveredAt: followUp.deliveredAt });
    expect(target.listPaChats(accountId)).toEqual([]);
  });

  it('does not turn a locally delivered follow-up back into pending', () => {
    const database = new DatabaseService(':memory:'); opened.push(database);
    const accountId = '00000000-0000-4000-8000-000000000001'; account(database, accountId);
    const delivered: PaFollowUp = { id: '00000000-0000-4000-8000-000000000100', accountId,
      text: 'Print the exam slip', condition: 'time', dueAt: '2026-09-25T12:00:00+08:00',
      courseCode: null, state: 'delivered', createdAt: '2026-09-24T00:00:00.000Z',
      updatedAt: '2026-09-25T04:00:00.000Z', deliveredAt: '2026-09-25T04:00:00.000Z', readAt: null };
    database.savePaFollowUp(delivered);
    database.applyWorkspaceCloudChanges(accountId, [{ sequence: 1, entityType: 'pa_followup',
      entityId: delivered.id, revision: 1, fieldVersions: {}, deleted: false,
      payload: { ...delivered, accountId: undefined, state: 'pending', deliveredAt: null,
        updatedAt: '2026-09-24T00:00:00.000Z' }, payloadHash: null }], 1);
    expect(database.getPaFollowUp(accountId, delivered.id)?.state).toBe('delivered');
  });

  it('replicates bulk read receipts for both briefs and follow-ups', () => {
    const source = new DatabaseService(':memory:'); const target = new DatabaseService(':memory:');
    opened.push(source, target);
    const id = '00000000-0000-4000-8000-000000000001';
    account(source, id); account(target, id);
    source.savePaBrief({ accountId: id, date: '2026-11-02', text: 'Synthetic brief', modelId: 'test',
      generatedAt: '2026-11-02T00:00:00Z', readAt: null });
    source.savePaFollowUp({ id: '00000000-0000-4000-8000-000000000100', accountId: id,
      text: 'Synthetic reminder', condition: 'time', dueAt: '2026-11-02T00:00:00Z', courseCode: null,
      state: 'delivered', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z',
      deliveredAt: '2026-11-02T00:00:00Z', readAt: null });
    source.markAllPaInboxRead(id);
    const records = source.listWorkspaceRecords(id).filter((record) => ['pa_brief', 'pa_followup'].includes(record.entityType));
    target.applyWorkspaceCloudChanges(id, records.map((record, index) => ({ ...record, sequence: index + 1,
      revision: 1, fieldVersions: {}, deleted: false, payloadHash: null })), records.length);
    expect(target.getPaBrief(id, '2026-11-02')?.readAt).toBeTruthy();
    expect(target.listPaFollowUps(id)[0]?.readAt).toBeTruthy();
    expect(target.listPaFollowUps(id)[0]?.state).toBe('delivered');
  });
});
