// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { PaService } from '../src/main/services/pa-service';
import { PaModelError, type generatePaAnswer } from '../src/main/services/pa-model-client';
import { generatePaPlannerIntent } from '../src/main/services/pa-planner-intent';
import type { generatePaMarksIntent } from '../src/main/services/pa-marks-intent';
import type { generatePaFollowUpIntent } from '../src/main/services/pa-followup-intent';
import type { generatePaFollowUpCancelIntent } from '../src/main/services/pa-followup-cancel-intent';
import type { generatePaGradeSettingsIntent } from '../src/main/services/pa-grade-settings-intent';
import type { generatePaRevisionCorrectionIntent } from '../src/main/services/pa-revision-correction-intent';
import type { generatePaAttachmentIntent } from '../src/main/services/pa-attachment-intent';
import type { generatePaCalendarIntent } from '../src/main/services/pa-action-intent';
import { routePaToolCalls } from '../src/main/services/pa-tool-router';
import type { PaCalendarActions } from '../src/main/services/pa-calendar-actions';
import type { PaGoogleCalendarService } from '../src/main/services/pa-google-calendar';
import type { TendoService } from '../src/main/services/tendo-service';
import type { GradeCoursePlan, PlannerItem } from '../src/shared/contracts';
import type { PaCalendarProposal } from '../src/shared/pa';

