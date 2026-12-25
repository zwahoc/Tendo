// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { PaService } from '../src/main/services/pa-service';
import { generatePaRevisionIntent } from '../src/main/services/pa-revision-intent';
import type { TendoService } from '../src/main/services/tendo-service';
import type { PlannerItem } from '../src/shared/contracts';

describe('chat-created Revision Session batch', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); });

  function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const now = new Date().toISOString();
    const exam = (id: string, title: string, dueDate: string): PlannerItem => ({ id, accountId,
      type: 'final_exam', title, courseCode: id, dueDate, dueTime: '09:00', priority: 'high',
      status: 'planned', notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: now, updatedAt: now });
    database.savePlannerItem(exam('security', 'Security Finals', '2026-09-29'));
    database.savePlannerItem(exam('blockchain', 'Blockchain Finals', '2026-10-07'));
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const intent = vi.fn().mockResolvedValue({ examPlannerIds: ['security', 'blockchain'],
      sessionsPerExam: 2, durationMinutes: 60, clarification: '' }) as typeof generatePaRevisionIntent;
    const savePlannerItem = vi.fn(async (item: PlannerItem) => {
      database!.savePlannerItem(item);
      return { ok: true as const, data: database!.listPlannerItems(accountId) };
    });
    const plannerService = { savePlannerItem } as unknown as TendoService;
    const pa = new PaService(database, credentials, undefined, undefined, undefined, undefined,
      undefined, undefined, plannerService, intent);
    return { accountId, pa, savePlannerItem, intent };
  }

  it('prepares linked Planner sessions without writing until Apply', async () => {
    const { accountId, pa, savePlannerItem } = setup();
    const result = await pa.sendMessage(accountId, null, 'Plan me the 2 finals revision.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { revisionBatchId: expect.any(String) } });
    if (!result.ok || !result.data.revisionBatchId) return;
    const batch = database!.getPaRevisionBatch(accountId, result.data.revisionBatchId)!;
    expect(batch.items).toHaveLength(4);
    expect(batch.items.map((item) => item.plannerItem.revisionForPlannerItemId)).toEqual([
      'security', 'security', 'blockchain', 'blockchain',
    ]);
    expect(savePlannerItem).not.toHaveBeenCalled();
    const applied = await pa.applyRevisionBatch(accountId, batch.id);
    expect(applied).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(savePlannerItem).toHaveBeenCalledTimes(4);
    expect(database!.listPlannerItems(accountId).filter((item) => item.type === 'study_session')).toHaveLength(4);
  });

  it('keeps a failed session in the result and retries without duplicating saved sessions', async () => {
    const { accountId, pa, savePlannerItem } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Plan my two finals revision.', 'planner');
    if (!prepared.ok || !prepared.data.revisionBatchId) throw new Error('Expected batch');
    const batchId = prepared.data.revisionBatchId;
    savePlannerItem.mockResolvedValueOnce({ ok: false, code: 'VALIDATION', message: 'Temporary validation failure' } as never);
    const first = await pa.applyRevisionBatch(accountId, batchId);
    expect(first).toMatchObject({ ok: true, data: { state: 'partial' } });
    const second = await pa.applyRevisionBatch(accountId, batchId);
    expect(second).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.listPlannerItems(accountId).filter((item) => item.type === 'study_session')).toHaveLength(4);
    expect(savePlannerItem).toHaveBeenCalledTimes(5);
  });

  it('drops an unselected session and refuses a stale linked exam', async () => {
    const { accountId, pa } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Plan my two finals revision.', 'planner');
    if (!prepared.ok || !prepared.data.revisionBatchId) throw new Error('Expected batch');
    const batch = database!.getPaRevisionBatch(accountId, prepared.data.revisionBatchId)!;
    const first = batch.items[0];
    const changed = pa.updateRevisionBatch(accountId, batch.id, first.id, {
      selected: false, copyToCalendar: false, calendarId: null,
      title: first.plannerItem.title, dueDate: first.plannerItem.dueDate,
      dueTime: first.plannerItem.dueTime!, studyDurationMinutes: first.plannerItem.studyDurationMinutes!,
    });
    expect(changed).toMatchObject({ ok: true, data: { items: expect.arrayContaining([
      expect.objectContaining({ id: first.id, selected: false }),
    ]) } });
    const exam = database!.getPlannerItem(accountId, 'blockchain')!;
    database!.savePlannerItem({ ...exam, title: 'Updated Blockchain Finals', updatedAt: '2026-09-24T01:00:00Z' });
    const result = await pa.applyRevisionBatch(accountId, batch.id);
    expect(result).toMatchObject({ ok: true, data: { state: 'partial' } });
    if (result.ok) expect(result.data.items.filter((item) => item.examPlannerItemId === 'blockchain')
      .every((item) => item.plannerState === 'failed')).toBe(true);
  });

  it('rejects overlapping sessions and sessions ending after their exam', async () => {
    const { accountId, pa } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Plan my two finals revision.', 'planner');
    if (!prepared.ok || !prepared.data.revisionBatchId) throw new Error('Expected batch');
    const batch = database!.getPaRevisionBatch(accountId, prepared.data.revisionBatchId)!;
    const [first, second] = batch.items;
    const overlap = pa.updateRevisionBatch(accountId, batch.id, second.id, {
      selected: true, copyToCalendar: false, calendarId: null, title: second.plannerItem.title,
      dueDate: first.plannerItem.dueDate, dueTime: first.plannerItem.dueTime!,
      studyDurationMinutes: second.plannerItem.studyDurationMinutes!,
    });
    expect(overlap).toMatchObject({ ok: false, code: 'VALIDATION' });
    const pastExam = pa.updateRevisionBatch(accountId, batch.id, second.id, {
      selected: true, copyToCalendar: false, calendarId: null, title: second.plannerItem.title,
      dueDate: '2026-09-29', dueTime: '08:30', studyDurationMinutes: 60,
    });
    expect(pastExam).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('rechecks existing study sessions before saving a reviewed plan', async () => {
    const { accountId, pa, savePlannerItem } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Plan my two finals revision.', 'planner');
    if (!prepared.ok || !prepared.data.revisionBatchId) throw new Error('Expected batch');
    const batch = database!.getPaRevisionBatch(accountId, prepared.data.revisionBatchId)!;
    database!.savePlannerItem({ ...batch.items[0].plannerItem, id: 'already-scheduled',
      title: 'Existing revision session' });
    const result = await pa.applyRevisionBatch(accountId, batch.id);
    expect(result).toMatchObject({ ok: false, code: 'VALIDATION', message: expect.stringContaining('existing study session') });
    expect(savePlannerItem).not.toHaveBeenCalled();
  });

  it('recovers from an interrupted Apply without leaving the batch locked', async () => {
    const { accountId, pa, savePlannerItem } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Plan my two finals revision.', 'planner');
    if (!prepared.ok || !prepared.data.revisionBatchId) throw new Error('Expected batch');
    savePlannerItem.mockRejectedValueOnce(new Error('Interrupted write'));
    const first = await pa.applyRevisionBatch(accountId, prepared.data.revisionBatchId);
    expect(first).toMatchObject({ ok: true, data: { state: 'partial' } });
    const second = await pa.applyRevisionBatch(accountId, prepared.data.revisionBatchId);
    expect(second).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.listPlannerItems(accountId).filter((item) => item.type === 'study_session')).toHaveLength(4);
  });

  it('lets a partially applied plan skip only its failed optional Calendar copy', async () => {
    const { accountId, pa } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Plan my two finals revision.', 'planner');
    if (!prepared.ok || !prepared.data.revisionBatchId) throw new Error('Expected batch');
    const applied = await pa.applyRevisionBatch(accountId, prepared.data.revisionBatchId);
    if (!applied.ok) throw new Error('Expected applied batch');
    const batch = applied.data;
    const first = batch.items[0];
    first.copyToCalendar = true;
    first.calendarId = 'primary';
    first.calendarState = 'failed';
    first.error = 'Google Calendar could not confirm this copy.';
    batch.state = 'partial';
    database!.savePaRevisionBatch(batch);
    const input = { selected: true, copyToCalendar: false, calendarId: null,
      title: first.plannerItem.title, dueDate: first.plannerItem.dueDate,
      dueTime: first.plannerItem.dueTime!, studyDurationMinutes: first.plannerItem.studyDurationMinutes! };
    expect(pa.updateRevisionBatch(accountId, batch.id, first.id, { ...input, title: 'Changed session' }))
      .toMatchObject({ ok: false, code: 'VALIDATION' });
    const skipped = pa.updateRevisionBatch(accountId, batch.id, first.id, input);
    expect(skipped).toMatchObject({ ok: true, data: { state: 'applied', items: expect.arrayContaining([
      expect.objectContaining({ id: first.id, plannerState: 'applied', calendarState: 'skipped', copyToCalendar: false }),
    ]) } });
    expect(database!.getPlannerItem(accountId, first.plannerItem.id)).not.toBeNull();
  });

  it('keeps one user prompt when a Calendar clarification resumes the revision plan', async () => {
    const { accountId, pa } = setup();
    const question = { calendarId: 'personal', eventId: 'uncertain', summary: 'Project catch-up',
      startsAt: '2026-09-25T10:00:00+08:00', endsAt: '2026-09-25T11:00:00+08:00' };
    vi.spyOn(pa, 'planStudy').mockResolvedValueOnce({ ok: true, data: {
      plannerItemId: 'security', title: 'Security Finals', explanation: 'One question',
      modelId: 'gemini-3.5-flash-lite', slots: [], clarification: question,
    } });
    const prompt = 'Plan my two finals revision.';
    const first = await pa.sendMessage(accountId, null, prompt, 'planner');
    expect(first).toMatchObject({ ok: true, data: { revisionTimeQuestion: question } });
    if (!first.ok) return;
    const second = await pa.sendMessage(accountId, first.data.chatId, prompt, 'planner', { retryLast: true });
    expect(second).toMatchObject({ ok: true, data: { revisionBatchId: expect.any(String) } });
    expect(database!.listPaMessages(accountId, first.data.chatId).filter((message) => message.role === 'user'))
      .toHaveLength(1);
  });
});
