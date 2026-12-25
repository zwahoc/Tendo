import { z } from 'zod';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS, type PaModelId } from './pa-model-routing';
import { paMalaysiaNow } from './pa-time';
import type { PaMessage } from '../../shared/pa';
import type { PaChatRecall } from './pa-chat-recall';
import { PA_READ_TOOL_KINDS, type PaContextPacket, type PaReadToolRequest, type PaReadToolResult } from './pa-context';
import { paPlannerFieldSchema, paPlannerIntentSchema, type PaPlannerIntent } from './pa-planner-intent';
import { paMarkFieldSchema, paMarksIntentSchema, type PaMarksIntent } from './pa-marks-intent';
import { paCalendarIntentSchema, type PaCalendarIntent } from './pa-action-intent';
import { paNotificationFieldSchema, paNotificationIntentSchema, type PaNotificationIntent } from './pa-notification-intent';
import { paFollowUpIntentSchema, type PaFollowUpIntent } from './pa-followup-intent';
import { paFollowUpCancelIntentSchema, type PaFollowUpCancelIntent } from './pa-followup-cancel-intent';
import { paGradeSettingsIntentSchema, type PaGradeSettingsIntent } from './pa-grade-settings-intent';
import { paResultLabelIntentSchema, type PaResultLabelIntent } from './pa-result-label-intent';
import { paSemesterIntentSchema, type PaSemesterIntent } from './pa-semester-intent';
import { paAttachmentIntentSchema, type PaAttachmentIntent } from './pa-attachment-intent';
import { paMarksPlanIntentSchema, type PaMarksPlanIntent } from './pa-marks-plan-intent';
import { paRevisionIntentSchema, type PaRevisionIntent } from './pa-revision-intent';
import { paRevisionCorrectionIntentSchema, type PaRevisionCorrectionIntent } from './pa-revision-correction-intent';
import { paStudyIntentSchema, paStudyWindowParameters, type PaStudyIntent } from './pa-study-intent';
import { paScheduleIntentSchema, paScheduleIntentParameters, PA_SCHEDULE_INSTRUCTIONS } from './pa-schedule-intent';
import type { PaScheduleIntent } from '../../shared/pa';

const toolNames = [
  'prepare_planner_change', 'prepare_marks_change', 'prepare_follow_up',
  'prepare_calendar_change', 'prepare_revision_plan', 'cancel_follow_up', 'respond_without_action',
  'prepare_marks_plan', 'prepare_notification_settings', 'prepare_semester_closure',
  'prepare_grade_settings', 'prepare_result_label', 'prepare_attachment_request',
  'find_study_time',
  'prepare_schedule_plan',
] as const;
const nameSchema = z.enum(toolNames);
export type PaToolName = z.infer<typeof nameSchema>;

export interface PaToolRouting {
  calls: PaToolName[];
  readTool?: PaReadToolRequest;
  drafts?: { planner?: PaPlannerIntent; marks?: PaMarksIntent; calendar?: PaCalendarIntent;
    notification?: PaNotificationIntent; followUp?: PaFollowUpIntent; cancelFollowUp?: PaFollowUpCancelIntent;
    gradeSettings?: PaGradeSettingsIntent; resultLabel?: PaResultLabelIntent; semester?: PaSemesterIntent;
    attachment?: PaAttachmentIntent; marksPlan?: PaMarksPlanIntent;
    revision?: PaRevisionIntent; revisionCorrection?: PaRevisionCorrectionIntent; study?: PaStudyIntent; schedule?: PaScheduleIntent };
  revisions?: Partial<Record<PaToolName, string>>;
  clarification?: string;
  partialCombinedRevision?: boolean;
}

const readRequestSchema = z.object({ kind: z.enum(PA_READ_TOOL_KINDS), id: z.string().max(200),
  page: z.number().int().min(0).max(100).optional(), from: z.string().max(40).optional(),
  to: z.string().max(40).optional(), query: z.string().max(120).optional(),
  scope: z.enum(['academic', 'all']).optional() });

