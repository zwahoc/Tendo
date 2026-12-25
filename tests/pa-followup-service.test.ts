// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import type { generatePaFollowUpIntent } from '../src/main/services/pa-followup-intent';
import { PaService } from '../src/main/services/pa-service';
import type { PlannerItem } from '../src/shared/contracts';
import type { ExamRecord } from '../src/shared/contracts';

describe('Tendo AI saved follow-ups', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); });

  function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-25T00:00:00.000Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const exam: PlannerItem = { id: 'exam-1', accountId, type: 'final_exam', title: 'Synthetic finals',
      courseCode: 'BMXX1001', dueDate: '2026-10-07', dueTime: '14:00', priority: 'high', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-20T00:00:00.000Z', updatedAt: '2026-09-20T00:00:00.000Z' };
    database.savePlannerItem(exam);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const interpret = vi.fn().mockResolvedValue({ condition: 'time', text: 'Print the exam slip',
      dueAt: '2026-09-25T12:00:00+08:00', courseCode: '', clarification: '' }) as typeof generatePaFollowUpIntent;
    const changed = vi.fn();
    const pa = new PaService(database, credentials, undefined, changed,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, interpret);
    return { accountId, pa, interpret, changed };
  }

  it('waits for Apply, then stores a Cloud-syncable time follow-up', async () => {
    const { accountId, pa, changed } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Remind me to print the exam slip at noon today.', 'planner');
    expect(prepared).toMatchObject({ ok: true, data: { followUpProposalId: expect.any(String) } });
    if (!prepared.ok || !prepared.data.followUpProposalId) return;
    expect(database!.listPaFollowUps(accountId)).toHaveLength(0);
    const saved = pa.applyFollowUpProposal(accountId, prepared.data.followUpProposalId);
    expect(saved).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(changed).toHaveBeenCalledWith(accountId);
    const followUp = database!.listPaFollowUps(accountId)[0];
    expect(followUp).toMatchObject({ text: 'Print the exam slip', state: 'pending' });
    expect(database!.listWorkspaceRecords(accountId).map((record) => record.entityType)).toContain('pa_followup');
    expect(pa.markFollowUpRead(accountId, followUp.id)).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(pa.deliverFollowUp(accountId, followUp.id)).toMatchObject({ ok: true, data: { state: 'delivered' } });
    expect(pa.markFollowUpRead(accountId, followUp.id)).toMatchObject({ ok: true });
    expect(database!.getPaFollowUp(accountId, followUp.id)?.readAt).not.toBeNull();
  });

  it('accepts an exact exam seating watch but rejects an ambiguous one', async () => {
    const { accountId, pa, interpret } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ condition: 'exam_seating', text: 'Check seating range for BMXX1001',
      dueAt: '', courseCode: 'BMXX1001', clarification: '' });
    const prepared = await pa.sendMessage(accountId, null, 'Notify me when BMXX1001 seating is released.', 'planner');
    expect(prepared).toMatchObject({ ok: true, data: { followUpProposalId: expect.any(String) } });
    vi.mocked(interpret).mockResolvedValueOnce({ condition: 'clarify', text: '', dueAt: '', courseCode: '',
      clarification: 'Which exam do you mean?' });
    const unclear = await pa.sendMessage(accountId, prepared.ok ? prepared.data.chatId : null,
      'Notify me when the seating is released.', 'planner');
    expect(unclear).toMatchObject({ ok: true, data: { modelId: 'Tendo local' } });
    if (unclear.ok) expect(unclear.data.followUpProposalId).toBeUndefined();
  });

  it('refuses a time that passes before Apply', async () => {
    const { accountId, pa } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Remind me to print the exam slip at noon today.', 'planner');
    if (!prepared.ok || !prepared.data.followUpProposalId) throw new Error('Expected proposal');
    vi.setSystemTime(new Date('2026-09-25T05:00:00.000Z'));
    expect(pa.applyFollowUpProposal(accountId, prepared.data.followUpProposalId))
      .toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(database!.listPaFollowUps(accountId)).toHaveLength(0);
  });

  it('refuses an exam-detail watch when TARUMT releases the detail before Apply', async () => {
    const { accountId, pa, interpret } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ condition: 'exam_venue', text: 'Check venue for BMXX1001',
      dueAt: '', courseCode: 'BMXX1001', clarification: '' });
    const prepared = await pa.sendMessage(accountId, null,
      'Notify me when BMXX1001 exam venue is released.', 'planner');
    if (!prepared.ok || !prepared.data.followUpProposalId) throw new Error('Expected proposal');
    const exam: ExamRecord = { id: 'official-exam-1', accountId, sessionDescription: 'Synthetic exam',
      candidateIndex: null, courseCode: 'BMXX1001', courseName: 'Synthetic subject',
      examDate: '2026-10-07', startTime: '14:00', durationMinutes: 120,
      summary: '', examCode: 'E1', paperCode: 'P1', venue: 'Hall A', seatingRange: null,
      observedAt: new Date().toISOString() };
    database!.saveExamRecord(exam);
    expect(pa.applyFollowUpProposal(accountId, prepared.data.followUpProposalId))
      .toMatchObject({ ok: false, code: 'VALIDATION' });
  });
});
