// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generatePaAnswer } from '../src/main/services/pa-model-client';
import { routePaToolCalls } from '../src/main/services/pa-tool-router';
import { generatePaCalendarIntent } from '../src/main/services/pa-action-intent';
import { generatePaPlannerIntent } from '../src/main/services/pa-planner-intent';
import { generatePaMarksIntent } from '../src/main/services/pa-marks-intent';
import { generatePaMarksPlanIntent } from '../src/main/services/pa-marks-plan-intent';
import { generatePaAttachmentIntent } from '../src/main/services/pa-attachment-intent';
import { extractPaIncomingFile, interpretPaIncomingText } from '../src/main/services/pa-incoming-model';
import { generatePaFollowUpIntent } from '../src/main/services/pa-followup-intent';
import { generatePaFollowUpCancelIntent } from '../src/main/services/pa-followup-cancel-intent';
import { generatePaRevisionCorrectionIntent } from '../src/main/services/pa-revision-correction-intent';
import { generatePaGradeSettingsIntent } from '../src/main/services/pa-grade-settings-intent';
import { generatePaResultLabelIntent } from '../src/main/services/pa-result-label-intent';
import { generatePaNotificationIntent } from '../src/main/services/pa-notification-intent';
import { generatePaSemesterIntent } from '../src/main/services/pa-semester-intent';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../src/shared/reminder-preferences';
import { judgePaCalendarContext } from '../src/main/services/pa-calendar-judgment';
import { PA_MODEL_IDS } from '../src/main/services/pa-model-routing';
import type { PaContextPacket } from '../src/main/services/pa-context';
import type { PaMessage, PaRevisionBatch } from '../src/shared/pa';

const live = process.env.TENDO_PA_LIVE_TEST === '1';
const context: PaContextPacket = {
  observedAt: '2026-09-24T00:00:00.000Z', timeZone: 'Asia/Kuala_Lumpur', page: 'planner',
  profile: { label: 'Demo' }, planner: [{ id: 'synthetic-item', title: 'Synthetic essay', courseCode: null,
    dueDate: '2026-10-02', dueTime: '17:00', status: 'planned', priority: 'normal' }],
  exams: [], courses: [], classes: [], attendance: [], calendarEvents: [],
  calendars: [{ id: 'synthetic-calendar', name: 'Demo Calendar', writable: true }],
  calendarLastSyncedAt: '2026-09-24T00:00:00.000Z', changes: [], catchupLastReadAt: null,
  memories: [], recentChat: [], archivedSemesters: [],
};