export interface PaPendingReview {
  id: string;
  kind: 'plannerBatch' | 'calendarProposal' | 'revisionBatch' | 'marksBatch' | 'marksPlanProposal'
    | 'notificationBatch' | 'gradeSettingsProposal' | 'resultLabelProposal' | 'semesterProposal'
    | 'attachmentRequest' | 'schedulePlan';
  originalRequest: string;
  preview: string;
  sessions?: Array<{ itemId: string; examId: string; title: string; dueDate: string;
    dueTime: string | null; durationMinutes: number | null | undefined; selected: boolean;
    copyToCalendar: boolean; calendarId: string }>;
}

const descriptions: Record<PaToolName, string> = {
  prepare_planner_change: 'Prepare a reviewed change to Tendo Planner items, including Revision Sessions, deadlines, statuses, notes, pins, and item reminders. Never use this for Google Calendar.',
  prepare_marks_change: 'Prepare a reviewed change to an existing Tendo Marks course plan, such as its expected final mark, target, assessment score, or weight. Never edit official results.',
  prepare_follow_up: 'Save a time-based PA follow-up or a watch for a Final Exam detail once its subject and trigger are clear. No review is required. Do not use this tool to cancel a follow-up.',
  cancel_follow_up: 'Cancel an existing pending PA follow-up, identified from the selected Profile and recent chat. Never cancel a Planner item reminder rule or Google Calendar event.',
  prepare_calendar_change: 'Prepare one Google Calendar create/move or deletion. Deletion supports a single event, one recurring occurrence, this-and-following, or the whole series. Clarify scope and guest notification choices before the exact Apply review.',
  prepare_revision_plan: 'Prepare several new Planner Revision Sessions linked to one or more Final Exams. This review also supports optional Calendar copies. Use for making a study plan, not moving an existing session.',
  prepare_marks_plan: 'Prepare creation or deletion of a complete user-owned Marks course plan. Use an existing Marks change tool for field edits.',
  prepare_notification_settings: 'Prepare a review of Profile-wide Tendo notification preferences. Use Planner change for reminders belonging to one Planner item.',
  prepare_semester_closure: 'Prepare closing the current semester and opening a new semester, with archive preview and typed confirmation.',
  prepare_grade_settings: 'Prepare a review of Marks baseline values such as prior CGPA and earned or transferred credits.',
  prepare_result_label: 'Prepare a custom name for one official result term. Does not change official marks or GPA.',
  prepare_attachment_request: 'Ask the user to choose a local file for one Planner item, then prepare a reviewed attachment link. Never pick a file automatically.',
  respond_without_action: 'The user is asking a question, chatting, or requesting an unsupported action. Answer through normal chat, without claiming any Apply preview exists.',
  find_study_time: 'Find free study-time alternatives before the deadline of one unfinished Planner item of ANY type, not only Final Exams. Does not save anything. Inspect the exact item first.',
  prepare_schedule_plan: 'Prepare a finite flexible multi-day plan or fixed recurring Google events with optional Planner sessions. No Final Exam needed. Clarify the mode, dates, times, meals and destinations before review. Corrections replace an unapplied Schedule Plan.',
};

