// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { buildPaPlannerBatch } from '../src/main/services/pa-planner-batch';
import type { generatePaPlannerIntent } from '../src/main/services/pa-planner-intent';
import { PaService } from '../src/main/services/pa-service';
import type { TendoService } from '../src/main/services/tendo-service';
import type { PlannerItem } from '../src/shared/contracts';

describe('Tendo AI reviewed Planner changes', () => {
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
    const planner: PlannerItem = { id: 'assignment-1', accountId, type: 'assignment', title: 'Research brief',
      courseCode: 'BMXX1001', dueDate: '2026-10-10', dueTime: '17:00', priority: 'medium', status: 'planned',
      notes: 'Read sources.', link: null, submissionUrl: null, attachmentPaths: [], pinnedAt: null,
      createdAt: '2026-09-20T00:00:00.000Z', updatedAt: '2026-09-20T00:00:00.000Z' };
    database.savePlannerItem(planner);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const interpret = vi.fn().mockResolvedValue({ clarification: '', actions: [{ kind: 'update', targetId: planner.id,
      fields: [{ field: 'dueDate', value: '2026-10-12' }, { field: 'appendNote', value: 'Include an outline.' }] }] }) as typeof generatePaPlannerIntent;
    const savePlannerItem = vi.fn(async (item: PlannerItem) => {
      database!.savePlannerItem(item);
      return { ok: true as const, data: database!.listPlannerItems(accountId) };
    });
    const removePlannerItem = vi.fn(async (_accountId: string, id: string) => {
      database!.removePlannerItem(accountId, id);
      return { ok: true as const, data: database!.listPlannerItems(accountId) };
    });
    const plannerService = { savePlannerItem, removePlannerItem } as unknown as TendoService;
    const pa = new PaService(database, credentials, undefined, undefined, undefined, undefined,
      undefined, undefined, plannerService, undefined, interpret);
    return { accountId, planner, pa, interpret, credentials, plannerService, savePlannerItem, removePlannerItem };
  }

  it('prepares a field-level preview and saves only after Apply', async () => {
    const { accountId, planner, pa, savePlannerItem } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Update my assignment deadline and note.', 'planner');
    expect(prepared).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    if (!prepared.ok || !prepared.data.plannerBatchId) return;
    expect(savePlannerItem).not.toHaveBeenCalled();
    expect(database!.getPlannerItem(accountId, planner.id)?.dueDate).toBe('2026-10-10');
    const batch = database!.getPaPlannerBatch(accountId, prepared.data.plannerBatchId)!;
    expect(batch.items[0].after).toMatchObject({ dueDate: '2026-10-12', notes: 'Read sources.\n\nInclude an outline.' });
    vi.setSystemTime(new Date('2026-09-25T02:00:00.000Z'));
    expect(await pa.applyPlannerBatch(accountId, batch.id, '')).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.getPlannerItem(accountId, planner.id)?.dueDate).toBe('2026-10-12');
    expect(database!.getPlannerItem(accountId, planner.id)?.updatedAt).toBe('2026-09-25T02:00:00.000Z');
  });

  it('treats a Revision Session range as start time plus duration', async () => {
    const { accountId, planner, pa, interpret } = setup();
    const session = { ...planner, id: 'study-1', type: 'study_session' as const,
      title: 'Revision: Security Finals · session 1', revisionForPlannerItemId: 'exam-1',
      studyDurationMinutes: 90, dueTime: '18:00' };
    database!.savePlannerItem(session);
    vi.mocked(interpret).mockResolvedValueOnce({ clarification: '', actions: [{ kind: 'update', targetId: session.id,
      fields: [{ field: 'dueTime', value: '20:30' }, { field: 'studyDurationMinutes', value: '60' }] }] });
    const result = await pa.sendMessage(accountId, null, 'Update my final exam revision session to 8:30–9:30 pm.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    if (!result.ok || !result.data.plannerBatchId) return;
    const batch = database!.getPaPlannerBatch(accountId, result.data.plannerBatchId)!;
    expect(batch.items[0].after).toMatchObject({ dueTime: '20:30', studyDurationMinutes: 60 });
    expect(database!.getPlannerItem(accountId, session.id)).toMatchObject({ dueTime: '18:00', studyDurationMinutes: 90 });
  });

  it('requires typed confirmation before deleting a Planner item', async () => {
    const { accountId, planner, pa, interpret, removePlannerItem } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ clarification: '', actions: [
      { kind: 'delete', targetId: planner.id, fields: [] },
    ] });
    const prepared = await pa.sendMessage(accountId, null, 'Delete my assignment Planner item.', 'planner');
    if (!prepared.ok || !prepared.data.plannerBatchId) throw new Error('Expected proposal');
    const id = prepared.data.plannerBatchId;
    expect(await pa.applyPlannerBatch(accountId, id, '')).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(removePlannerItem).not.toHaveBeenCalled();
    expect(database!.getPlannerItem(accountId, planner.id)).not.toBeNull();
    expect(await pa.applyPlannerBatch(accountId, id, 'DELETE 1 PLANNER ITEM'))
      .toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.getPlannerItem(accountId, planner.id)).toBeNull();
  });

  it('rejects stale edits instead of overwriting a more recent change', async () => {
    const { accountId, planner, pa, savePlannerItem } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Update my assignment deadline.', 'planner');
    if (!prepared.ok || !prepared.data.plannerBatchId) throw new Error('Expected proposal');
    database!.savePlannerItem({ ...planner, dueDate: '2026-10-11', updatedAt: '2026-09-24T01:00:00.000Z' });
    expect(await pa.applyPlannerBatch(accountId, prepared.data.plannerBatchId, ''))
      .toMatchObject({ ok: true, data: { state: 'partial', items: [expect.objectContaining({ state: 'failed' })] } });
    expect(savePlannerItem).not.toHaveBeenCalled();
    expect(database!.getPlannerItem(accountId, planner.id)?.dueDate).toBe('2026-10-11');
    const batch = database!.getPaPlannerBatch(accountId, prepared.data.plannerBatchId)!;
    const skipped = pa.setPlannerBatchItemSelected(accountId, batch.id, batch.items[0].id, false);
    expect(skipped).toMatchObject({ ok: true, data: { state: 'dismissed' } });
  });

  it('validates model proposals and never trusts invented or duplicate targets', () => {
    const { accountId, planner } = setup();
    const chatId = database!.createPaChat(accountId).id;
    const semesterId = database!.getCurrentSemester(accountId)!.id;
    expect(() => buildPaPlannerBatch(accountId, chatId, semesterId, 'Change the due date', {
      clarification: '', actions: [{ kind: 'update', targetId: 'invented', fields: [{ field: 'dueDate', value: '2026-10-12' }] }],
    }, [planner])).toThrow('Choose one existing');
    expect(() => buildPaPlannerBatch(accountId, chatId, semesterId, 'Change twice', {
      clarification: '', actions: [
        { kind: 'update', targetId: planner.id, fields: [{ field: 'dueDate', value: '2026-10-12' }] },
        { kind: 'delete', targetId: planner.id, fields: [] },
      ],
    }, [planner])).toThrow('Choose one existing');
    expect(() => buildPaPlannerBatch(accountId, chatId, semesterId, 'Impossible date', {
      clarification: '', actions: [{ kind: 'update', targetId: planner.id, fields: [{ field: 'dueDate', value: '2026-02-30' }] }],
    }, [planner])).toThrow('real Planner date');
  });

  it('previews the exact Deadline Desk eviction and rejects a stale pin order', async () => {
    const { accountId, planner, pa, interpret, savePlannerItem } = setup();
    for (let index = 1; index <= 3; index += 1) database!.savePlannerItem({ ...planner,
      id: `pin-${index}`, title: `Pinned ${index}`, pinnedAt: `2026-09-2${index}T00:00:00.000Z`,
      updatedAt: `2026-09-2${index}T00:00:00.000Z` });
    vi.mocked(interpret).mockResolvedValueOnce({ clarification: '', actions: [
      { kind: 'update', targetId: planner.id, fields: [{ field: 'pinned', value: 'true' }] },
    ] });
    const prepared = await pa.sendMessage(accountId, null, 'Pin my assignment item.', 'planner');
    if (!prepared.ok || !prepared.data.plannerBatchId) throw new Error('Expected proposal');
    const batch = database!.getPaPlannerBatch(accountId, prepared.data.plannerBatchId)!;
    expect(batch.items[0].evictedPin).toMatchObject({ id: 'pin-1', title: 'Pinned 1' });
    const firstPin = database!.getPlannerItem(accountId, 'pin-1')!;
    database!.savePlannerItem({ ...firstPin, updatedAt: '2026-09-24T01:00:00.000Z' });
    expect(await pa.applyPlannerBatch(accountId, batch.id, ''))
      .toMatchObject({ ok: true, data: { state: 'partial', items: [expect.objectContaining({ state: 'failed' })] } });
    expect(savePlannerItem).not.toHaveBeenCalled();
  });

  it('recognizes an interrupted Planner save on retry without writing twice', async () => {
    const { accountId, pa, savePlannerItem } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Update my assignment deadline.', 'planner');
    if (!prepared.ok || !prepared.data.plannerBatchId) throw new Error('Expected proposal');
    savePlannerItem.mockImplementationOnce(async (item) => {
      database!.savePlannerItem(item);
      throw new Error('App closed after saving');
    });
    expect(await pa.applyPlannerBatch(accountId, prepared.data.plannerBatchId, ''))
      .toMatchObject({ ok: true, data: { state: 'partial' } });
    expect(await pa.applyPlannerBatch(accountId, prepared.data.plannerBatchId, ''))
      .toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(savePlannerItem).toHaveBeenCalledTimes(1);
  });

  it('routes an item reminder into its Planner review, not global notification settings', async () => {
    const { accountId, planner, pa, interpret, savePlannerItem } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ clarification: '', actions: [
      { kind: 'update', targetId: planner.id, fields: [
        { field: 'remindersEnabled', value: 'true' },
        { field: 'reminders', value: JSON.stringify([
          { id: 'day-before', amount: 1, unit: 'days', atTime: '09:00' },
          { id: 'hour-before', amount: 1, unit: 'hours', atTime: null },
        ]) },
      ] },
    ] });
    const prepared = await pa.sendMessage(accountId, null,
      'Set reminders for my assignment Planner item one day and one hour before.', 'planner');
    expect(prepared).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    if (!prepared.ok || !prepared.data.plannerBatchId) return;
    expect(savePlannerItem).not.toHaveBeenCalled();
    const batch = database!.getPaPlannerBatch(accountId, prepared.data.plannerBatchId)!;
    expect(batch.items[0].after?.reminders).toHaveLength(2);
    expect(await pa.applyPlannerBatch(accountId, batch.id, '')).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.getPlannerItem(accountId, planner.id)?.reminders).toHaveLength(2);
  });

  it('rejects duplicate and ill-timed item reminder rules', () => {
    const { accountId, planner } = setup();
    const chatId = database!.createPaChat(accountId).id;
    const semesterId = database!.getCurrentSemester(accountId)!.id;
    const build = (rules: unknown[]) => buildPaPlannerBatch(accountId, chatId, semesterId, 'Set reminders', {
      clarification: '', actions: [{ kind: 'update', targetId: planner.id,
        fields: [{ field: 'reminders', value: JSON.stringify(rules) }] }],
    }, [planner]);
    expect(() => build([
      { id: 'same', amount: 1, unit: 'days', atTime: '09:00' },
      { id: 'same', amount: 2, unit: 'hours', atTime: null },
    ])).toThrow('own ID');
    expect(() => build([{ id: 'bad', amount: 1, unit: 'days', atTime: null }]))
      .toThrow('need a clock time');
  });

  it('routes turning off an item reminder to Planner review', async () => {
    const { accountId, planner, pa, interpret } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ clarification: '', actions: [
      { kind: 'update', targetId: planner.id,
        fields: [{ field: 'remindersEnabled', value: 'false' }] },
    ] });
    const prepared = await pa.sendMessage(accountId, null, 'Turn off reminders for my assignment.', 'planner');
    expect(prepared).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    expect(interpret).toHaveBeenCalledOnce();
  });

  it('does not wait for Google Calendar when preparing a local Planner change', async () => {
    const { accountId, credentials, plannerService, interpret } = setup();
    const ensureFreshEvents = vi.fn().mockImplementation(() => new Promise<boolean>(() => {}));
    const pa = new PaService(database!, credentials, undefined, undefined,
      { ensureFreshEvents }, undefined, undefined, undefined, plannerService, undefined, interpret);
    const result = await pa.sendMessage(accountId, null, 'Update my assignment deadline.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    expect(ensureFreshEvents).not.toHaveBeenCalled();
  });

  it('removes an exact local attachment reference without deleting the file', async () => {
    const { accountId, planner, pa, interpret, savePlannerItem } = setup();
    database!.savePlannerItem({ ...planner, attachmentPaths: ['/Users/demo/brief.pdf'] });
    const reference = database!.getPlannerItem(accountId, planner.id)!.attachmentReferences![0];
    vi.mocked(interpret).mockResolvedValueOnce({ clarification: '', actions: [
      { kind: 'update', targetId: planner.id,
        fields: [{ field: 'removeAttachment', value: reference.id }] },
    ] });
    const prepared = await pa.sendMessage(accountId, null,
      'Remove brief.pdf attachment from my assignment Planner item.', 'planner');
    if (!prepared.ok || !prepared.data.plannerBatchId) throw new Error('Expected batch');
    const batch = database!.getPaPlannerBatch(accountId, prepared.data.plannerBatchId)!;
    expect(batch.items[0].after?.attachmentPaths).toEqual([]);
    expect(batch.items[0].after?.attachmentReferences).toEqual([]);
    expect(savePlannerItem).not.toHaveBeenCalled();
    expect(await pa.applyPlannerBatch(accountId, batch.id, '')).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.getPlannerItem(accountId, planner.id)?.attachmentReferences).toEqual([]);
  });

  it('refuses an invented attachment ID', () => {
    const { accountId, planner } = setup();
    const chatId = database!.createPaChat(accountId).id;
    const semesterId = database!.getCurrentSemester(accountId)!.id;
    expect(() => buildPaPlannerBatch(accountId, chatId, semesterId, 'Remove a file', {
      clarification: '', actions: [{ kind: 'update', targetId: planner.id,
        fields: [{ field: 'removeAttachment', value: 'invented' }] }],
    }, [planner])).toThrow('belongs to this Planner item');
  });
});