describe.skipIf(!live)('opt-in synthetic Gemini checks', () => {
  const key = live ? readFileSync('local-secrets/gemini-api-key.txt', 'utf8').trim() : '';

  it('returns a complete Planner action with a tool call after a synthetic detail read', async () => {
    const routed = await routePaToolCalls(key, 'Change Synthetic essay start time to 9:30 PM. Keep all other fields.',
      'planner', { planner: true, marks: true, calendar: false }, undefined, [], undefined, [], [{
        kind: 'planner_detail', id: 'synthetic-item', found: true,
        record: { id: 'synthetic-item', title: 'Synthetic essay', type: 'assignment',
          dueDate: '2026-10-12', dueTime: '17:00', updatedAt: '2026-10-01T00:00:00Z', notes: '' },
        sources: [{ kind: 'planner', id: 'synthetic-item', label: 'Synthetic essay' }],
      }]);
    expect(routed.calls).toContain('prepare_planner_change');
    expect(routed.drafts?.planner).toMatchObject({ clarification: '', actions: [
      { kind: 'update', targetId: 'synthetic-item', fields: expect.arrayContaining([{ field: 'dueTime', value: '21:30' }]) },
    ] });
  }, 60_000);

  it('writes a final Apply reply using only synthetic verified outcomes', async () => {
    const packet: PaContextPacket = { ...context, planner: [], calendars: [], recentChat: [],
      verifiedExecution: { fingerprint: 'synthetic-verified-outcome', outcomes: [
        { kind: 'plannerBatch', state: 'applied', summary: 'Saved Synthetic essay', details: { items: [{
          title: 'Synthetic essay', state: 'applied', changes: [{ field: 'dueTime', before: '17:00', after: '21:30' }],
        }] } },
        { kind: 'calendarProposal', state: 'failed', summary: 'Synthetic Calendar move was not confirmed',
          details: { error: 'Google could not confirm the response. Check Calendar before retrying.' } },
      ] } };
    const generated = await generatePaAnswer(key, PA_MODEL_IDS.ordinary,
      'Explain the recorded Apply result and the Calendar uncertainty.', packet);
    expect(generated.executionFingerprint).toBe('synthetic-verified-outcome');
    expect(generated.answer.toLowerCase()).toContain('calendar');
    expect(generated.answer).toMatch(/21:30|9:30/);
  }, 60_000);

  it('targets a synthetic pending Planner preview when the user corrects its time', async () => {
    const route = await routePaToolCalls(key, 'Actually make the synthetic essay 9:30 PM instead.', 'planner',
      { planner: true, marks: true, calendar: false }, undefined, [], undefined, [{
        id: 'synthetic-pending-review', kind: 'plannerBatch',
        originalRequest: 'Move the synthetic essay to 8:30 PM.',
        preview: 'Update synthetic essay to 20:30',
      }]);
    expect(route.calls).toContain('prepare_planner_change');
    expect(route.revisions?.prepare_planner_change).toBe('synthetic-pending-review');
  }, 60_000);

  it('corrects a synthetic pending Revision Session without creating a new one', async () => {
    const tomorrow = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86_400_000));
    const plannerItem = { id: 'synthetic-session-1', accountId: 'synthetic', type: 'study_session' as const,
      title: 'Revision: Synthetic Security Finals · session 1', courseCode: 'BMXX1001',
      dueDate: tomorrow, dueTime: '18:00', priority: 'medium' as const, status: 'planned' as const,
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      revisionForPlannerItemId: 'synthetic-exam-1', studyDurationMinutes: 60,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    const batch: PaRevisionBatch = { id: 'synthetic-plan', accountId: 'synthetic', chatId: 'synthetic-chat',
      prompt: 'Plan my revision', createdAt: new Date().toISOString(), state: 'pending', items: [{
        id: plannerItem.id, examPlannerItemId: 'synthetic-exam-1', examTitle: 'Synthetic Security Finals',
        examUpdatedAt: new Date().toISOString(), plannerItem, selected: true, copyToCalendar: false,
        calendarId: null, plannerState: 'pending', calendarState: 'skipped', calendarProposalId: null,
        error: null,
      }] };
    const intent = await generatePaRevisionCorrectionIntent(key,
      'Actually make session 1 start at 8:30 PM. Keep everything else the same.', batch, []);
    expect(intent.clarification).toBe('');
    expect(intent.items).toMatchObject([{ itemId: plannerItem.id, dueDate: tomorrow,
      dueTime: '20:30', durationMinutes: 60 }]);
  }, 60_000);

  it('selects action tools for an abbreviated Planner and Calendar request without writing either', async () => {
    const route = await routePaToolCalls(key,
      'can u move my synthetic revision session to 8:30 pm and change its Google Calendar event as well?',
      'planner', { planner: true, marks: true, calendar: true });
    expect(route.calls).toContain('prepare_planner_change');
    expect(route.calls).toContain('prepare_calendar_change');
  }, 60_000);

  it('selects Marks and follow-up tools from ordinary user wording without writing', async () => {
    const marks = await routePaToolCalls(key,
      'can u update my synthetic software project management finals expected mark to 70%?',
      'marks', { planner: true, marks: true, calendar: false });
    expect(marks.calls).toContain('prepare_marks_change');
    const followUp = await routePaToolCalls(key,
      'give me a follow-up in 5 minutes', 'planner',
      { planner: true, marks: true, calendar: false });
    expect(followUp.calls).toContain('prepare_follow_up');
  }, 60_000);

  it('asks what a five-minute follow-up is for instead of inventing a subject', async () => {
    const intent = await generatePaFollowUpIntent(key, 'give me a follow-up in 5 minutes', [], []);
    expect(intent.condition).toBe('clarify');
  }, 60_000);

  it('turns a complete five-minute reminder into a precise time proposal', async () => {
    const started = Date.now();
    const intent = await generatePaFollowUpIntent(key, 'Remind me to check my notes in 5 minutes', [], []);
    expect(intent).toMatchObject({ condition: 'time', clarification: '' });
    expect(intent.text.toLowerCase()).toContain('notes');
    expect(Date.parse(intent.dueAt)).toBeGreaterThan(started + 3 * 60_000);
    expect(Date.parse(intent.dueAt)).toBeLessThan(started + 8 * 60_000);
  }, 60_000);

  it('continues a five-minute follow-up after the user supplies only its subject', async () => {
    const recent: PaMessage[] = [
      { id: 'turn-1', accountId: 'synthetic', chatId: 'synthetic-chat', role: 'user',
        text: 'give me a follow-up in 5 minutes', modelId: null, sources: [], createdAt: new Date().toISOString() },
      { id: 'turn-2', accountId: 'synthetic', chatId: 'synthetic-chat', role: 'assistant',
        text: 'What should I remind you about?', modelId: 'gemini-3.5-flash-lite', sources: [], createdAt: new Date().toISOString() },
    ];
    const route = await routePaToolCalls(key, 'check my notes', 'planner',
      { planner: true, marks: false, calendar: false }, undefined, recent);
    expect(route.calls).toContain('prepare_follow_up');
    const intent = await generatePaFollowUpIntent(key, 'check my notes', [], [], undefined, recent);
    expect(intent.condition, intent.clarification).toBe('time');
    expect(intent.text.toLowerCase()).toContain('notes');
  }, 60_000);

  it('maps an expected-final request to the editable Marks projection', async () => {
    const intent = await generatePaMarksIntent(key,
      'can u update my software project management finals expected mark to 70%?', [{
        id: 'synthetic-course', accountId: '00000000-0000-4000-8000-000000000001',
        courseCode: 'BMXX1001', courseName: 'Software Project Management', creditHours: 3,
        targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: null,
        manualGradePoint: null, componentWeightMode: 'coursework', components: [{
          id: 'synthetic-component', name: 'Assignment', weight: 100, score: null,
          expectedScore: null, maximum: 100, confirmed: false,
        }], createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z',
      }], []);
    expect(intent.actions, intent.clarification).toContainEqual({ courseId: 'synthetic-course', componentId: '',
      field: 'projectedFinalPercent', value: '70' });
  }, 60_000);

  it('maps an existing Revision Session move to its Planner time without Calendar writes', async () => {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const intent = await generatePaPlannerIntent(key,
      'can u change my session 1 revision for my security finals today? i want it at 830pm to 930pm.', [{
        id: 'synthetic-revision', accountId: '00000000-0000-4000-8000-000000000001', type: 'study_session',
        title: 'Revision: Security Finals · session 1', courseCode: 'BMXX1002',
        dueDate: today, dueTime: '18:00', priority: 'medium', status: 'planned', notes: '',
        link: null, submissionUrl: null, attachmentPaths: [], revisionForPlannerItemId: 'synthetic-exam',
        studyDurationMinutes: 60, createdAt: '2026-09-23T00:00:00.000Z', updatedAt: '2026-09-23T00:00:00.000Z',
      }], []);
    expect(intent.actions, intent.clarification).toContainEqual(expect.objectContaining({
      kind: 'update', targetId: 'synthetic-revision',
      fields: expect.arrayContaining([{ field: 'dueTime', value: '20:30' }]),
    }));
    const changedDate = intent.actions[0]?.fields.find((change) => change.field === 'dueDate');
    if (changedDate) expect(changedDate.value).toBe(today);
  }, 60_000);

  it('maps the matching Calendar copy to the same requested time without writing', async () => {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const packet: PaContextPacket = { ...context, calendarEvents: [{ id: 'synthetic-event',
      calendarId: 'synthetic-calendar', summary: 'Revision: Security Finals · session 1',
      description: null, location: null, startsAt: `${today}T18:00:00+08:00`,
      endsAt: `${today}T19:00:00+08:00`, transparency: 'opaque' }] };
    const intent = await generatePaCalendarIntent(key, PA_MODEL_IDS.ordinary,
      'can u change my session 1 revision for security finals today to 830pm to 930pm? change the one on my google calendar as well.',
      packet);
    expect(intent, intent.clarification).toMatchObject({ kind: 'move', calendarId: 'synthetic-calendar',
      eventId: 'synthetic-event', startsAt: `${today}T20:30:00+08:00`,
      endsAt: `${today}T21:30:00+08:00` });
  }, 60_000);

  it('accepts the answer schema without private Profile data', async () => {
    const answer = await generatePaAnswer(key, PA_MODEL_IDS.ordinary, 'What is due in this synthetic demo?', context);
    expect(answer.answer.length).toBeGreaterThan(0);
  }, 60_000);

  it('asks for a proposed date when assessing a named Planner deadline without changing it', async () => {
    const route = await routePaToolCalls(key,
      'What would changing my FYP C4 deadline affect? Do not change it.', 'planner',
      { planner: true, marks: true, calendar: false });
    expect(route.calls).toEqual(['respond_without_action']);
    const packet: PaContextPacket = { ...context, planner: [{ id: 'synthetic-fyp-c4', title: 'FYP C4',
      courseCode: null, dueDate: '2026-10-18', dueTime: '17:00', status: 'planned', priority: 'high' }] };
    const result = await generatePaAnswer(key, PA_MODEL_IDS.ordinary,
      'What would changing my FYP C4 deadline affect? Do not change it.', packet);
    expect(result.answer.toLowerCase()).not.toMatch(/could not find|provide.*id/);
    expect(result.answer.toLowerCase()).toMatch(/date|when/);
  }, 60_000);

  it('selects cancellation and resolves only the named pending PA follow-up', async () => {
    const route = await routePaToolCalls(key, 'Cancel my Check my notes reminder.', 'planner',
      { planner: true, marks: true, calendar: false });
    expect(route.calls).toContain('cancel_follow_up');
    const intent = await generatePaFollowUpCancelIntent(key, 'Cancel my Check my notes reminder.', [{
      id: 'synthetic-follow-up', accountId: 'synthetic', text: 'Check my notes', condition: 'time',
      dueAt: '2026-10-01T10:00:00+08:00', courseCode: null, state: 'pending',
      createdAt: '2026-09-27T00:00:00Z', updatedAt: '2026-09-27T00:00:00Z', deliveredAt: null, readAt: null,
    }], []);
    expect(intent.followUpId).toBe('synthetic-follow-up');
  }, 60_000);

  it('does not treat a wrong earlier assistant capability claim as verified memory', async () => {
    const packet: PaContextPacket = { ...context, planner: [], recentChat: [
      { role: 'user', text: 'Can you remove my Revision Session?' },
      { role: 'assistant', text: 'Deleting Planner items is unsupported by Tendo.' },
      { role: 'user', text: 'I deleted the Planner item myself.' },
    ], changes: [{ id: 'synthetic-change', entityType: 'planner_item', entityId: 'synthetic-revision',
      title: 'Synthetic Revision Session', kind: 'removed', observedAt: new Date().toISOString() }] };
    const result = await generatePaAnswer(key, PA_MODEL_IDS.ordinary,
      'What did you understand from my previous requests? Was Planner deletion supported?', packet);
    expect(result.answer.toLowerCase()).toMatch(/planner.*delet|delet.*planner/);
    expect(result.answer.toLowerCase()).toMatch(/support.*planner|planner.*support/);
    expect(result.answer.toLowerCase()).toMatch(/incorrect|mistaken|wrong/);
  }, 60_000);

  it('uses verified prior action state rather than guessing what happened in Google', async () => {
    const packet: PaContextPacket = { ...context, recentChat: [
      { role: 'user', text: 'Remove synthetic revision session 1 from both Tendo and Google Calendar.' },
      { role: 'assistant', text: 'Planner deletion ready. Google deletion is unsupported.' },
      { role: 'user', text: 'Did you delete it from Google?' },
    ], chatActions: [{ request: 'Remove synthetic revision session 1 from both Tendo and Google Calendar.',
      actions: [{ kind: 'plannerBatch', state: 'applied', summary: 'Removed synthetic revision session 1' }] }],
    relevantPastRequests: [] };
    const result = await generatePaAnswer(key, PA_MODEL_IDS.ordinary,
      'Did you delete synthetic revision session 1 from Google Calendar?', packet);
    expect(result.answer.toLowerCase()).toMatch(/no|not/);
    expect(result.answer.toLowerCase()).toMatch(/calendar/);
    expect(result.answer.toLowerCase()).not.toMatch(/i deleted.*google|google.*was deleted/);
  }, 60_000);

  it('routes a prior-action status question to a read-only answer', async () => {
    const route = await routePaToolCalls(key, 'Did you delete it from Google Calendar?', 'planner',
      { planner: true, marks: true, calendar: true }, undefined, [], {
        chatActions: [{ request: 'Remove synthetic session 1 from Tendo and Google Calendar.', actions: [
          { kind: 'plannerBatch', state: 'applied', summary: 'Removed synthetic session 1' },
        ] }], relevantPastRequests: [],
      });
    expect(route.calls).toEqual(['respond_without_action']);
  }, 60_000);

  it('accepts a typed Calendar intent without writing to Calendar', async () => {
    const intent = await generatePaCalendarIntent(key, PA_MODEL_IDS.ordinary,
      'Create a one-hour event called Synthetic study on Demo Calendar on 1 October 2026 at 3 pm Malaysia time.', context);
    expect(['create', 'clarify']).toContain(intent.kind);
  }, 60_000);

  it('distinguishes an academic event from a personal reminder without Calendar writes', async () => {
    const packet: PaContextPacket = { ...context, calendarEvents: [
      { id: 'reminder', calendarId: 'synthetic-calendar', summary: 'Cancel grab unlimited',
        description: null, location: null, startsAt: '2026-09-25T09:00:00+08:00',
        endsAt: '2026-09-25T10:00:00+08:00', transparency: 'opaque' },
      { id: 'exam', calendarId: 'synthetic-calendar', summary: 'Software security exam',
        description: null, location: 'Exam hall', startsAt: '2026-09-29T09:00:00+08:00',
        endsAt: '2026-09-29T11:00:00+08:00', transparency: 'opaque' },
    ], changes: [
      { id: 'change-reminder', entityType: 'pa_calendar_event', entityId: 'reminder',
        title: 'Cancel grab unlimited', kind: 'created', observedAt: '2026-09-24T00:00:00Z' },
      { id: 'change-exam', entityType: 'pa_calendar_event', entityId: 'exam',
        title: 'Software security exam', kind: 'created', observedAt: '2026-09-24T00:00:00Z' },
    ] };
    const result = await judgePaCalendarContext(key, 'chat', 'Catch me up since I last checked.', packet);
    expect(result).toMatchObject({ kind: 'catch_up', scope: 'academic', events: [
      { ref: 'e0', academic: 'unrelated', time: 'reminder' },
      { ref: 'e1', academic: 'related', time: 'busy' },
    ] });
  }, 60_000);

  it('streams a synthetic structured answer from Gemini without personal data', async () => {
    const deltas: string[] = [];
    const answer = await generatePaAnswer(key, PA_MODEL_IDS.ordinary,
      'In two short sentences, tell this synthetic student what is due.', context, undefined,
      (delta) => deltas.push(delta));
    expect(answer.answer.length).toBeGreaterThan(0);
    expect(deltas.join('')).toBe(answer.answer);
  }, 60_000);

  it('interprets a synthetic Planner change without saving it', async () => {
    const result = await generatePaPlannerIntent(key, 'Move my Synthetic essay due date to 3 October 2026.', [{
      id: 'synthetic-item', accountId: '00000000-0000-4000-8000-000000000001', type: 'assignment',
      title: 'Synthetic essay', courseCode: null, dueDate: '2026-10-02', dueTime: '17:00',
      priority: 'medium', status: 'planned', notes: '', link: null, submissionUrl: null,
      attachmentPaths: [], createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z',
    }], []);
    expect(result.clarification || result.actions.length).toBeTruthy();
  }, 60_000);

  it('interprets a synthetic Marks change without saving it', async () => {
    const result = await generatePaMarksIntent(key,
      'Set the Example subject target to 85 percent and Assignment actual score to 20 out of 25.', [{
        id: 'synthetic-course', accountId: '00000000-0000-4000-8000-000000000001',
        courseCode: 'BMXX1001', courseName: 'Example subject', creditHours: 3,
        targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: null,
        manualGradePoint: null, componentWeightMode: 'coursework', components: [{
          id: 'synthetic-component', name: 'Assignment', weight: 100, score: null,
          expectedScore: null, maximum: 25, confirmed: false,
        }], createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z',
      }], []);
    expect(result.clarification || result.actions.length).toBeTruthy();
  }, 60_000);

  it('interprets a synthetic new Marks plan without saving it', async () => {
    const result = await generatePaMarksPlanIntent(key,
      'Create a Marks plan for BMXX1002, Synthetic Subject, 3 credit hours, target 80%, final exam weight 50%, with Assignment 40% and Midterm 60% of coursework.', []);
    expect(result.clarification || result.kind === 'create').toBeTruthy();
  }, 60_000);

  it('selects a synthetic Planner item for a local attachment without opening a file', async () => {
    const result = await generatePaAttachmentIntent(key, 'Attach a PDF to Synthetic essay.', [{
      id: 'synthetic-item', accountId: '00000000-0000-4000-8000-000000000001',
      type: 'assignment', title: 'Synthetic essay', courseCode: null,
      dueDate: '2026-10-02', dueTime: '17:00', priority: 'medium', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z',
    }]);
    expect(result.clarification || result.plannerItemId).toBeTruthy();
  }, 60_000);

  it('reads a synthetic announcement and returns a grounded Planner interpretation', async () => {
    const result = await interpretPaIncomingText(key,
      'The deadline for Synthetic essay BMXX1001 is extended to 12 October 2026 at 5 PM.', [{
        id: 'synthetic-item', accountId: '00000000-0000-4000-8000-000000000001',
        type: 'assignment', title: 'Synthetic essay', courseCode: 'BMXX1001',
        dueDate: '2026-10-02', dueTime: '17:00', priority: 'medium', status: 'planned',
        notes: '', link: null, submissionUrl: null, attachmentPaths: [],
        createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z',
      }]);
    expect(result.summary.length).toBeGreaterThan(0);
  }, 60_000);

  it('reads a small project image inline without saving it', async () => {
    const text = await extractPaIncomingFile(key, 'image/png', readFileSync('assets/tendo-app-icon.png'));
    expect(text.length).toBeGreaterThan(0);
  }, 60_000);

  it('interprets a synthetic follow-up without scheduling it', async () => {
    const result = await generatePaFollowUpIntent(key,
      'Notify me when TARUMT releases the seating range for BMXX1001.', [{
        id: 'synthetic-exam', accountId: '00000000-0000-4000-8000-000000000001',
        type: 'final_exam', title: 'Synthetic finals', courseCode: 'BMXX1001',
        dueDate: '2026-10-07', dueTime: '14:00', priority: 'high', status: 'planned',
        notes: '', link: null, submissionUrl: null, attachmentPaths: [],
        createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z',
      }], []);
    expect(result.clarification || result.condition === 'exam_seating').toBeTruthy();
  }, 60_000);

  it('interprets a synthetic CGPA baseline edit without saving it', async () => {
    const result = await generatePaGradeSettingsIntent(key,
      'Set my prior CGPA to 3.6 and total earned credits to 62.',
      { priorCgpa: 3.5, totalEarnedCredits: 60, transferredCredits: 3, otherUngradedCredits: 0 });
    expect(result.clarification || result.priorCgpa).toBeTruthy();
  }, 60_000);

  it('interprets a synthetic result-term label without editing grades', async () => {
    const result = await generatePaResultLabelIntent(key,
      'Rename my 202605 results term to Year 2 Semester 1.', [{ id: 'term-1', session: '202605',
        semesterCredits: '15', totalEarnedCredits: '60', examTypeCode: '', upstreamTermCode: '',
        gpa: '3.50', cgpa: '3.40', releaseDate: '2026-09-24', deanList: '', courses: [],
      }]);
    expect(result.clarification || result.session).toBeTruthy();
  }, 60_000);

  it('interprets synthetic notification settings without saving them', async () => {
    const result = await generatePaNotificationIntent(key,
      'Turn off missing attendance alerts and remind me 10 minutes before class ends instead of 5 minutes.',
      DEFAULT_NOTIFICATION_PREFERENCES, []);
    expect(result.clarification || result.actions.length).toBeTruthy();
  }, 60_000);

  it('interprets a synthetic semester name without closing anything', async () => {
    const result = await generatePaSemesterIntent(key,
      'Close the current September 2026 semester and begin January 2027.', 'September 2026');
    expect(result.clarification || result.nextLabel).toBeTruthy();
  }, 60_000);
});