describe('Gemini-selected Tendo action preparation', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); vi.unstubAllGlobals(); });

  function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-25T00:00:00.000Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const planner: PlannerItem = { id: 'revision-1', accountId, type: 'assignment', title: 'Security Finals session 1',
      courseCode: 'BMXX1001', dueDate: '2026-09-26', dueTime: '18:00', priority: 'medium', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z' };
    database.savePlannerItem(planner);
    const course: GradeCoursePlan = { id: 'marks-1', accountId, courseCode: 'BMXX1002',
      courseName: 'Software Project Management', creditHours: 3, targetPercent: 80, finalExamWeight: 50,
      projectedFinalPercent: null, manualGradePoint: null, componentWeightMode: 'coursework', components: [
        { id: 'component-1', name: 'Assignment', weight: 100, score: null, expectedScore: null,
          maximum: 100, confirmed: false },
      ], createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z' };
    database.saveGradeCourse(course);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn().mockResolvedValue({ answer: 'This is a read-only explanation.',
      needsEscalation: false, modelId: 'gemini-3.5-flash-lite', sources: [] }) as typeof generatePaAnswer;
    const route = vi.fn().mockImplementation(async (_key: string, prompt: string) => ({ calls:
      prompt.includes('calendar as well') ? ['prepare_planner_change', 'prepare_calendar_change']
        : prompt.includes('expected mark') ? ['prepare_marks_change']
          : prompt.includes('follow-up') ? ['prepare_follow_up'] : ['prepare_planner_change'],
    })) as typeof routePaToolCalls;
    const interpretPlanner = vi.fn().mockResolvedValue({ clarification: '', actions: [{ kind: 'update', targetId: planner.id,
      fields: [{ field: 'dueTime', value: '20:30' }] }] }) as typeof generatePaPlannerIntent;
    const interpretMarks = vi.fn().mockResolvedValue({ clarification: '', actions: [{ courseId: course.id,
      componentId: '', field: 'projectedFinalPercent', value: '70' }] }) as typeof generatePaMarksIntent;
    const interpretFollowUp = vi.fn().mockResolvedValue({ condition: 'clarify', text: '', dueAt: '',
      courseCode: '', clarification: 'What should I remind you about?' }) as typeof generatePaFollowUpIntent;
    const interpretFollowUpCancel = vi.fn().mockResolvedValue({ followUpId: 'followup-1', clarification: '' }) as typeof generatePaFollowUpCancelIntent;
    const interpretGradeSettings = vi.fn().mockResolvedValue({ clarification: '', priorCgpa: '3.2',
      totalEarnedCredits: '', transferredCredits: '', otherUngradedCredits: '' }) as typeof generatePaGradeSettingsIntent;
    const interpretRevisionCorrection = vi.fn() as typeof generatePaRevisionCorrectionIntent;
    const interpretAttachment = vi.fn().mockResolvedValue({ plannerItemId: 'revision-1',
      clarification: '' }) as typeof generatePaAttachmentIntent;
    const parseCalendar = vi.fn().mockResolvedValue({ kind: 'create', calendarId: 'primary', eventId: '',
      title: 'Study', startsAt: '2026-09-26T20:30:00+08:00', endsAt: '2026-09-26T21:30:00+08:00',
      clarification: '', needsEscalation: false, modelId: 'gemini-3.5-flash-lite' }) as typeof generatePaCalendarIntent;
    const calendar = { ensureFreshEvents: vi.fn().mockResolvedValue(true) } as unknown as PaGoogleCalendarService;
    const actions = { propose: vi.fn().mockImplementation(async (_accountId: string, chatId: string) => {
      const proposal: PaCalendarProposal = { id: 'calendar-proposal-1', accountId, chatId, kind: 'create',
        calendarId: 'primary', eventId: 'event-1', title: 'Study', startsAt: '2026-09-26T20:30:00+08:00',
        endsAt: '2026-09-26T21:30:00+08:00', previousStartsAt: null, previousEndsAt: null, expectedEtag: null,
        sourcePlannerItemId: null, sourcePlannerUpdatedAt: null, createdAt: new Date().toISOString(),
        expiresAt: '2026-09-25T01:00:00.000Z', state: 'pending', appliedEventId: null };
      database!.savePaCalendarProposal(proposal);
      return { ok: true, data: proposal };
    }) } as unknown as PaCalendarActions;
    const plannerService = { savePlannerItem: vi.fn(), removePlannerItem: vi.fn(),
      saveGradeCourse: vi.fn(), removeGradeCourse: vi.fn(), saveGradeSettings: vi.fn() } as unknown as TendoService;
    const createService = () => new PaService(database!, credentials, generate, undefined, calendar,
      actions, parseCalendar, undefined, plannerService, undefined, interpretPlanner, interpretMarks,
      undefined, undefined, undefined, interpretAttachment, undefined, undefined, interpretFollowUp,
      interpretGradeSettings, undefined, route, interpretFollowUpCancel, interpretRevisionCorrection);
    return { accountId, planner, course, createService, generate, route, actions,
      parseCalendar, interpretPlanner, interpretMarks, interpretGradeSettings,
      interpretRevisionCorrection, interpretAttachment, interpretFollowUp };
  }

  it('sends saved Profile preferences to the real router and separate Planner draft without rewriting them', async () => {
    const { accountId, planner, createService, route, interpretPlanner } = setup();
    const chat = database!.createPaChat(accountId, 'Preference test');
    database!.createPaMemory(accountId, 'I prefer studying after 2 PM.', chat.id);
    const otherId = '00000000-0000-4000-8000-000000000002';
    database!.upsertAccount({ id: otherId, label: 'Other Profile', studentId: '25OTHER', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database!.createPaMemory(otherId, 'Other Profile prefers midnight.', null);
    for (let index = 0; index < 12; index += 1) database!.addPaMessage(accountId, chat.id, 'user', `Unrelated message ${index}`);
    const bodies: Array<Record<string, any>> = [];
    const request = vi.fn().mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init.body)); bodies.push(body);
      const text = body.tools ? undefined : JSON.stringify({ clarification: '', actions: [{
        kind: 'update', targetId: planner.id, fields: [{ field: 'dueTime', value: '10:00' }],
      }] });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: body.tools
        ? [{ functionCall: { name: 'prepare_planner_change', args: {} } }] : [{ text }] } }] }));
    });
    vi.stubGlobal('fetch', request);
    vi.mocked(route).mockImplementation((...args) => routePaToolCalls(...args));
    vi.mocked(interpretPlanner).mockImplementation((...args) => generatePaPlannerIntent(...args));
    const result = await createService().sendMessage(accountId, chat.id, 'For this time, move my session to 10 AM.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      const payload = JSON.parse(body.contents[0].parts[0].text);
      expect(payload.memories).toEqual([{ id: expect.any(String), text: 'I prefer studying after 2 PM.' }]);
      expect(body.systemInstruction.parts.map((part: { text: string }) => part.text).join('\n'))
        .toContain('Explicit instructions in the current request override saved preferences');
    }
    expect(database!.listPaMemories(accountId).map((memory) => memory.text)).toEqual(['I prefer studying after 2 PM.']);
    expect(database!.getPlannerItem(accountId, planner.id)?.dueTime).toBe('18:00');
  });

  it('finds constrained study alternatives for an ordinary assignment through chat without creating records', async () => {
    const { accountId, planner, createService, route, actions } = setup();
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_detail', id: planner.id } });
    vi.mocked(route).mockResolvedValueOnce({ calls: ['find_study_time'], drafts: { study: {
      plannerItemId: planner.id, durationMinutes: 60, clarification: '', window: {
        from: '2026-09-26T00:00:00+08:00', to: '2026-09-27T00:00:00+08:00', workStart: '14:00', workEnd: '18:00',
      },
    } } });
    const result = await createService().sendMessage(accountId, null, 'Find an hour for my assignment tomorrow after 2 PM.', 'planner');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const reply = result.data.messages.at(-1)!;
    expect(reply.text).toContain('1. 26 Sept 2026, 14:00');
    expect(reply.text).toContain('alternatives');
    expect(reply.text).toContain('Tendo records only');
    expect(reply.sources).toMatchObject([{ kind: 'planner', id: planner.id }]);
    expect(reply.actionRefs).toEqual([]);
    expect(database!.listPlannerItems(accountId)).toHaveLength(1);
    expect(database!.listPaCalendarProposals(accountId, result.data.chatId)).toHaveLength(0);
    expect(actions.propose).not.toHaveBeenCalled();
  });

  it('honors a morning exception in study slots without changing the saved afternoon preference', async () => {
    const { accountId, planner, createService, route } = setup();
    const chat = database!.createPaChat(accountId);
    database!.createPaMemory(accountId, 'I prefer studying after 2 PM.', chat.id);
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_detail', id: planner.id } });
    vi.mocked(route).mockResolvedValueOnce({ calls: ['find_study_time'], drafts: { study: {
      plannerItemId: planner.id, durationMinutes: 60, clarification: '',
      window: { from: '', to: '', workStart: '09:00', workEnd: '12:00' },
    } } });
    const result = await createService().sendMessage(accountId, chat.id, 'This time find study time before noon.', 'planner');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.messages.at(-1)?.text).toContain('1. 25 Sept 2026, 09:00');
    expect(database!.listPaMemories(accountId).map((memory) => memory.text)).toEqual(['I prefer studying after 2 PM.']);
  });

  it('does not publish study options when Calendar freshness fails', async () => {
    const { accountId, planner, generate, route, actions } = setup();
    vi.mocked(route).mockResolvedValue({ calls: ['find_study_time'], drafts: { study: {
      plannerItemId: planner.id, durationMinutes: 60, clarification: '',
    } } });
    const credentials = new PaCredentials(database!, new TestCredentialCipher());
    const pa = new PaService(database!, credentials, generate, undefined,
      { ensureFreshEvents: vi.fn().mockResolvedValue(false) }, actions, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, route);
    const result = await pa.sendMessage(accountId, null, 'Find study time for my assignment.', 'planner');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.messages.at(-1)?.text).toContain('Google Calendar could not refresh');
    expect(result.data.messages.at(-1)?.text).not.toContain('Available 60-minute');
    expect(actions.propose).not.toHaveBeenCalled();
  });

  it('anchors a Calendar proposal resumed after a conflict clarification to its own chat reply', async () => {
    const { accountId, createService, actions } = setup();
    const chat = database!.createPaChat(accountId);
    const result = await createService().proposeCalendarAction(accountId, chat.id, {
      kind: 'create', calendarId: 'primary', title: 'Study', startsAt: '2026-09-26T20:30:00+08:00',
      endsAt: '2026-09-26T21:30:00+08:00',
    });
    expect(result.ok).toBe(true);
    expect(actions.propose).toHaveBeenCalledOnce();
    const reply = database!.listPaMessages(accountId, chat.id).at(-1)!;
    expect(reply.text).toContain('Nothing has been saved yet');
    expect(reply.actionRefs).toMatchObject([{ kind: 'calendarProposal', id: 'calendar-proposal-1' }]);
  });

  it('retains both inspected deletion targets in one anchored review and blocks Planner-first Apply', async () => {
    const { accountId, planner, createService, route, actions } = setup();
    database!.savePaGoogleConnection(accountId, 'client', 'encrypted-secret', 'encrypted-refresh');
    database!.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database!.setPaSelectedCalendars(accountId, ['primary']);
    database!.replacePaGoogleEvents(accountId, 'primary', [{ id: 'event-1', calendarId: 'primary', summary: 'Study',
      startsAt: '2026-09-26T18:00:00+08:00', endsAt: '2026-09-26T19:00:00+08:00', description: null, location: null,
      etag: 'v1', status: 'confirmed', recurringEventId: null, updatedAt: '2026-09-25T00:00:00Z' }]);
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_detail', id: planner.id } });
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'calendar_list', id: '', scope: 'all' } });
    vi.mocked(route).mockResolvedValue({ calls: ['prepare_planner_change', 'prepare_calendar_change'], drafts: {
      planner: { clarification: '', actions: [{ kind: 'delete', targetId: planner.id, fields: [] }] },
      calendar: { kind: 'delete', calendarId: 'primary', eventId: 'event-1', title: '', startsAt: '', endsAt: '',
        clarification: '', needsEscalation: false, modelId: 'gemini-3.5-flash-lite', deleteScope: 'single', sendUpdates: 'none' },
    } });
    const original = vi.mocked(actions.propose).getMockImplementation()!;
    vi.mocked(actions.propose).mockImplementation(async (...args) => {
      const result = await original(...args);
      if (result.ok && result.data.kind !== 'time_clarification') {
        result.data.kind = 'delete'; result.data.deletion = { scope: 'single', targetId: 'event-1', selectedEtag: 'v1',
          originalStartsAt: '2026-09-26T18:00:00+08:00', calendarName: 'Personal', sendUpdates: 'none', guestCount: 0,
          organizerIsSelf: true, beforeRecurrence: [], afterRecurrence: null, exceptions: [] };
        database!.savePaCalendarProposal(result.data);
      }
      return result;
    });
    const pa = createService();
    const result = await pa.sendMessage(accountId, null, 'Remove my session from both Planner and Google.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String), calendarProposalId: 'calendar-proposal-1' } });
    if (!result.ok || !result.data.plannerBatchId) return;
    expect(vi.mocked(actions.propose).mock.calls[0][2]).toMatchObject({ kind: 'delete', deleteScope: 'single', sendUpdates: 'none' });
    expect(await pa.applyPlannerBatch(accountId, result.data.plannerBatchId, 'DELETE 1 PLANNER ITEM'))
      .toMatchObject({ ok: false, message: expect.stringContaining('Google Calendar deletion first') });
    expect(database!.getPlannerItem(accountId, planner.id)).not.toBeNull();
    const calendar = database!.getPaCalendarProposal(accountId, 'calendar-proposal-1')!;
    database!.savePaCalendarProposal({ ...calendar, lastApplyError: 'Google is offline' });
    const report = await pa.reportAppliedAction(accountId, result.data.chatId, result.data.messages.at(-1)!.id);
    expect(report).toMatchObject({ ok: true, data: { ready: true } });
    if (report.ok) expect(report.data.messages.at(-1)?.text).toContain('Planner removal was not executed');
  });

  it('leaves no Planner Apply review when the combined Calendar deletion needs clarification', async () => {
    const { accountId, planner, createService, route, actions, parseCalendar } = setup();
    database!.savePaGoogleConnection(accountId, 'client', 'secret', 'refresh');
    database!.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database!.setPaSelectedCalendars(accountId, ['primary']);
    database!.replacePaGoogleEvents(accountId, 'primary', [{ id: 'event-1', calendarId: 'primary', summary: 'Study',
      startsAt: '2026-09-26T18:00:00+08:00', endsAt: '2026-09-26T19:00:00+08:00', description: null, location: null,
      etag: 'v1', status: 'confirmed', recurringEventId: 'parent', updatedAt: '2026-09-25T00:00:00Z' }]);
    vi.mocked(route).mockResolvedValue({ calls: ['prepare_planner_change', 'prepare_calendar_change'], drafts: {
      planner: { clarification: '', actions: [{ kind: 'delete', targetId: planner.id, fields: [] }] },
    } });
    vi.mocked(parseCalendar).mockResolvedValue({ kind: 'delete', calendarId: 'primary', eventId: 'event-1',
      title: '', startsAt: '', endsAt: '', clarification: '', needsEscalation: false, modelId: 'gemini-3.5-flash-lite' });
    vi.mocked(actions.propose).mockResolvedValue({ ok: false, code: 'VALIDATION', message: 'Delete one occurrence or the whole series?' });
    const result = await createService().sendMessage(accountId, null, 'Delete from both.', 'planner');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.plannerBatchId).toBeUndefined();
    expect(result.data.calendarProposalId).toBeUndefined();
    expect(result.data.messages.at(-1)?.text).toContain('Delete one occurrence or the whole series?');
    expect(result.data.messages.at(-1)?.actionRefs).toEqual([]);
    expect(database!.listPaPlannerBatches(accountId, result.data.chatId).every((batch) => batch.state === 'dismissed')).toBe(true);
  });

  it('prepares a generic finite plan through the native chat route and anchors its review', async () => {
    const { accountId, createService, route } = setup();
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-09-25T00:00:00Z'));
    vi.mocked(route).mockResolvedValue({ calls: ['prepare_schedule_plan'], drafts: { schedule: {
      mode: 'flexible', title: 'LeetCode', startDate: '2026-09-26', endDate: '2026-10-30', durationMinutes: 60,
      sessionsPerDay: 2, earliest: '14:00', latest: '21:00', fixedTimes: [], excludedTimes: [],
      weekdays: [0, 1, 2, 3, 4, 5, 6], frequency: 'daily', interval: 1, planner: true, calendar: false,
      calendarId: '', clarification: '',
    } } });
    const pa = createService();
    const result = await pa.sendMessage(accountId, null, 'Flexible LeetCode sessions each day for 35 days, Planner only.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { schedulePlanId: expect.any(String) } });
    if (!result.ok || !result.data.schedulePlanId) return;
    expect(database!.getPaSchedulePlan(accountId, result.data.schedulePlanId)?.sessions).toHaveLength(70);
    expect(result.data.messages.at(-1)?.actionRefs).toEqual([{ kind: 'schedulePlan', id: result.data.schedulePlanId }]);
    expect(database!.listPlannerItems(accountId)).toHaveLength(1);
    expect(pa.listSchedulePlans(accountId, result.data.chatId)).toMatchObject({ ok: true });
  });

  it('asks for scheduling mode before creating a review when the user has not chosen recurrence', async () => {
    const { accountId, createService, route } = setup();
    vi.mocked(route).mockResolvedValue({ calls: ['respond_without_action'], clarification: 'Fixed recurring times or flexible individual sessions?' });
    const result = await createService().sendMessage(accountId, null, 'Schedule two sessions daily around my commitments.', 'planner');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.schedulePlanId).toBeUndefined();
    expect(result.data.messages.at(-1)?.text).toBe('Fixed recurring times or flexible individual sessions?');
    expect(database!.listPaSchedulePlans(accountId)).toHaveLength(0);
  });

  it('prepares Planner and Marks previews for the exact abbreviated requests', async () => {
    const { accountId, planner, course, createService, generate } = setup();
    const pa = createService();
    const moved = await pa.sendMessage(accountId, null,
      'can u change my session 1 revision for my security finals to 830pm?', 'planner');
    expect(moved).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    if (!moved.ok) return;
    expect(database!.getPlannerItem(accountId, planner.id)?.dueTime).toBe('18:00');
    expect(moved.data.messages.at(-1)?.actionRefs).toMatchObject([{ kind: 'plannerBatch', id: moved.data.plannerBatchId }]);
    const marked = await pa.sendMessage(accountId, moved.data.chatId,
      'can u update my software project management finals expected mark to 70%?', 'marks');
    expect(marked).toMatchObject({ ok: true, data: { marksBatchId: expect.any(String) } });
    if (!marked.ok) return;
    expect(database!.listGradeCourses(accountId).find((item) => item.id === course.id)?.projectedFinalPercent).toBeNull();
    expect(marked.data.messages.at(-1)?.actionRefs).toMatchObject([{ kind: 'marksBatch', id: marked.data.marksBatchId }]);
    expect(generate).not.toHaveBeenCalled();
  });

  it('lets Gemini inspect a Profile-scoped Planner list before choosing a reviewed action', async () => {
    const { accountId, planner, createService, route, interpretPlanner } = setup();
    database!.savePlannerItem({ ...planner, id: 'other-task', title: 'Unrelated assignment' });
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_list', id: '', query: 'Security' } })
      .mockResolvedValueOnce({ calls: ['prepare_planner_change'] });
    const result = await createService().sendMessage(accountId, null,
      'Move my Security Finals session 1 to 8:30 PM.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    expect(route).toHaveBeenCalledTimes(2);
    expect(vi.mocked(route).mock.calls[1][8]).toMatchObject([{
      kind: 'planner_list', found: true, record: { total: 1,
        items: [expect.objectContaining({ id: 'revision-1' })] },
    }]);
    expect(vi.mocked(route).mock.calls[0][9]).toMatchObject({ plannerItems: 2 });
    expect(vi.mocked(interpretPlanner).mock.calls[0][2].map((item) => item.id))
      .toEqual(['revision-1']);
  });

  it('does not prepare a Planner change after a failed target inspection', async () => {
    const { accountId, createService, route, interpretPlanner } = setup();
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_detail', id: 'missing-item' } })
      .mockResolvedValueOnce({ calls: ['prepare_planner_change'] });
    const result = await createService().sendMessage(accountId, null,
      'Move the missing assignment to tomorrow.', 'planner');
    if (!result.ok) throw new Error(result.message);
    expect(result.data.plannerBatchId).toBeUndefined();
    expect(result.data.messages.at(-1)?.text).toContain('could not check every matching record');
    expect(interpretPlanner).not.toHaveBeenCalled();
  });

  it('builds a reviewed Planner draft directly after its target read', async () => {
    const { accountId, createService, route, interpretPlanner } = setup();
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_detail', id: 'revision-1' } })
      .mockResolvedValueOnce({ calls: ['prepare_planner_change'], drafts: { planner: {
        clarification: '', actions: [{ kind: 'update', targetId: 'revision-1',
          fields: [{ field: 'dueTime', value: '21:30' }] }],
      } } });
    const result = await createService().sendMessage(accountId, null, 'Move Security session 1 to 9:30 PM.', 'planner');
    if (!result.ok || !result.data.plannerBatchId) throw new Error('Expected reviewed draft');
    expect(interpretPlanner).not.toHaveBeenCalled();
    expect(database!.getPaPlannerBatch(accountId, result.data.plannerBatchId))
      .toMatchObject({ state: 'pending', items: [{ after: { dueTime: '21:30' } }] });
    expect(database!.getPlannerItem(accountId, 'revision-1')?.dueTime).toBe('18:00');
  });

  it('rejects a direct Planner draft that targets a record Gemini did not inspect', async () => {
    const { accountId, planner, createService, route, interpretPlanner } = setup();
    database!.savePlannerItem({ ...planner, id: 'other-task', title: 'Unrelated task' });
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_detail', id: 'revision-1' } })
      .mockResolvedValueOnce({ calls: ['prepare_planner_change'], drafts: { planner: {
        clarification: '', actions: [{ kind: 'update', targetId: 'other-task',
          fields: [{ field: 'dueTime', value: '21:30' }] }],
      } } });
    const result = await createService().sendMessage(accountId, null, 'Move Security session 1 to 9:30 PM.', 'planner');
    if (!result.ok) throw new Error(result.message);
    expect(result.data.plannerBatchId).toBeUndefined();
    expect(result.data.messages.at(-1)?.text).toContain('not among the Planner records checked');
    expect(interpretPlanner).not.toHaveBeenCalled();
  });

  it('rejects a direct draft if its inspected Planner target changes before preparation', async () => {
    const { accountId, planner, createService, route } = setup();
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_detail', id: planner.id } })
      .mockImplementationOnce(async () => {
        database!.savePlannerItem({ ...planner, notes: 'Edited while AI was reading', updatedAt: '2026-09-25T00:01:00Z' });
        return { calls: ['prepare_planner_change'], drafts: { planner: { clarification: '', actions: [{
          kind: 'update', targetId: planner.id, fields: [{ field: 'dueTime', value: '21:30' }],
        }] } } };
      });
    const result = await createService().sendMessage(accountId, null, 'Move my session to 9:30 PM.', 'planner');
    if (!result.ok) throw new Error(result.message);
    expect(result.data.plannerBatchId).toBeUndefined();
    expect(result.data.messages.at(-1)?.text).toContain('changed after I checked');
  });

  it('builds an inspected Marks draft directly while rejecting a nonexistent component', async () => {
    const { accountId, createService, route, interpretMarks } = setup();
    const pa = createService();
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'marks_detail', id: 'marks-1' } })
      .mockResolvedValueOnce({ calls: ['prepare_marks_change'], drafts: { marks: { clarification: '',
        actions: [{ courseId: 'marks-1', componentId: '', field: 'projectedFinalPercent', value: '75' }] } } });
    const first = await pa.sendMessage(accountId, null, 'Set the expected final mark to 75%.', 'marks');
    if (!first.ok || !first.data.marksBatchId) throw new Error('Expected reviewed Marks draft');
    expect(interpretMarks).not.toHaveBeenCalled();
    expect(database!.getPaMarksBatch(accountId, first.data.marksBatchId))
      .toMatchObject({ state: 'pending', items: [{ after: { projectedFinalPercent: 75 } }] });
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'marks_detail', id: 'marks-1' } })
      .mockResolvedValueOnce({ calls: ['prepare_marks_change'], drafts: { marks: { clarification: '',
        actions: [{ courseId: 'marks-1', componentId: 'invented', field: 'componentRemove', value: '' }] } } });
    const invalid = await pa.sendMessage(accountId, first.data.chatId, 'Remove the nonexistent component.', 'marks');
    if (!invalid.ok) throw new Error(invalid.message);
    expect(invalid.data.marksBatchId).toBeUndefined();
    expect(database!.listGradeCourses(accountId)[0].components).toHaveLength(1);
  });

  it('uses an inspected Calendar event outside the ordinary 14-day context', async () => {
    const { accountId, createService, route, parseCalendar } = setup();
    database!.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database!.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database!.setPaSelectedCalendars(accountId, ['primary']);
    database!.replacePaGoogleEvents(accountId, 'primary', [{ id: 'later-event', calendarId: 'primary',
      summary: 'Synthetic study group', description: null, location: null,
      startsAt: '2026-10-15T18:00:00+08:00', endsAt: '2026-10-15T19:00:00+08:00',
      etag: 'v1', status: 'confirmed', recurringEventId: null, updatedAt: '2026-09-25T00:00:00Z' }]);
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'calendar_list', id: '',
      from: '2026-10-14', to: '2026-10-16' } }).mockResolvedValueOnce({ calls: ['prepare_calendar_change'] });
    vi.mocked(parseCalendar).mockResolvedValueOnce({ kind: 'move', calendarId: 'primary',
      eventId: 'later-event', title: 'Synthetic study group',
      startsAt: '2026-10-15T20:30:00+08:00', endsAt: '2026-10-15T21:30:00+08:00',
      clarification: '', needsEscalation: false, modelId: 'gemini-3.5-flash-lite' });
    const result = await createService().sendMessage(accountId, null,
      'Move my Synthetic study group on October 15 to 8:30 PM.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { calendarProposalId: expect.any(String) } });
    expect(vi.mocked(parseCalendar).mock.calls[0][3].calendarEvents).toMatchObject([
      { id: 'later-event', calendarId: 'primary', summary: 'Synthetic study group' },
    ]);
  });

  it('prepares an inspected Calendar draft directly and rejects an uninspected move', async () => {
    const { accountId, createService, route, parseCalendar, actions } = setup();
    database!.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database!.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database!.setPaSelectedCalendars(accountId, ['primary']);
    database!.replacePaGoogleEvents(accountId, 'primary', [{ id: 'later-event', calendarId: 'primary',
      summary: 'Study group', description: null, location: null,
      startsAt: '2026-10-15T18:00:00+08:00', endsAt: '2026-10-15T19:00:00+08:00',
      etag: 'v1', status: 'confirmed', recurringEventId: null, updatedAt: '2026-09-25T00:00:00Z' }]);
    const readTool = { kind: 'calendar_list' as const, id: '', from: '2026-10-14', to: '2026-10-16' };
    const draft = { kind: 'move' as const, calendarId: 'primary', eventId: 'later-event', title: 'Study group',
      startsAt: '2026-10-15T20:30:00+08:00', endsAt: '2026-10-15T21:30:00+08:00',
      clarification: '', needsEscalation: false, modelId: 'gemini-3.5-flash-lite' as const };
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool })
      .mockResolvedValueOnce({ calls: ['prepare_calendar_change'], drafts: { calendar: draft } });
    const pa = createService();
    const result = await pa.sendMessage(accountId, null, 'Move my study group to 8:30 PM.', 'planner');
    if (!result.ok || !result.data.calendarProposalId) throw new Error('Expected Calendar review');
    expect(parseCalendar).not.toHaveBeenCalled();
    expect(actions.propose).toHaveBeenCalledWith(accountId, result.data.chatId,
      expect.objectContaining({ eventId: 'later-event', startsAt: draft.startsAt }));
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool })
      .mockResolvedValueOnce({ calls: ['prepare_calendar_change'], drafts: { calendar: { ...draft, eventId: 'invented' } } });
    const invalid = await pa.sendMessage(accountId, result.data.chatId, 'Move the invented event.', 'planner');
    if (!invalid.ok) throw new Error(invalid.message);
    expect(invalid.data.calendarProposalId).toBeUndefined();
    expect(actions.propose).toHaveBeenCalledOnce();
  });

  it('asks to narrow after an action router repeats the same read', async () => {
    const { accountId, createService, route } = setup();
    const readTool = { kind: 'planner_list' as const, id: '', query: 'Security' };
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool })
      .mockResolvedValueOnce({ calls: [], readTool });
    const result = await createService().sendMessage(accountId, null,
      'Move every Security assignment in the past year.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: expect.arrayContaining([
      expect.objectContaining({ role: 'assistant', text: expect.stringContaining('Narrow the date range') }),
    ]) } });
    if (result.ok) expect(result.data.plannerBatchId).toBeUndefined();
  });

  it('does not prepare a bulk action from only the first page of matching records', async () => {
    const { accountId, planner, createService, route, interpretPlanner } = setup();
    for (let index = 0; index < 20; index += 1) database!.savePlannerItem({ ...planner,
      id: `security-${index}`, title: `Security assignment ${index}` });
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_list', id: '',
      query: 'Security', page: 0 } }).mockResolvedValueOnce({ calls: ['prepare_planner_change'] });
    const result = await createService().sendMessage(accountId, null,
      'Move all Security assignments to next week.', 'planner');
    if (!result.ok) throw new Error(result.message);
    expect(result.data.plannerBatchId).toBeUndefined();
    expect(result.data.messages.at(-1)?.text).toContain('could not check every matching record');
    expect(interpretPlanner).not.toHaveBeenCalled();
  });

  it('asks for the missing follow-up subject rather than claiming follow-ups are unsupported', async () => {
    const { accountId, createService, interpretFollowUp } = setup();
    const pa = createService();
    const result = await pa.sendMessage(accountId, null, 'give me a follow-up in 5 minutes', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: 'What should I remind you about?' },
    ] } });
    expect(interpretFollowUp).toHaveBeenCalledOnce();
  });

  it('saves a complete PA follow-up directly after clarification', async () => {
    const { accountId, createService, route, interpretFollowUp } = setup();
    const pa = createService();
    const first = await pa.sendMessage(accountId, null, 'give me a follow-up in 5 minutes', 'planner');
    if (!first.ok) throw new Error('Expected clarification');
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_follow_up'] });
    vi.mocked(interpretFollowUp).mockResolvedValueOnce({ condition: 'time', text: 'Check my notes',
      dueAt: '2026-09-25T08:05:00+08:00', courseCode: '', clarification: '' });
    const second = await pa.sendMessage(accountId, first.data.chatId, 'check my notes', 'planner');
    expect(second).toMatchObject({ ok: true, data: { messages: expect.arrayContaining([
      expect.objectContaining({ role: 'assistant', text: expect.stringContaining('Follow-up saved') }),
    ]) } });
    if (!second.ok) return;
    expect(second.data.messages).toHaveLength(4);
    expect(second.data.followUpProposalId).toBeUndefined();
    expect(database!.listPaFollowUps(accountId)).toMatchObject([{ text: 'Check my notes', state: 'pending' }]);
    expect(database!.listPaFollowUpProposals(accountId, first.data.chatId)).toHaveLength(0);
  });

  it('saves a complete follow-up draft in its selected tool call without another model request', async () => {
    const { accountId, createService, route, interpretFollowUp } = setup();
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_follow_up'], drafts: { followUp: {
      condition: 'time', text: 'Check my notes', dueAt: '2026-09-25T08:05:00+08:00',
      courseCode: '', clarification: '',
    } } });
    const result = await createService().sendMessage(accountId, null, 'Remind me to check my notes in five minutes.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { followUpsChanged: true } });
    expect(interpretFollowUp).not.toHaveBeenCalled();
    expect(database!.listPaFollowUps(accountId)).toMatchObject([{ text: 'Check my notes', state: 'pending' }]);
  });

  it('uses an inspected CGPA settings draft and rejects a stale settings read', async () => {
    const { accountId, createService, route, interpretGradeSettings } = setup();
    const pa = createService();
    const draft = { clarification: '', priorCgpa: '3.3', totalEarnedCredits: '',
      transferredCredits: '', otherUngradedCredits: '' };
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'grade_settings', id: '' } })
      .mockResolvedValueOnce({ calls: ['prepare_grade_settings'], drafts: { gradeSettings: draft } });
    const result = await pa.sendMessage(accountId, null, 'Set my prior CGPA to 3.3.', 'marks');
    if (!result.ok || !result.data.gradeSettingsProposalId) throw new Error('Expected baseline review');
    expect(interpretGradeSettings).not.toHaveBeenCalled();
    expect(database!.getPaGradeSettingsProposal(accountId, result.data.gradeSettingsProposalId))
      .toMatchObject({ state: 'pending', after: { priorCgpa: 3.3 } });
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'grade_settings', id: '' } })
      .mockImplementationOnce(async () => {
        database!.saveGradeSettings(accountId, { priorCgpa: 3.1, totalEarnedCredits: 60,
          transferredCredits: 0, otherUngradedCredits: 0 });
        return { calls: ['prepare_grade_settings'], drafts: { gradeSettings: draft } };
      });
    const stale = await pa.sendMessage(accountId, result.data.chatId, 'Set my prior CGPA to 3.3.', 'marks');
    if (!stale.ok) throw new Error(stale.message);
    expect(stale.data.gradeSettingsProposalId).toBeUndefined();
    expect(stale.data.messages.at(-1)?.text).toContain('changed after I checked');
  });

  it('cancels a named pending PA follow-up directly from chat', async () => {
    const { accountId, createService, route } = setup();
    database!.savePaFollowUp({ id: 'followup-1', accountId, text: 'Check my notes', condition: 'time',
      dueAt: '2026-09-25T08:05:00+08:00', courseCode: null, state: 'pending',
      createdAt: '2026-09-25T00:00:00.000Z', updatedAt: '2026-09-25T00:00:00.000Z',
      deliveredAt: null, readAt: null });
    vi.mocked(route).mockResolvedValueOnce({ calls: ['cancel_follow_up'] });
    const result = await createService().sendMessage(accountId, null, 'Cancel my Check my notes reminder.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: expect.stringContaining('Cancelled') },
    ] } });
    expect(database!.getPaFollowUp(accountId, 'followup-1')?.state).toBe('dismissed');
  });

  it('prepares Planner and Calendar changes under one assistant reply without applying either', async () => {
    const { accountId, createService } = setup();
    database!.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database!.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database!.setPaSelectedCalendars(accountId, ['primary']);
    const pa = createService();
    const result = await pa.sendMessage(accountId, null,
      'can u change my session 1 revision to 830pm and change the one on my google calendar as well', 'planner');
    expect(result).toMatchObject({ ok: true, data: {
      plannerBatchId: expect.any(String), calendarProposalId: 'calendar-proposal-1',
    } });
    if (!result.ok) return;
    expect(result.data.messages).toHaveLength(2);
    expect(result.data.messages.at(-1)?.actionRefs).toEqual([
      { kind: 'plannerBatch', id: result.data.plannerBatchId },
      { kind: 'calendarProposal', id: result.data.calendarProposalId },
    ]);
  });

  it('replaces a pending Planner preview only after a corrected preview is valid', async () => {
    const { accountId, createService, route, interpretPlanner } = setup();
    const pa = createService();
    const first = await pa.sendMessage(accountId, null, 'Move my Security Finals session 1 to 8:30 PM.', 'planner');
    if (!first.ok || !first.data.plannerBatchId) throw new Error('Expected the first Planner preview');
    const oldId = first.data.plannerBatchId;
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_planner_change'],
      revisions: { prepare_planner_change: oldId } });
    vi.mocked(interpretPlanner).mockResolvedValueOnce({ clarification: '', actions: [{ kind: 'update',
      targetId: 'revision-1', fields: [{ field: 'dueTime', value: '21:30' }] }] });
    const second = await pa.sendMessage(accountId, first.data.chatId, 'Actually make it 9:30 PM.', 'planner');
    if (!second.ok || !second.data.plannerBatchId) throw new Error('Expected the corrected Planner preview');
    const oldReview = database!.getPaPlannerBatch(accountId, oldId);
    expect(oldReview).toMatchObject({ state: 'dismissed', supersededBy: second.data.plannerBatchId });
    expect(database!.getPaPlannerBatch(accountId, second.data.plannerBatchId)).toMatchObject({ state: 'pending' });
    expect(await pa.applyPlannerBatch(accountId, oldId, '')).toMatchObject({ ok: false });
    expect(database!.getPlannerItem(accountId, 'revision-1')?.dueTime).toBe('18:00');
    expect(vi.mocked(interpretPlanner).mock.calls.at(-1)?.[1]).toContain('Pending preview:');
  });

  it('replaces a pending Marks edit after the user corrects its expected final mark', async () => {
    const { accountId, createService, route, interpretMarks } = setup();
    const pa = createService();
    const first = await pa.sendMessage(accountId, null,
      'Update my Software Project Management expected mark to 70%.', 'marks');
    if (!first.ok || !first.data.marksBatchId) throw new Error('Expected a Marks preview');
    const oldId = first.data.marksBatchId;
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_marks_change'],
      revisions: { prepare_marks_change: oldId } });
    vi.mocked(interpretMarks).mockResolvedValueOnce({ clarification: '', actions: [{ courseId: 'marks-1',
      componentId: '', field: 'projectedFinalPercent', value: '75' }] });
    const corrected = await pa.sendMessage(accountId, first.data.chatId, 'Actually make that 75%.', 'marks');
    if (!corrected.ok || !corrected.data.marksBatchId) throw new Error('Expected a corrected Marks preview');
    expect(database!.getPaMarksBatch(accountId, oldId)).toMatchObject({
      state: 'dismissed', supersededBy: corrected.data.marksBatchId,
    });
    expect(database!.getPaMarksBatch(accountId, corrected.data.marksBatchId)).toMatchObject({
      state: 'pending', items: [{ after: { projectedFinalPercent: 75 } }],
    });
    expect(await pa.applyMarksBatch(accountId, oldId)).toMatchObject({ ok: false });
  });

  it('replaces a pending Marks baseline preview after a corrected CGPA value', async () => {
    const { accountId, createService, route, interpretGradeSettings } = setup();
    const pa = createService();
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_grade_settings'] });
    const first = await pa.sendMessage(accountId, null, 'Set my prior CGPA to 3.2.', 'marks');
    if (!first.ok || !first.data.gradeSettingsProposalId) throw new Error('Expected a baseline preview');
    const oldId = first.data.gradeSettingsProposalId;
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_grade_settings'],
      revisions: { prepare_grade_settings: oldId } });
    vi.mocked(interpretGradeSettings).mockResolvedValueOnce({ clarification: '', priorCgpa: '3.3',
      totalEarnedCredits: '', transferredCredits: '', otherUngradedCredits: '' });
    const corrected = await pa.sendMessage(accountId, first.data.chatId, 'Actually make it 3.3.', 'marks');
    if (!corrected.ok || !corrected.data.gradeSettingsProposalId) throw new Error('Expected a corrected baseline preview');
    expect(database!.getPaGradeSettingsProposal(accountId, oldId)).toMatchObject({
      state: 'dismissed', supersededBy: corrected.data.gradeSettingsProposalId,
    });
    expect(database!.getPaGradeSettingsProposal(accountId, corrected.data.gradeSettingsProposalId))
      .toMatchObject({ state: 'pending', after: { priorCgpa: 3.3 } });
    expect(await pa.applyGradeSettingsProposal(accountId, oldId)).toMatchObject({ ok: false });
  });

  it('corrects a pending Revision Session time without saving either preview', async () => {
    const { accountId, createService, route, interpretRevisionCorrection } = setup();
    const exam: PlannerItem = { id: 'exam-1', accountId, type: 'final_exam', title: 'Security Finals',
      courseCode: 'BMXX1001', dueDate: '2026-10-10', dueTime: '09:00', priority: 'high',
      status: 'planned', notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-24T00:00:00Z', updatedAt: '2026-09-24T00:00:00Z' };
    database!.savePlannerItem(exam);
    const chatId = database!.createPaChat(accountId).id;
    database!.addPaMessage(accountId, chatId, 'user', 'Plan Security Finals revision.');
    const reply = database!.addPaMessage(accountId, chatId, 'assistant', 'Revision plan ready.', 'Tendo local');
    const session: PlannerItem = { ...exam, id: 'session-1', type: 'study_session',
      title: 'Revision: Security Finals · session 1', dueDate: '2026-09-27', dueTime: '18:00',
      studyDurationMinutes: 60, revisionForPlannerItemId: exam.id, remindersEnabled: false,
      reminders: [], notificationText: null };
    const oldBatch = { id: 'revision-old', accountId, chatId, prompt: 'Plan Security Finals revision.',
      createdAt: reply.createdAt, state: 'pending' as const, items: [{ id: session.id,
        examPlannerItemId: exam.id, examTitle: exam.title, examUpdatedAt: exam.updatedAt,
        plannerItem: session, selected: true, copyToCalendar: false, calendarId: null,
        plannerState: 'pending' as const, calendarState: 'skipped' as const,
        calendarProposalId: null, error: null }] };
    database!.savePaRevisionBatch(oldBatch);
    database!.anchorPaAction(accountId, chatId, reply.id, 'revisionBatch', oldBatch.id);
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_revision_plan'],
      revisions: { prepare_revision_plan: oldBatch.id } });
    vi.mocked(interpretRevisionCorrection).mockResolvedValueOnce({ clarification: '', items: [{
      itemId: session.id, title: session.title, dueDate: session.dueDate, dueTime: '20:30',
      durationMinutes: 60, selected: true, copyToCalendar: false, calendarId: '',
    }] });
    const pa = createService();
    const corrected = await pa.sendMessage(accountId, chatId, 'Actually make session 1 at 8:30 PM.', 'planner');
    if (!corrected.ok || !corrected.data.revisionBatchId) throw new Error('Expected corrected revision preview');
    expect(database!.getPaRevisionBatch(accountId, oldBatch.id)).toMatchObject({
      state: 'dismissed', supersededBy: corrected.data.revisionBatchId,
    });
    expect(database!.getPaRevisionBatch(accountId, corrected.data.revisionBatchId)).toMatchObject({
      state: 'pending', items: [{ plannerItem: { dueTime: '20:30' } }],
    });
    expect(database!.getPlannerItem(accountId, session.id)).toBeNull();
    expect(await pa.applyRevisionBatch(accountId, oldBatch.id)).toMatchObject({ ok: false });
    const pending = database!.getPaRevisionBatch(accountId, corrected.data.revisionBatchId)!;
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_revision_plan'],
      revisions: { prepare_revision_plan: pending.id }, drafts: { revisionCorrection: { clarification: '', items: [{
        itemId: pending.items[0].id, title: session.title, dueDate: session.dueDate, dueTime: '21:30',
        durationMinutes: 60, selected: true, copyToCalendar: false, calendarId: '',
      }] } } });
    const direct = await pa.sendMessage(accountId, chatId, 'Make session 1 at 9:30 PM instead.', 'planner');
    if (!direct.ok || !direct.data.revisionBatchId) throw new Error('Expected a direct revision correction');
    expect(interpretRevisionCorrection).toHaveBeenCalledOnce();
    expect(database!.getPaRevisionBatch(accountId, direct.data.revisionBatchId))
      .toMatchObject({ state: 'pending', items: [{ plannerItem: { dueTime: '21:30' } }] });
  });

  it('creates a reviewed revision plan directly from an inspected Final Exam target', async () => {
    const { accountId, createService, route } = setup();
    const exam: PlannerItem = { id: 'exam-1', accountId, type: 'final_exam', title: 'Security Finals',
      courseCode: 'BMXX1001', dueDate: '2026-10-07', dueTime: '09:00', priority: 'high',
      status: 'planned', notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-24T00:00:00Z', updatedAt: '2026-09-24T00:00:00Z' };
    database!.savePlannerItem(exam);
    vi.mocked(route).mockResolvedValueOnce({ calls: [], readTool: { kind: 'planner_detail', id: exam.id } })
      .mockResolvedValueOnce({ calls: ['prepare_revision_plan'], drafts: { revision: {
        examPlannerIds: [exam.id], sessionsPerExam: 2, durationMinutes: 60, clarification: '',
      } } });
    const result = await createService().sendMessage(accountId, null, 'Plan two one-hour revisions for Security Finals.', 'planner');
    if (!result.ok || !result.data.revisionBatchId) throw new Error('Expected a revision plan');
    expect(database!.getPaRevisionBatch(accountId, result.data.revisionBatchId))
      .toMatchObject({ state: 'pending', items: [
        { examPlannerItemId: exam.id, plannerItem: { studyDurationMinutes: 60 } },
        { examPlannerItemId: exam.id, plannerItem: { studyDurationMinutes: 60 } },
      ] });
    expect(database!.listPlannerItems(accountId).filter((item) => item.type === 'study_session')).toHaveLength(0);
  });

  it('validates a complete new Marks-plan tool draft before showing Apply', async () => {
    const { accountId, createService, route } = setup();
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_marks_plan'], drafts: { marksPlan: {
      kind: 'create', targetId: '', courseCode: 'TEST2001', courseName: 'Synthetic course', creditHours: 3,
      targetPercent: 80, finalExamWeight: 50, components: [{ name: 'Coursework', weight: 100 }], clarification: '',
    } } });
    const result = await createService().sendMessage(accountId, null,
      'Create TEST2001 Synthetic course, 3 credits, target 80%, 50% final, one coursework component.', 'marks');
    if (!result.ok || !result.data.marksPlanProposalId) throw new Error('Expected new Marks-plan preview');
    expect(database!.getPaMarksPlanProposal(accountId, result.data.marksPlanProposalId))
      .toMatchObject({ kind: 'create', state: 'pending', after: { courseCode: 'TEST2001' } });
    expect(database!.listGradeCourses(accountId)).toHaveLength(1);
  });

  it('retargets an awaiting-file attachment request without selecting a file', async () => {
    const { accountId, planner, createService, route, interpretAttachment } = setup();
    database!.savePlannerItem({ ...planner, id: 'other-task', title: 'Unrelated assignment' });
    const pa = createService();
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_attachment_request'] });
    const first = await pa.sendMessage(accountId, null, 'Attach a file to Security Finals session 1.', 'planner');
    if (!first.ok || !first.data.attachmentRequestId) throw new Error('Expected file request');
    const oldId = first.data.attachmentRequestId;
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_attachment_request'],
      revisions: { prepare_attachment_request: oldId } });
    vi.mocked(interpretAttachment).mockResolvedValueOnce({ plannerItemId: 'other-task', clarification: '' });
    const corrected = await pa.sendMessage(accountId, first.data.chatId,
      'Actually attach it to the Unrelated assignment instead.', 'planner');
    if (!corrected.ok || !corrected.data.attachmentRequestId) throw new Error('Expected corrected file request');
    expect(database!.getPaAttachmentRequest(accountId, oldId)).toMatchObject({
      state: 'dismissed', supersededBy: corrected.data.attachmentRequestId,
    });
    expect(database!.getPaAttachmentRequest(accountId, corrected.data.attachmentRequestId))
      .toMatchObject({ state: 'awaiting_file', plannerItemId: 'other-task' });
    expect(await pa.prepareAttachmentRequest(accountId, oldId, ['/tmp/unused'])).toMatchObject({ ok: false });
  });

  it('keeps the old preview when a correction cannot be prepared, and asks which when ambiguous', async () => {
    const { accountId, createService, route, interpretPlanner } = setup();
    const pa = createService();
    const first = await pa.sendMessage(accountId, null, 'Move my Security Finals session 1 to 8:30 PM.', 'planner');
    if (!first.ok || !first.data.plannerBatchId) throw new Error('Expected the first Planner preview');
    const oldId = first.data.plannerBatchId;
    vi.mocked(route).mockResolvedValueOnce({ calls: ['respond_without_action'],
      clarification: 'Which pending Planner change do you mean?' });
    const ambiguous = await pa.sendMessage(accountId, first.data.chatId, 'Make it later.', 'planner');
    expect(ambiguous).toMatchObject({ ok: true, data: { messages: expect.arrayContaining([
      expect.objectContaining({ role: 'assistant', text: 'Which pending Planner change do you mean?' }),
    ]) } });
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_planner_change'],
      revisions: { prepare_planner_change: oldId } });
    vi.mocked(interpretPlanner).mockResolvedValueOnce({ clarification: 'Which day should I use?', actions: [] });
    const failed = await pa.sendMessage(accountId, first.data.chatId, 'Actually move that one.', 'planner');
    expect(failed).toMatchObject({ ok: true });
    expect(database!.getPaPlannerBatch(accountId, oldId)).toMatchObject({ state: 'pending' });
    expect(database!.listPaPlannerBatches(accountId, first.data.chatId)).toHaveLength(1);
  });

  it('asks which pending review a short correction means if routing omits its target', async () => {
    const { accountId, createService, route, interpretPlanner } = setup();
    const pa = createService();
    const first = await pa.sendMessage(accountId, null, 'Move Security session 1 to 8:30 PM.', 'planner');
    if (!first.ok || !first.data.plannerBatchId) throw new Error('Expected first preview');
    const second = await pa.sendMessage(accountId, first.data.chatId,
      'Move Security session 1 to 9:00 PM.', 'planner');
    if (!second.ok || !second.data.plannerBatchId) throw new Error('Expected second preview');
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_planner_change'] });
    const beforeCalls = vi.mocked(interpretPlanner).mock.calls.length;
    const answer = await pa.sendMessage(accountId, first.data.chatId, 'Actually make it 9:30 PM.', 'planner');
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.data.plannerBatchId).toBeUndefined();
    expect(answer.data.messages.at(-1)?.text).toContain('Which pending review');
    expect(vi.mocked(interpretPlanner).mock.calls).toHaveLength(beforeCalls);
    expect(database!.getPaPlannerBatch(accountId, first.data.plannerBatchId)?.state).toBe('pending');
    expect(database!.getPaPlannerBatch(accountId, second.data.plannerBatchId)?.state).toBe('pending');
  });

  it('keeps a two-item Planner review when a correction only reproduces one item', async () => {
    const { accountId, planner, createService, route } = setup();
    const chatId = database!.createPaChat(accountId).id;
    database!.addPaMessage(accountId, chatId, 'user', 'Change both revision items.');
    const reply = database!.addPaMessage(accountId, chatId, 'assistant', 'Both changes ready.', 'Tendo local');
    const second = { ...planner, id: 'revision-2', title: 'Security Finals session 2' };
    database!.savePlannerItem(second);
    const oldBatch = { id: 'old-two-item-review', accountId, chatId,
      semesterId: database!.getCurrentSemester(accountId)!.id, prompt: 'Change both revision items.',
      createdAt: reply.createdAt, state: 'pending' as const, items: [planner, second].map((item) => ({
        id: `change-${item.id}`, kind: 'save' as const, before: item, after: { ...item, dueTime: '20:30' },
        evictedPin: null, selected: true, state: 'pending' as const, error: null,
      })) };
    database!.savePaPlannerBatch(oldBatch);
    database!.anchorPaAction(accountId, chatId, reply.id, 'plannerBatch', oldBatch.id);
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_planner_change'],
      revisions: { prepare_planner_change: oldBatch.id } });
    const result = await createService().sendMessage(accountId, chatId, 'Actually make it 9:30 PM.', 'planner');
    if (!result.ok) throw new Error(result.message);
    expect(result.data.plannerBatchId).toBeUndefined();
    expect(database!.getPaPlannerBatch(accountId, oldBatch.id)?.state).toBe('pending');
    expect(database!.listPaPlannerBatches(accountId, chatId).filter((item) => item.state === 'pending'))
      .toHaveLength(1);
  });

  it('replaces a pending Calendar preview without changing Google Calendar', async () => {
    const { accountId, createService, route, actions } = setup();
    database!.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database!.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database!.setPaSelectedCalendars(accountId, ['primary']);
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_calendar_change'] });
    const pa = createService();
    const first = await pa.sendMessage(accountId, null, 'Create a study Calendar event at 8:30 PM.', 'planner');
    if (!first.ok || !first.data.calendarProposalId) throw new Error('Expected the first Calendar preview');
    const oldId = first.data.calendarProposalId;
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_calendar_change'],
      revisions: { prepare_calendar_change: oldId } });
    vi.mocked(actions.propose).mockImplementationOnce(async (_accountId, chatId) => {
      const proposal: PaCalendarProposal = { ...database!.getPaCalendarProposal(accountId, oldId)!,
        id: 'calendar-proposal-2', chatId, startsAt: '2026-09-26T21:30:00+08:00',
        endsAt: '2026-09-26T22:30:00+08:00' };
      database!.savePaCalendarProposal(proposal);
      return { ok: true, data: proposal };
    });
    const second = await pa.sendMessage(accountId, first.data.chatId, 'Actually make it 9:30 PM.', 'planner');
    expect(second).toMatchObject({ ok: true, data: { calendarProposalId: 'calendar-proposal-2' } });
    expect(database!.getPaCalendarProposal(accountId, oldId)).toMatchObject({
      state: 'dismissed', supersededBy: 'calendar-proposal-2',
    });
    expect(database!.getPaCalendarProposal(accountId, 'calendar-proposal-2')?.state).toBe('pending');
  });

  it('asks about both parts of a combined review before retiring an untouched Calendar part', async () => {
    const { accountId, createService, route, interpretPlanner } = setup();
    database!.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database!.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database!.setPaSelectedCalendars(accountId, ['primary']);
    const pa = createService();
    const first = await pa.sendMessage(accountId, null,
      'Move my revision to 8:30 PM and change the one on my calendar as well.', 'planner');
    if (!first.ok || !first.data.plannerBatchId || !first.data.calendarProposalId) throw new Error('Expected both previews');
    const oldPlannerId = first.data.plannerBatchId;
    const oldCalendarId = first.data.calendarProposalId;
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_planner_change'],
      revisions: { prepare_planner_change: oldPlannerId } });
    const asked = await pa.sendMessage(accountId, first.data.chatId, 'Actually make it 9:30 PM.', 'planner');
    expect(asked).toMatchObject({ ok: true, data: { messages: expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining('correct both parts') }),
    ]) } });
    expect(database!.getPaPlannerBatch(accountId, oldPlannerId)?.state).toBe('pending');
    expect(database!.getPaCalendarProposal(accountId, oldCalendarId)?.state).toBe('pending');
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_planner_change'],
      revisions: { prepare_planner_change: oldPlannerId }, partialCombinedRevision: true });
    vi.mocked(interpretPlanner).mockResolvedValueOnce({ clarification: '', actions: [{ kind: 'update',
      targetId: 'revision-1', fields: [{ field: 'dueTime', value: '21:30' }] }] });
    const corrected = await pa.sendMessage(accountId, first.data.chatId, 'Only change the Planner item to 9:30 PM.', 'planner');
    if (!corrected.ok || !corrected.data.plannerBatchId) throw new Error('Expected corrected Planner preview');
    expect(database!.getPaPlannerBatch(accountId, oldPlannerId)).toMatchObject({
      state: 'dismissed', supersededBy: corrected.data.plannerBatchId,
    });
    expect(database!.getPaCalendarProposal(accountId, oldCalendarId)).toMatchObject({ state: 'dismissed' });
    expect(corrected.data.messages.at(-1)?.text).toContain('untouched part');
  });

  it('keeps both old previews when one half of a combined correction cannot be prepared', async () => {
    const { accountId, createService, route, actions } = setup();
    database!.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database!.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database!.setPaSelectedCalendars(accountId, ['primary']);
    const pa = createService();
    const first = await pa.sendMessage(accountId, null,
      'Move my revision to 8:30 PM and change the one on my calendar as well.', 'planner');
    if (!first.ok || !first.data.plannerBatchId || !first.data.calendarProposalId) throw new Error('Expected both previews');
    const oldPlannerId = first.data.plannerBatchId;
    const oldCalendarId = first.data.calendarProposalId;
    vi.mocked(route).mockResolvedValueOnce({ calls: ['prepare_planner_change', 'prepare_calendar_change'],
      revisions: { prepare_planner_change: oldPlannerId, prepare_calendar_change: oldCalendarId } });
    vi.mocked(actions.propose).mockResolvedValueOnce({ ok: false, code: 'CONNECTIVITY', message: 'Google is offline.' });
    const correction = await pa.sendMessage(accountId, first.data.chatId,
      'Move both Planner and Calendar to 9:30 PM instead.', 'planner');
    if (!correction.ok) throw new Error(correction.message);
    expect(correction.data.plannerBatchId).toBeUndefined();
    expect(correction.data.calendarProposalId).toBeUndefined();
    expect(database!.getPaPlannerBatch(accountId, oldPlannerId)?.state).toBe('pending');
    expect(database!.getPaCalendarProposal(accountId, oldCalendarId)?.state).toBe('pending');
    expect(database!.listPaPlannerBatches(accountId, first.data.chatId).filter((item) => item.state === 'pending'))
      .toHaveLength(1);
  });

  it('adds one verified Apply result reply only after the anchored review finishes', async () => {
    const { accountId, createService, generate } = setup();
    const pa = createService();
    const first = await pa.sendMessage(accountId, null, 'Move my Security Finals session 1 to 8:30 PM.', 'planner');
    if (!first.ok || !first.data.plannerBatchId) throw new Error('Expected a Planner preview');
    const sourceMessageId = first.data.messages.at(-1)!.id;
    expect(await pa.reportAppliedAction(accountId, first.data.chatId, sourceMessageId))
      .toMatchObject({ ok: true, data: { ready: false } });
    const pending = database!.getPaPlannerBatch(accountId, first.data.plannerBatchId)!;
    database!.savePaPlannerBatch({ ...pending, state: 'applied',
      items: pending.items.map((item) => ({ ...item, state: 'applied' })) });
    const reported = await pa.reportAppliedAction(accountId, first.data.chatId, sourceMessageId);
    expect(reported).toMatchObject({ ok: true, data: { ready: true, messages: expect.arrayContaining([
      expect.objectContaining({ role: 'assistant', text: expect.stringContaining('Saved Security Finals session 1') }),
    ]) } });
    expect(database!.getPaActionReport(accountId, first.data.chatId, sourceMessageId)).not.toBeNull();
    expect(vi.mocked(generate).mock.calls[0][3]).toMatchObject({ planner: [], calendarEvents: [],
      memories: [], recentChat: [], chatActions: [] });
    const repeated = await pa.reportAppliedAction(accountId, first.data.chatId, sourceMessageId);
    expect(repeated).toMatchObject({ ok: true, data: { ready: true } });
    expect(database!.listPaMessages(accountId, first.data.chatId)).toHaveLength(3);
  });

  it('uses the final Gemini reply when it acknowledges the recorded Apply result', async () => {
    const { accountId, createService, generate } = setup();
    const pa = createService();
    const prepared = await pa.sendMessage(accountId, null, 'Move Security session 1 to 8:30 PM.', 'planner');
    if (!prepared.ok || !prepared.data.plannerBatchId) throw new Error('Expected Planner review');
    const batch = database!.getPaPlannerBatch(accountId, prepared.data.plannerBatchId)!;
    database!.savePaPlannerBatch({ ...batch, state: 'applied',
      items: batch.items.map((item) => ({ ...item, state: 'applied' })) });
    vi.mocked(generate).mockImplementationOnce(async (_key, _model, _question, context) => ({
      answer: 'Your Security revision is saved for 8:30 PM.', needsEscalation: false,
      modelId: 'gemini-3.5-flash-lite', sources: [], executionFingerprint: context.verifiedExecution?.fingerprint,
    }));
    const result = await pa.reportAppliedAction(accountId, prepared.data.chatId, prepared.data.messages.at(-1)!.id);
    if (!result.ok) throw new Error(result.message);
    expect(result.data.messages.at(-1)).toMatchObject({ text: 'Your Security revision is saved for 8:30 PM.',
      modelId: 'gemini-3.5-flash-lite' });
    expect(vi.mocked(generate).mock.calls.at(-1)?.[3].verifiedExecution?.outcomes[0].details)
      .toMatchObject({ items: [{ state: 'applied', changes: expect.arrayContaining([
        { field: 'dueTime', before: '18:00', after: '20:30' },
      ]) }] });
  });

  it('reports Planner success with an unconfirmed Calendar attempt, then updates after retry', async () => {
    const { accountId, createService } = setup();
    database!.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database!.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database!.setPaSelectedCalendars(accountId, ['primary']);
    const pa = createService();
    const first = await pa.sendMessage(accountId, null,
      'Move my revision to 8:30 PM and change the one on my calendar as well.', 'planner');
    if (!first.ok || !first.data.plannerBatchId || !first.data.calendarProposalId) {
      throw new Error('Expected both reviews');
    }
    const sourceMessageId = first.data.messages.at(-1)!.id;
    const batch = database!.getPaPlannerBatch(accountId, first.data.plannerBatchId)!;
    database!.savePaPlannerBatch({ ...batch, state: 'applied',
      items: batch.items.map((item) => ({ ...item, state: 'applied' })) });
    const proposal = database!.getPaCalendarProposal(accountId, first.data.calendarProposalId)!;
    database!.savePaCalendarProposal({ ...proposal, lastApplyError: 'Google did not confirm the move.' });
    const failed = await pa.reportAppliedAction(accountId, first.data.chatId, sourceMessageId);
    expect(failed).toMatchObject({ ok: true, data: { ready: true } });
    if (!failed.ok) return;
    expect(failed.data.messages.at(-1)?.text).toContain('Saved Security Finals session 1');
    expect(failed.data.messages.at(-1)?.text).toContain('Google did not confirm the move');
    database!.savePaCalendarProposal({ ...proposal, state: 'applied', lastApplyError: null, appliedEventId: 'event-1' });
    const retried = await pa.reportAppliedAction(accountId, first.data.chatId, sourceMessageId);
    expect(retried).toMatchObject({ ok: true, data: { ready: true } });
    if (!retried.ok) return;
    expect(retried.data.messages).toHaveLength(4);
    expect(retried.data.messages.at(-1)?.text).toContain('Applied Google Calendar');
  });

  it('does not let the old wording checks override Gemini choosing a read-only answer', async () => {
    const { accountId, createService, route, generate } = setup();
    vi.mocked(route).mockResolvedValueOnce({ calls: ['respond_without_action'] });
    const pa = createService();
    const result = await pa.sendMessage(accountId, null,
      'Can you update my assignment deadline? I am asking what that means, not requesting a change.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: 'This is a read-only explanation.' },
    ] } });
    if (!result.ok) return;
    expect(result.data.plannerBatchId).toBeUndefined();
    expect(generate).toHaveBeenCalledOnce();
  });

  it('lets Gemini request Planner records instead of sending the ordinary question a preset list', async () => {
    const { accountId, createService, route, generate } = setup();
    vi.mocked(route).mockResolvedValueOnce({ calls: ['respond_without_action'] });
    vi.mocked(generate).mockResolvedValueOnce({ answer: '', needsEscalation: false,
      modelId: 'gemini-3.5-flash-lite', sources: [], readTool: { kind: 'planner_list', id: '' } })
      .mockResolvedValueOnce({ answer: 'Security Finals session 1 is due next.', needsEscalation: false,
        modelId: 'gemini-3.5-flash-lite', sources: [{ kind: 'planner', id: 'revision-1',
          label: 'Security Finals session 1' }] });
    const result = await createService().sendMessage(accountId, null, 'What is due next?', 'planner');
    expect(result).toMatchObject({ ok: true });
    expect(vi.mocked(generate).mock.calls[0][3]).toMatchObject({ planner: [], exams: [],
      courses: [], classes: [], attendance: [], marks: [], availableData: { plannerItems: 1 } });
    expect(vi.mocked(generate).mock.calls[1][3].toolResult).toMatchObject({ found: true,
      record: { total: 1 } });
  });

  it('tries the complex Gemini router after the ordinary model hits its daily limit', async () => {
    const { accountId, createService, route, generate } = setup();
    vi.mocked(route).mockRejectedValueOnce(new PaModelError('daily_limit'))
      .mockResolvedValueOnce({ calls: ['respond_without_action'] });
    const pa = createService();
    const result = await pa.sendMessage(accountId, null, 'What is due next?', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: 'This is a read-only explanation.' },
    ] } });
    expect(generate).toHaveBeenCalledOnce();
    expect(vi.mocked(route).mock.calls[1][10]).toBe('gemini-3.8-flash');
  });

  it('returns a quota error instead of guessing an action if both routers are exhausted', async () => {
    const { accountId, createService, route, interpretPlanner } = setup();
    vi.mocked(route).mockRejectedValueOnce(new PaModelError('daily_limit'))
      .mockRejectedValueOnce(new PaModelError('daily_limit'));
    const result = await createService().sendMessage(accountId, null,
      'Move my Security Finals session to 8:30 PM.', 'planner');
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('out of daily requests') });
    expect(interpretPlanner).not.toHaveBeenCalled();
    expect(database!.listPaPlannerBatches(accountId, database!.listPaChats(accountId)[0].id))
      .toHaveLength(0);
  });

  it('uses opt-in Gemma with Profile facts when both routers are exhausted, without preparing an action', async () => {
    const { accountId, planner, createService, route, interpretPlanner, generate } = setup();
    database!.setPaGemmaFallbackEnabled(true);
    vi.mocked(route).mockRejectedValueOnce(new PaModelError('daily_limit'))
      .mockRejectedValueOnce(new PaModelError('daily_limit'));
    vi.mocked(generate).mockResolvedValue({ answer: 'Your session is at 6 PM. No change was prepared.',
      needsEscalation: false, modelId: 'gemma-4-26b-a4b-it', sources: [] });
    const result = await createService().sendMessage(accountId, null,
      'Move my Security Finals session to 8:30 PM.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { modelId: 'gemma-4-26b-a4b-it' } });
    expect(vi.mocked(generate).mock.calls[0][1]).toBe('gemma-4-26b-a4b-it');
    expect(vi.mocked(generate).mock.calls[0][3].planner).toContainEqual(expect.objectContaining({ id: planner.id }));
    expect(interpretPlanner).not.toHaveBeenCalled();
    expect(database!.getPlannerItem(accountId, planner.id)?.dueTime).toBe('18:00');
    expect(database!.listPaPlannerBatches(accountId, database!.listPaChats(accountId)[0].id)).toHaveLength(0);
  });

  it('does not bypass the action router with Gemma on a temporary minute limit', async () => {
    const { accountId, createService, route, generate, interpretPlanner } = setup();
    database!.setPaGemmaFallbackEnabled(true);
    vi.mocked(route).mockRejectedValueOnce(new PaModelError('minute_limit'));
    expect(await createService().sendMessage(accountId, null, 'Move my session.', 'planner'))
      .toMatchObject({ ok: false, message: expect.stringContaining('temporarily rate-limited') });
    expect(generate).not.toHaveBeenCalled();
    expect(interpretPlanner).not.toHaveBeenCalled();
  });

  it('does not advance shared catch-up read state from a limited Gemma answer', async () => {
    const { accountId, createService, route, generate } = setup();
    database!.setPaGemmaFallbackEnabled(true);
    vi.mocked(route).mockRejectedValue(new PaModelError('daily_limit'));
    vi.mocked(generate).mockResolvedValue({ answer: 'Here are the supplied changes.',
      needsEscalation: false, modelId: 'gemma-4-26b-a4b-it', sources: [] });
    expect(await createService().sendMessage(accountId, null,
      'Catch me up on what changed since I last checked.', 'planner')).toMatchObject({ ok: true });
    expect(database!.getPaCatchupPosition(accountId)).toBeNull();
  });

  it('asks to narrow oversized fallback context before sending it to Gemma', async () => {
    const { accountId, createService, route, generate } = setup();
    database!.setPaGemmaFallbackEnabled(true);
    database!.connection.prepare(`INSERT INTO pa_activity
      (id, account_id, entity_type, entity_id, title, kind, observed_at)
      VALUES ('large-change', ?, 'planner_item', 'task', ?, 'updated', ?)`)
      .run(accountId, 'x'.repeat(50_000), new Date().toISOString());
    vi.mocked(route).mockRejectedValue(new PaModelError('daily_limit'));
    expect(await createService().sendMessage(accountId, null, 'What is due?', 'planner'))
      .toMatchObject({ ok: true, data: { messages: [
        { role: 'user' }, { role: 'assistant', text: expect.stringContaining('Ask about one course or item') },
      ] } });
    expect(generate).not.toHaveBeenCalled();
  });

  it('passes an older verified Planner result to both routing and the next answer', async () => {
    const { accountId, planner, createService, route, generate } = setup();
    const chatId = database!.createPaChat(accountId).id;
    database!.addPaMessage(accountId, chatId, 'user', 'Remove session 1 from Tendo and Google Calendar.');
    const firstReply = database!.addPaMessage(accountId, chatId, 'assistant', 'Planner deletion ready.', 'Tendo local');
    database!.savePaPlannerBatch({ id: 'older-batch', accountId, chatId,
      semesterId: database!.getCurrentSemester(accountId)!.id,
      prompt: 'Remove session 1 from Tendo and Google Calendar.', createdAt: firstReply.createdAt,
      state: 'applied', items: [{ id: 'older-change', kind: 'remove', before: planner, after: null,
        evictedPin: null, selected: true, state: 'applied', error: null }] });
    database!.anchorPaAction(accountId, chatId, firstReply.id, 'plannerBatch', 'older-batch');
    database!.removePlannerItem(accountId, planner.id);
    for (let index = 0; index < 10; index += 1) {
      database!.addPaMessage(accountId, chatId, 'user', `Unrelated question ${index}`);
      database!.addPaMessage(accountId, chatId, 'assistant', `Unrelated answer ${index}`, 'Tendo local');
    }
    vi.mocked(route).mockResolvedValueOnce({ calls: ['respond_without_action'] });
    const result = await createService().sendMessage(accountId, chatId, 'Did you delete it from Google?', 'planner');
    expect(result.ok).toBe(true);
    expect(vi.mocked(route).mock.calls.at(-1)?.[6]?.chatActions).toMatchObject([{
      request: 'Remove session 1 from Tendo and Google Calendar.',
      actions: [{ kind: 'plannerBatch', state: 'applied', summary: 'Removed Security Finals session 1' }],
    }]);
    expect(vi.mocked(generate).mock.calls[0][3].chatActions).toMatchObject([{
      actions: [{ kind: 'plannerBatch', state: 'applied' }],
    }]);
  });
});