export async function routePaToolCalls(key: string, prompt: string, page: 'courses' | 'planner' | 'marks',
  capabilities: { planner: boolean; marks: boolean; calendar: boolean }, request: typeof fetch = fetch,
  recentChat: PaMessage[] = [], recall: PaChatRecall = { chatActions: [], relevantPastRequests: [] },
  pendingReviews: PaPendingReview[] = [], readResults: PaReadToolResult[] = [],
  availableData?: PaContextPacket['availableData'], modelId: PaModelId = PA_MODEL_IDS.ordinary): Promise<PaToolRouting> {
  const available = [...toolNames];
  const plannerActionsParameter = { type: 'ARRAY', items: { type: 'OBJECT', properties: {
    kind: { type: 'STRING', enum: ['create', 'update', 'delete'] }, targetId: { type: 'STRING' },
    fields: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      field: { type: 'STRING', enum: paPlannerFieldSchema.options }, value: { type: 'STRING' },
    }, required: ['field', 'value'] } },
  }, required: ['kind', 'targetId', 'fields'] } };
  const marksActionsParameter = { type: 'ARRAY', items: { type: 'OBJECT', properties: {
    courseId: { type: 'STRING' }, componentId: { type: 'STRING' },
    field: { type: 'STRING', enum: paMarkFieldSchema.options }, value: { type: 'STRING' },
  }, required: ['courseId', 'componentId', 'field', 'value'] } };
  const calendarDraftParameter = { type: 'OBJECT', properties: {
    kind: { type: 'STRING', enum: ['create', 'move', 'delete', 'clarify'] }, calendarId: { type: 'STRING' },
    eventId: { type: 'STRING' }, title: { type: 'STRING' }, startsAt: { type: 'STRING' },
    endsAt: { type: 'STRING' }, clarification: { type: 'STRING' },
    sourcePlannerItemId: { type: 'STRING' },
    deleteScope: { type: 'STRING', enum: ['single', 'occurrence', 'following', 'series'] },
    sendUpdates: { type: 'STRING', enum: ['all', 'none'] },
  }, required: ['kind', 'calendarId', 'eventId', 'title', 'startsAt', 'endsAt', 'clarification'] };
  const string = { type: 'STRING' };
  const object = (properties: Record<string, unknown>) => ({ type: 'OBJECT', properties, required: Object.keys(properties) });
  const draftParameters: Partial<Record<PaToolName, unknown>> = {
    prepare_notification_settings: object({ clarification: string, actions: { type: 'ARRAY', items: object({
      field: { type: 'STRING', enum: paNotificationFieldSchema.options }, jsonValue: string }) } }),
    prepare_follow_up: object({ condition: { type: 'STRING', enum: ['time', 'exam_venue', 'exam_seating', 'exam_index', 'clarify'] },
      text: string, dueAt: string, courseCode: string, clarification: string }),
    cancel_follow_up: object({ followUpId: string, clarification: string }),
    prepare_grade_settings: object({ priorCgpa: string, totalEarnedCredits: string,
      transferredCredits: string, otherUngradedCredits: string, clarification: string }),
    prepare_result_label: object({ session: string, label: string, clarification: string }),
    prepare_semester_closure: object({ nextLabel: string, clarification: string }),
    prepare_attachment_request: object({ plannerItemId: string, clarification: string }),
    prepare_marks_plan: object({ kind: { type: 'STRING', enum: ['create', 'delete', 'clarify'] },
      targetId: string, courseCode: string, courseName: string, creditHours: { type: 'NUMBER' },
      targetPercent: { type: 'NUMBER' }, finalExamWeight: { type: 'NUMBER' },
      components: { type: 'ARRAY', items: object({ name: string, weight: { type: 'NUMBER' } }) }, clarification: string }),
    prepare_revision_plan: object({ examPlannerIds: { type: 'ARRAY', items: string },
      sessionsPerExam: { type: 'INTEGER' }, durationMinutes: { type: 'INTEGER' }, clarification: string,
      window: paStudyWindowParameters }),
    find_study_time: object({ plannerItemId: string, durationMinutes: { type: 'INTEGER' },
      clarification: string, window: paStudyWindowParameters }),
    prepare_schedule_plan: paScheduleIntentParameters,
  };
  const revisionCorrectionParameter = object({ clarification: string, items: { type: 'ARRAY', items: object({
    itemId: string, title: string, dueDate: string, dueTime: string, durationMinutes: { type: 'INTEGER' },
    selected: { type: 'BOOLEAN' }, copyToCalendar: { type: 'BOOLEAN' }, calendarId: string,
  }) } });
  const body = {
    systemInstruction: { parts: [{ text: `Choose Tendo tools for the user's meaning, not exact trigger words or spelling.
${PA_SCHEDULE_INSTRUCTIONS}
Use prepare_schedule_plan for multi-day planning or creation of recurring events, not prepare_calendar_change.
Tendo checks the entire range through its planning service, so you need not expand a large schedule into
individual tool calls or inspect every date through the bounded router loop. Still inspect calendar_list
if needed to resolve a writable calendar. "Choose times around my commitments every day" can be ambiguous:
ask recurring or flexible unless the user has already chosen. Return the complete draft, or omit it
so the schedule interpreter can clarify. Corrections use revisesActionId for schedulePlan.
The user may request multiple changes in one message. Call each required preparation tool once, including both
Planner and Google Calendar if requested. A tool prepares a review only; nothing is saved until the user presses Apply.
PA follow-ups are an exception: a clear time or exam-detail follow-up saves directly, and cancelling a
matching pending PA follow-up takes effect directly. Use cancel_follow_up for cancellation, not
prepare_follow_up. Planner-item reminder rules still use prepare_planner_change and require Apply.
For a new multi-session revision plan with optional Calendar copies, use prepare_revision_plan alone. For moving
an existing Revision Session and its existing Calendar event, use both prepare_planner_change and prepare_calendar_change.
Do not call a preparation tool for a read-only question. Use respond_without_action for ordinary questions.
"Did you do it?", "Was the Calendar event deleted?", and similar questions about prior action
status are read-only. Use verified chatActions to understand what Tendo prepared, applied,
or discarded. A discarded proposal made no change; a later request to try again needs a
fresh proposal, not reuse of the discarded one.
The absence of a Calendar action does not prove that Google still has the event, but it means
Tendo has no recorded Calendar action for that request. A status question is not authorization
to prepare or execute another deletion. Ask for current Calendar reads if present state is needed.
If the user requests a capability that is not connected or ready, still call its preparation tool so Tendo can
explain the missing setup. Do not silently omit one requested part of a multi-part change.
Do not claim that a supported field is unavailable just because the user used an abbreviation.
If a request lacks a detail, still call its preparation tool so Tendo can ask the right clarification.
For a request to find available study times for ONE Planner item, use find_study_time after inspecting
that exact item. Supply its ID, duration and requested window. Encode applicable saved time preferences
in window; an explicit current exception takes priority. This only suggests alternatives, it saves nothing.
When the user chooses one of the suggested options and explicitly asks to put it in Google Calendar,
use prepare_calendar_change with its exact date/time and a selected writable calendar. Never save all
overlapping alternatives, invent availability, or promise a preview that was not prepared. If the chosen
option or destination is unclear, ask. Inspect its Planner source again and supply sourcePlannerItemId
when creating a Calendar copy of a study option. Use prepare_schedule_plan for multi-day plans or recurring creation.
Use recentChat to understand a short answer to the last clarification. If Tendo just asked what a
five-minute follow-up should say and the user replies "check my notes", call prepare_follow_up.
The pendingReviews list contains previews that have not been applied. If the user corrects one, call its
preparation tool and set revisesActionId to that exact pending review ID. A fresh unrelated request must
leave revisesActionId empty. If a short correction could refer to more than one pending review, call
respond_without_action with a clear clarification question in clarification. Never guess a target ID.
Use prepare_planner_change to revise Planner reviews, prepare_calendar_change for Calendar reviews,
prepare_marks_change for existing Marks-plan edits, and the matching preparation tool for a pending
Revision Session plan, Marks-plan creation/deletion, notification setting, Marks baseline, result label,
semester review, or file-attachment request.
A correction does not apply any review.
If one reply contains both a pending Planner review and a pending Calendar review, a time correction normally
needs both replacement tools and both revisesActionId values. If the user explicitly says to correct only one
part, set partialCombinedRevision true. Tendo will discard the untouched old part after the new review is valid.
If the user's desired scope is unclear, ask whether the correction should affect both Planner and Calendar.
For a requested change, use inspect_tendo_records before selecting a preparation tool when you need an exact
Planner item, Marks plan, exam, Calendar event, or archived fact. Request one read at a time. Tendo returns
validated, selected-Profile readResults and you can inspect more, then choose action tools. Read-only questions
still use respond_without_action; the answer stage has its own read tools. Do not invent a record or use data
from a failed read. Lists are paged; ask for the next page when hasMore and needed. If the requested range
cannot be inspected, use respond_without_action with a clear clarification asking the user to narrow it.
When readResults contain exact Planner target IDs and the requested change is unambiguous,
prepare_planner_change may include a complete actions array directly. Use only the supplied IDs.
Each field value is a final string value. An existing Revision Session's dueTime is its START
time in Malaysia. If unsure, omit actions and Tendo will ask its Planner interpreter separately.
Never claim the action was saved; Tendo still validates and shows an Apply preview.
prepare_marks_change may likewise include actions using inspected courseId/componentId values.
projectedFinalPercent is the Expected final mark, while finalExamWeight is the exam weighting.
For a course-level edit use empty componentId. For component edits first inspect marks_detail.
prepare_calendar_change may include calendarDraft after inspecting calendar_list. Use only a selected
writable calendarId and inspected eventId for a move. startsAt/endsAt are RFC3339 with a Malaysia offset.
Calendar deletion supports single, occurrence, following and series scopes. For recurring events,
ask the user which scope if unclear. Never silently turn an occurrence deletion into a whole-series deletion.
If the user chose guest notifications, use sendUpdates all or none; otherwise omit it so Tendo can
ask after inspecting real attendee information. A short reply such as "this and following, notify guests"
continues the recent deletion request. For removal from both Planner and Google, call both preparation
tools and use the exact inspected Planner target and Calendar event. Google deletion must be confirmed
before Planner removal. Do not prepare standalone Planner removal while the Calendar deletion still needs
clarification. Recurring creation uses prepare_schedule_plan; recurring movement remains unsupported.
Omit the draft if ambiguous.
Other preparation calls may include draft after reading their relevant records: grade_settings for CGPA
baseline, notification_settings for Profile alerts, result_terms for custom labels, followup_list for a
pending reminder cancellation, semester_current for closure, and planner_detail for an attachment target.
For CGPA settings, empty strings mean unchanged. For notifications, jsonValue encodes the final JSON value
and only requested fields change. A PA time reminder needs a concrete subject and RFC3339 dueAt in +08:00;
if either is unclear ask a question. Condition watches require an exact inspected exam course code.
PA reminder creation/cancellation is immediate once unambiguous, as already described. Every other draft
requires review and any existing typed confirmation. Files still require a user's picker selection.
For a new revision plan, inspect the Final Exam Planner records and use draft.examPlannerIds from those
exact IDs. Default only session count/duration to two sessions of 60 minutes when not specified. Tendo
calculates free slots. To correct a pending revision review, use revisesActionId and revisionCorrection;
return every pendingReviews.sessions item exactly once, preserving unchanged fields. Do not add sessions.
For Marks-plan create, draft needs the user-supplied code, name, credits, target, final weight, and component
weights as percentages of coursework. Never invent missing values; ask a clarification. Delete uses an
inspected exact targetId and requires the existing typed confirmation.
Never call respond_without_action together with a preparation tool. At most four tools per turn.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ prompt, page,
      malaysiaNow: paMalaysiaNow(), capabilities,
      recentChat: recentChat.slice(-6).map((message) => ({ role: message.role, text: message.text.slice(0, 600),
        sources: message.sources?.slice(0, 4).map(({ kind, id, label, calendarId }) => ({ kind, id, label, calendarId })) })),
      chatActions: recall.chatActions, relevantPastRequests: recall.relevantPastRequests,
      pendingReviews: pendingReviews.slice(-12), readResults: readResults.slice(-6), availableData }) }] }],
    tools: [{ functionDeclarations: [...available.map((name) => ({ name, description: descriptions[name],
      parameters: { type: 'OBJECT', properties: { reason: { type: 'STRING', description: 'Brief reason for selecting this tool.' },
        revisesActionId: { type: 'STRING', description: 'Exact ID from pendingReviews only when replacing that pending review.' },
        partialCombinedRevision: { type: 'BOOLEAN', description: 'True only when the user explicitly chose to revise one part of a combined Planner and Calendar review; the other old part will be discarded.' },
        clarification: { type: 'STRING', description: 'Ask a short question if the target or value is ambiguous.' },
        ...(name === 'prepare_planner_change' ? { actions: plannerActionsParameter } : {}),
        ...(name === 'prepare_marks_change' ? { actions: marksActionsParameter } : {}),
        ...(name === 'prepare_calendar_change' ? { calendarDraft: calendarDraftParameter } : {}),
        ...(name === 'prepare_revision_plan' ? { revisionCorrection: revisionCorrectionParameter } : {}),
        ...(draftParameters[name] ? { draft: draftParameters[name] } : {}) } } })),
      { name: 'inspect_tendo_records', description: 'Read one bounded, selected-Profile Tendo or Google Calendar list or detail before deciding which change to prepare.',
        parameters: { type: 'OBJECT', properties: {
          kind: { type: 'STRING', enum: [...PA_READ_TOOL_KINDS] }, id: { type: 'STRING' },
          page: { type: 'INTEGER' }, from: { type: 'STRING' }, to: { type: 'STRING' },
          query: { type: 'STRING' }, scope: { type: 'STRING', enum: ['academic', 'all'] },
        }, required: ['kind', 'id'] } }] }],
    toolConfig: { functionCallingConfig: { mode: 'ANY' } },
    generationConfig: { maxOutputTokens: 2_048 },
  };
  let response: Response;
  try {
    response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body), signal: AbortSignal.timeout(45_000),
    });
  } catch { throw new PaModelError('network'); }
  if (response.status === 401 || response.status === 403) throw new PaModelError('rejected_key');
  if (response.status === 429) {
    const detail = await response.text();
    throw new PaModelError(/PerDay|RPD|requests per day|per day/i.test(detail) ? 'daily_limit' : 'minute_limit');
  }
  if (!response.ok) throw new PaModelError('unavailable');
  let parsed: unknown;
  try { parsed = await response.json(); } catch { throw new PaModelError('invalid_response'); }
  const parts = (parsed as { candidates?: Array<{ content?: { parts?: Array<{ functionCall?: { name?: unknown; args?: unknown } }> } }> })
    .candidates?.[0]?.content?.parts ?? [];
  const functionCalls = parts.flatMap((part) => part.functionCall ? [part.functionCall] : []);
  const calls = functionCalls.map((call) => call.name);
  if (calls.includes('inspect_tendo_records')) {
    if (calls.length !== 1) throw new PaModelError('invalid_response');
    const read = readRequestSchema.safeParse(functionCalls[0].args);
    if (!read.success) throw new PaModelError('invalid_response');
    return { calls: [], readTool: read.data };
  }
  if (!calls.length || calls.length > 4 || calls.some((call) => !nameSchema.safeParse(call).success || !available.includes(call as PaToolName))
    || new Set(calls).size !== calls.length || calls.includes('respond_without_action') && calls.length > 1) {
    throw new PaModelError('invalid_response');
  }
  const revisions: Partial<Record<PaToolName, string>> = {};
  for (const call of functionCalls) {
    const args = call.args && typeof call.args === 'object' ? call.args as Record<string, unknown> : {};
    if (typeof args.revisesActionId !== 'string' || !args.revisesActionId) continue;
    const expectedKind = call.name === 'prepare_planner_change' ? 'plannerBatch'
      : call.name === 'prepare_calendar_change' ? 'calendarProposal'
        : call.name === 'prepare_revision_plan' ? 'revisionBatch'
        : call.name === 'prepare_marks_change' ? 'marksBatch'
          : call.name === 'prepare_marks_plan' ? 'marksPlanProposal'
            : call.name === 'prepare_notification_settings' ? 'notificationBatch'
              : call.name === 'prepare_grade_settings' ? 'gradeSettingsProposal'
                : call.name === 'prepare_result_label' ? 'resultLabelProposal'
                  : call.name === 'prepare_semester_closure' ? 'semesterProposal'
                    : call.name === 'prepare_schedule_plan' ? 'schedulePlan' : null;
    const resolvedKind = expectedKind ?? (call.name === 'prepare_attachment_request' ? 'attachmentRequest' : null);
    if (!resolvedKind || !pendingReviews.some((item) => item.id === args.revisesActionId && item.kind === resolvedKind)) {
      throw new PaModelError('invalid_response');
    }
    revisions[call.name as PaToolName] = args.revisesActionId;
  }
  const plannerCall = functionCalls.find((call) => call.name === 'prepare_planner_change');
  const plannerArgs = plannerCall?.args && typeof plannerCall.args === 'object'
    ? plannerCall.args as Record<string, unknown> : null;
  const plannerDraft = plannerArgs && (Array.isArray(plannerArgs.actions)
    || typeof plannerArgs.clarification === 'string' && plannerArgs.clarification.trim())
    ? paPlannerIntentSchema.safeParse({ clarification: plannerArgs.clarification ?? '',
      actions: plannerArgs.actions ?? [] }) : null;
  const marksCall = functionCalls.find((call) => call.name === 'prepare_marks_change');
  const marksArgs = marksCall?.args && typeof marksCall.args === 'object'
    ? marksCall.args as Record<string, unknown> : null;
  const marksDraft = marksArgs && (Array.isArray(marksArgs.actions)
    || typeof marksArgs.clarification === 'string' && marksArgs.clarification.trim())
    ? paMarksIntentSchema.safeParse({ clarification: marksArgs.clarification ?? '',
      actions: marksArgs.actions ?? [] }) : null;
  const calendarCall = functionCalls.find((call) => call.name === 'prepare_calendar_change');
  const calendarArgs = calendarCall?.args && typeof calendarCall.args === 'object'
    ? calendarCall.args as Record<string, unknown> : null;
  const calendarDraft = calendarArgs?.calendarDraft && typeof calendarArgs.calendarDraft === 'object'
    ? paCalendarIntentSchema.safeParse({ ...calendarArgs.calendarDraft, needsEscalation: false }) : null;
  const draftFor = <T>(name: PaToolName, schema: z.ZodType<T>): T | undefined => {
    const args = functionCalls.find((call) => call.name === name)?.args;
    const parsed = schema.safeParse(args && typeof args === 'object' ? (args as Record<string, unknown>).draft : undefined);
    return parsed.success ? parsed.data : undefined;
  };
  const clarificationArgs = functionCalls.find((call) => call.name === 'respond_without_action')?.args;
  const clarification = clarificationArgs && typeof clarificationArgs === 'object'
    ? (clarificationArgs as Record<string, unknown>).clarification : undefined;
  return { calls: calls as PaToolName[], revisions,
    drafts: { ...(plannerDraft?.success ? { planner: plannerDraft.data } : {}),
      ...(marksDraft?.success ? { marks: marksDraft.data } : {}),
      ...(calendarDraft?.success ? { calendar: { ...calendarDraft.data, modelId } } : {}),
      notification: draftFor('prepare_notification_settings', paNotificationIntentSchema),
      followUp: draftFor('prepare_follow_up', paFollowUpIntentSchema),
      cancelFollowUp: draftFor('cancel_follow_up', paFollowUpCancelIntentSchema),
      gradeSettings: draftFor('prepare_grade_settings', paGradeSettingsIntentSchema),
      resultLabel: draftFor('prepare_result_label', paResultLabelIntentSchema),
      semester: draftFor('prepare_semester_closure', paSemesterIntentSchema),
      attachment: draftFor('prepare_attachment_request', paAttachmentIntentSchema),
      marksPlan: draftFor('prepare_marks_plan', paMarksPlanIntentSchema),
      revision: draftFor('prepare_revision_plan', paRevisionIntentSchema),
      study: draftFor('find_study_time', paStudyIntentSchema),
      schedule: draftFor('prepare_schedule_plan', paScheduleIntentSchema),
      revisionCorrection: (() => {
        const args = functionCalls.find((call) => call.name === 'prepare_revision_plan')?.args;
        const parsed = paRevisionCorrectionIntentSchema.safeParse(args && typeof args === 'object'
          ? (args as Record<string, unknown>).revisionCorrection : undefined);
        return parsed.success ? parsed.data : undefined;
      })() },
    partialCombinedRevision: functionCalls.some((call) => call.args && typeof call.args === 'object'
      && (call.args as Record<string, unknown>).partialCombinedRevision === true),
    clarification: typeof clarification === 'string'
      ? clarification.trim().slice(0, 400) : undefined };
}
