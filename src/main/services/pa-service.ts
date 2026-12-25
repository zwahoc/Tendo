import { createHash, randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { AppResult, GradeCoursePlan, NotificationPreferences, PlannerItem } from '../../shared/contracts';
import type { PaActionRef, PaAttachmentRequest, PaBrief, PaCalendarTimeQuestion, PaChatState, PaFollowUp, PaFollowUpProposal, PaGoogleEvent, PaGradeSettingsProposal, PaMarksBatch, PaMarksPlanProposal, PaMessage, PaNotificationBatch, PaPlannerBatch, PaPreferences, PaResultLabelProposal, PaRevisionBatch, PaSemesterProposal, PaSendResult, PaSourceCheck, PaSourceRef, PaStatus, PaStudyPlan, PaTurnProgress } from '../../shared/pa';
import type { DatabaseService } from '../persistence/database';
import { PaCredentials } from './pa-credentials';
import { probeGeminiKey } from './pa-gemini-probe';
import { buildPaContext, buildPaRequestedWindow, runPaReadTool, type PaPage, type PaReadToolResult } from './pa-context';
import { generatePaAnswer, PaModelError } from './pa-model-client';
import { initialPaModel, escalationPaModel, MAX_GEMMA_INPUT_TOKENS, PA_MODEL_IDS, quotaFallbackPaModel, type PaModelId } from './pa-model-routing';
import type { PaGoogleCalendarService } from './pa-google-calendar';
import { suggestPaStudySlots, parseBusyTime, type PaBusyInterval } from './pa-planning';
import type { PaCalendarActions } from './pa-calendar-actions';
import { generatePaCalendarIntent, paCalendarIntentSchema } from './pa-action-intent';
import { judgePaCalendarContext, selectPaCalendarContext } from './pa-calendar-judgment';
import { generatePaRevisionIntent, paRevisionIntentSchema, type PaRevisionIntent } from './pa-revision-intent';
import { generatePaRevisionCorrectionIntent, paRevisionCorrectionIntentSchema, type PaRevisionCorrectionIntent } from './pa-revision-correction-intent';
import { generatePaPlannerIntent, paPlannerIntentSchema } from './pa-planner-intent';
import { buildPaPlannerBatch } from './pa-planner-batch';
import { generatePaMarksIntent, paMarksIntentSchema } from './pa-marks-intent';
import { buildPaMarksBatch } from './pa-marks-batch';
import { generatePaMarksPlanIntent, paMarksPlanIntentSchema } from './pa-marks-plan-intent';
import { buildPaMarksPlanProposal } from './pa-marks-plan-proposal';
import { generatePaAttachmentIntent, paAttachmentIntentSchema } from './pa-attachment-intent';
import { extractPaIncomingFile, interpretPaIncomingText } from './pa-incoming-model';
import { generatePaFollowUpIntent, paFollowUpIntentSchema } from './pa-followup-intent';
import { generatePaFollowUpCancelIntent, paFollowUpCancelIntentSchema } from './pa-followup-cancel-intent';
import { generatePaGradeSettingsIntent, paGradeSettingsIntentSchema } from './pa-grade-settings-intent';
import { buildPaGradeSettingsProposal } from './pa-grade-settings-proposal';
import { generatePaResultLabelIntent, paResultLabelIntentSchema } from './pa-result-label-intent';
import { routePaToolCalls, type PaPendingReview, type PaToolName, type PaToolRouting } from './pa-tool-router';
import { buildPaChatRecall, getPaVerifiedChatAction } from './pa-chat-recall';
import { capturePaSourceSnapshots } from './pa-source-snapshots';
import { paCatchupReadCovered, paReadCoverageComplete, paRequestedWindowCovered } from './pa-read-coverage';
import { checkPaSource } from './pa-source-check';
import { generatePaNotificationIntent, paNotificationIntentSchema } from './pa-notification-intent';
import { buildPaNotificationBatch } from './pa-notification-batch';
import { generatePaSemesterIntent, paSemesterIntentSchema } from './pa-semester-intent';
import { snapshotPaSemester } from './pa-semester-snapshot';
import type { TendoService } from './tendo-service';
import { notificationPreferencesSchema, plannerItemSchema } from '../../shared/validation';
import { generatePaChatTitle, paChatTitleSchema, paTitleExchanges } from './pa-chat-title';
import { paMemoryContext, withPaPreferenceContext } from './pa-preferences-context';
import { generatePaStudyIntent, paStudyIntentSchema, paStudyWindowSchema, type PaStudyWindow } from './pa-study-intent';
import { generatePaScheduleIntent, paScheduleIntentSchema } from './pa-schedule-intent';
import { PaSchedulePlans } from './pa-schedule-plans';
import type { PaSchedulePlan } from '../../shared/pa';

const malaysiaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
  year: 'numeric', month: '2-digit', day: '2-digit' });

function plannerMatchesProposal(current: PlannerItem, proposed: PlannerItem): boolean {
  const referenceIds = new Set(proposed.attachmentReferences?.map((reference) => reference.id) ?? []);
  const referencesMatch = (proposed.attachmentReferences ?? []).every((reference) =>
    current.attachmentReferences?.some((candidate) => candidate.id === reference.id))
    && (current.attachmentReferences ?? []).every((reference) => referenceIds.has(reference.id)
      || proposed.attachmentPaths.includes(reference.path));
  return current.updatedAt === proposed.updatedAt && current.type === proposed.type
    && current.title === proposed.title && current.courseCode === proposed.courseCode
    && current.dueDate === proposed.dueDate && current.dueTime === proposed.dueTime
    && (current.studyDurationMinutes ?? null) === (proposed.studyDurationMinutes ?? null)
    && current.priority === proposed.priority && current.status === proposed.status
    && current.notes === proposed.notes && current.link === proposed.link
    && current.submissionUrl === proposed.submissionUrl && (current.pinnedAt ?? null) === (proposed.pinnedAt ?? null)
    && (current.notificationText ?? null) === (proposed.notificationText ?? null)
    && (current.remindersEnabled ?? true) === (proposed.remindersEnabled ?? true)
    && JSON.stringify(current.reminders ?? []) === JSON.stringify(proposed.reminders ?? [])
    && JSON.stringify([...current.attachmentPaths].sort()) === JSON.stringify([...proposed.attachmentPaths].sort())
    && referencesMatch;
}

interface PaToolPreparation {
  summary: string;
  ref?: PaActionRef;
  followUpsChanged?: boolean;
  calendarQuestion?: PaSendResult['calendarQuestion'];
  revisionTimeQuestion?: PaSendResult['revisionTimeQuestion'];
  sources?: PaSourceRef[];
  calendarDeletionRequested?: boolean;
}

export class PaService {
  private scheduleQueue?: PaSchedulePlans;
  private readonly applyingRevisionBatches = new Set<string>();
  private readonly applyingPlannerBatches = new Set<string>();
  private readonly applyingMarksBatches = new Set<string>();
  private readonly applyingMarksPlanProposals = new Set<string>();
  private readonly preparingAttachmentRequests = new Set<string>();
  private readonly applyingNotificationBatches = new Set<string>();
  private readonly applyingGradeSettingsProposals = new Set<string>();
  private readonly applyingResultLabels = new Set<string>();
  private readonly applyingSemesterProposals = new Set<string>();
  private readonly inFlightMessages = new Set<string>();
  private readonly activeMessageControllers = new Map<string, AbortController>();
  private readonly reportingActionMessages = new Set<string>();
  private chatNamingEpoch = 0;
  constructor(
    private readonly database: DatabaseService,
    private readonly credentials: PaCredentials,
    private readonly generate: typeof generatePaAnswer = generatePaAnswer,
    private readonly onLocalDataChanged: (accountId: string) => void = () => {},
    private readonly calendar?: Pick<PaGoogleCalendarService, 'ensureFreshEvents'> & Partial<Pick<PaGoogleCalendarService,
      'status' | 'listLiveOverlaps' | 'canWrite' | 'createEvent' | 'getLiveEvent'>>,
    private readonly actions?: Pick<PaCalendarActions, 'propose' | 'apply'>,
    private readonly parseAction: typeof generatePaCalendarIntent = generatePaCalendarIntent,
    private readonly judgeCalendar: typeof judgePaCalendarContext = judgePaCalendarContext,
    private readonly plannerService?: Pick<TendoService, 'savePlannerItem' | 'removePlannerItem'>
      & Partial<Pick<TendoService, 'saveGradeCourse' | 'removeGradeCourse' | 'saveGradeSettings' | 'saveResultTermLabel' | 'saveNotificationPreferences' | 'closeSemester'>>,
    private readonly interpretRevision: typeof generatePaRevisionIntent = generatePaRevisionIntent,
    private readonly interpretPlanner: typeof generatePaPlannerIntent = generatePaPlannerIntent,
    private readonly interpretMarks: typeof generatePaMarksIntent = generatePaMarksIntent,
    private readonly interpretNotification: typeof generatePaNotificationIntent = generatePaNotificationIntent,
    private readonly interpretSemester: typeof generatePaSemesterIntent = generatePaSemesterIntent,
    private readonly interpretMarksPlan: typeof generatePaMarksPlanIntent = generatePaMarksPlanIntent,
    private readonly interpretAttachment: typeof generatePaAttachmentIntent = generatePaAttachmentIntent,
    private readonly extractIncoming: typeof extractPaIncomingFile = extractPaIncomingFile,
    private readonly interpretIncoming: typeof interpretPaIncomingText = interpretPaIncomingText,
    private readonly interpretFollowUp: typeof generatePaFollowUpIntent = generatePaFollowUpIntent,
    private readonly interpretGradeSettings: typeof generatePaGradeSettingsIntent = generatePaGradeSettingsIntent,
    private readonly interpretResultLabel: typeof generatePaResultLabelIntent = generatePaResultLabelIntent,
    private readonly routeTools: typeof routePaToolCalls = routePaToolCalls,
    private readonly interpretFollowUpCancel: typeof generatePaFollowUpCancelIntent = generatePaFollowUpCancelIntent,
    private readonly interpretRevisionCorrection: typeof generatePaRevisionCorrectionIntent = generatePaRevisionCorrectionIntent,
    private readonly nameChat: typeof generatePaChatTitle = generatePaChatTitle,
    private onChatsChanged: (accountId: string) => void = () => {},
  ) {}

  onChatChange(listener: (accountId: string) => void): void { this.onChatsChanged = listener; }
  selectedProfileChanged(): void { this.chatNamingEpoch += 1; }

  private schedules(): PaSchedulePlans {
    this.scheduleQueue ??= new PaSchedulePlans(this.database, {
      selected: (accountId) => this.requireSelectedProfile(accountId),
      canWrite: (accountId, calendarId) => Boolean(this.database.getPaGoogleConnection(accountId))
        && (this.calendar?.canWrite?.(accountId, calendarId) ?? false),
      changed: (accountId) => {
        this.onLocalDataChanged(accountId);
        this.reportScheduleOutcomes(accountId);
      },
      savePlanner: async (item) => this.plannerService ? this.plannerService.savePlannerItem(item)
        : { ok: false, code: 'VALIDATION', message: 'Planner is unavailable.' },
      occupied: (accountId, from, to, eventIds, prompt, plannerIds) => this.scheduleOccupied(accountId, from, to, eventIds, prompt, plannerIds),
      createCalendar: async (accountId, calendarId, job) => {
        if (!this.calendar?.createEvent || !this.calendar.getLiveEvent) return { ok: false, code: 'VALIDATION', message: 'Google Calendar is unavailable.' };
        const existing = await this.calendar.getLiveEvent(accountId, calendarId, job.id);
        if (existing) {
          if (existing.status !== 'cancelled' && existing.summary === job.title
            && Date.parse(existing.start?.dateTime ?? '') === Date.parse(job.startsAt)
            && Date.parse(existing.end?.dateTime ?? '') === Date.parse(job.endsAt)
            && JSON.stringify(existing.recurrence ?? []) === JSON.stringify(job.recurrence)) return { ok: true, data: null };
          return { ok: false, code: 'VALIDATION', message: 'The queued Calendar target already exists with different or cancelled details. Review before retrying.' };
        }
        const plan = this.database.listPaSchedulePlans(accountId).find((item) => item.jobs.some((candidate) => candidate.id === job.id));
        if (!plan) return { ok: false, code: 'VALIDATION', message: 'The approved plan is unavailable.' };
        const sessions = plan.sessions.filter((session) => session.selected && job.sessionIds.includes(session.id));
        for (let offset = 0; offset < sessions.length; offset += 7) {
          const chunk = sessions.slice(offset, offset + 7);
          const busy = await this.scheduleOccupied(accountId, chunk[0].startsAt, chunk.at(-1)!.endsAt,
            plan.jobs.filter((candidate) => candidate.state === 'applied').map((candidate) => candidate.id), plan.prompt,
            plan.sessions.map((session) => session.plannerItem.id));
          if (chunk.some((session) => Date.parse(session.startsAt) < Date.now() + 60_000 || busy.some((interval) =>
            Date.parse(session.startsAt) < parseBusyTime(interval.endsAt) + 15 * 60_000
            && Date.parse(session.endsAt) > parseBusyTime(interval.startsAt) - 15 * 60_000))) {
            return { ok: false, code: 'VALIDATION', message: 'Calendar commitments changed or an approved session is now past. Correct the remaining plan before creating events.' };
          }
        }
        return this.calendar.createEvent(accountId, calendarId, job.id, job.title, job.startsAt, job.endsAt, job.recurrence);
      },
    });
    return this.scheduleQueue;
  }

  private async scheduleOccupied(accountId: string, from: string, to: string, ownEventIds: string[], prompt: string,
    ownPlannerIds: string[] = []): Promise<PaBusyInterval[]> {
    if (!this.requireSelectedProfile(accountId)) throw new Error('The selected Profile changed.');
    const busy = this.revisionOccupiedIntervals(accountId, new Set(ownPlannerIds)).filter((item) =>
      Date.parse(item.startsAt) < Date.parse(to) && Date.parse(item.endsAt) > Date.parse(from));
    const connected = this.database.getPaGoogleConnection(accountId)
      && this.database.listPaGoogleCalendars(accountId).some((calendar) => calendar.selected);
    if (!connected) return busy;
    if (!this.calendar?.listLiveOverlaps) throw new Error('Google Calendar could not be checked for this planning window.');
    const fetched: PaGoogleEvent[] = [];
    for (let start = Date.parse(from); start < Date.parse(to); start += 7 * 86_400_000) {
      if (!this.requireSelectedProfile(accountId)) throw new Error('The selected Profile changed.');
      fetched.push(...await this.calendar.listLiveOverlaps(accountId, new Date(start).toISOString(),
        new Date(Math.min(Date.parse(to), start + 7 * 86_400_000)).toISOString()));
    }
    const events = [...new Map(fetched.map((event) => [`${event.calendarId}\0${event.id}`, event])).values()].filter((event) =>
      !ownEventIds.includes(event.id) && !ownEventIds.includes(event.recurringEventId ?? ''));
    const key = this.credentials.getApiKey();
    for (let offset = 0; offset < events.length; offset += 24) {
      const chunk = events.slice(offset, offset + 24);
      const undecided = chunk.filter((event) => event.transparency !== 'transparent'
        && !this.database.getPaCalendarTimeDecision(accountId, event));
      if (undecided.length && !key) throw new Error('Add a Gemini key to interpret Calendar commitments.');
      const judgement = undecided.length ? await this.judgeCalendar(key!, 'planning', prompt,
        { ...buildPaContext(this.database, accountId, this.database.listPaSchedulePlans(accountId)
          .find((plan) => plan.sessions.some((session) => ownPlannerIds.includes(session.plannerItem.id)))?.chatId
          ?? this.database.getSelectedPaChatId(accountId), 'planner', prompt), changes: [],
          calendarEvents: undecided.map((event) => ({ ...event, transparency: event.transparency ?? null })) }) : null;
      for (const event of chunk) {
        const decision = this.database.getPaCalendarTimeDecision(accountId, event)
          ?? (event.transparency === 'transparent' ? 'reminder'
            : judgement?.events.find((choice) => choice.ref === `e${undecided.findIndex((candidate) => candidate.id === event.id && candidate.calendarId === event.calendarId)}`)?.time ?? 'uncertain');
        if (decision === 'uncertain') busy.push({ startsAt: event.startsAt, endsAt: event.endsAt, source: 'calendar', uncertainTitle: event.summary });
        if (decision === 'busy') busy.push({ startsAt: event.startsAt, endsAt: event.endsAt, source: 'calendar' });
      }
    }
    return busy;
  }

  listSchedulePlans(accountId: string, chatId: string): AppResult<PaSchedulePlan[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    this.schedules().recover(accountId);
    this.reportScheduleOutcomes(accountId, chatId);
    return { ok: true, data: this.database.listPaSchedulePlans(accountId, chatId) };
  }
  private reportScheduleOutcomes(accountId: string, chatId?: string): void {
    for (const plan of this.database.listPaSchedulePlans(accountId, chatId)) {
      if (!plan.approvedAt || !['applied', 'paused', 'dismissed'].includes(plan.state)) continue;
      const anchor = this.database.listPaMessages(accountId, plan.chatId).find((message) =>
        message.actionRefs?.some((ref) => ref.kind === 'schedulePlan' && ref.id === plan.id));
      if (anchor) void this.reportAppliedAction(accountId, plan.chatId, anchor.id)
        .then(() => this.onChatsChanged(accountId)).catch(() => {});
    }
  }
  scheduleOperation(accountId: string, id: string, operation: 'apply' | 'pause' | 'dismiss', sessionId?: string, selected?: boolean): AppResult<PaSchedulePlan> {
    try {
      if (!this.requireSelectedProfile(accountId)) return this.profileError();
      if (sessionId && typeof selected !== 'boolean') throw new Error('Choose whether this session is included.');
      const engine = this.schedules();
      const plan = sessionId && typeof selected === 'boolean' ? engine.select(accountId, id, sessionId, selected)
        : operation === 'apply' ? engine.approve(accountId, id) : operation === 'pause' ? engine.pause(accountId, id) : engine.dismiss(accountId, id);
      if (!sessionId) this.reportScheduleOutcomes(accountId, plan.chatId);
      return { ok: true, data: plan };
    } catch (error) { return { ok: false, code: 'VALIDATION', message: error instanceof Error ? error.message : 'The plan is unavailable.' }; }
  }

  private startChatNaming(accountId: string, chatId: string): void {
    // Focused callers with injected answer interpreters do not make hidden live requests.
    if (this.nameChat === generatePaChatTitle && (this.generate !== generatePaAnswer
      || this.extractIncoming !== extractPaIncomingFile || this.interpretIncoming !== interpretPaIncomingText
      || this.parseAction !== generatePaCalendarIntent || this.judgeCalendar !== judgePaCalendarContext
      || this.routeTools !== routePaToolCalls || this.interpretPlanner !== generatePaPlannerIntent
      || this.interpretMarks !== generatePaMarksIntent || this.interpretRevision !== generatePaRevisionIntent
      || this.interpretFollowUp !== generatePaFollowUpIntent || this.interpretNotification !== generatePaNotificationIntent)) return;
    const key = this.credentials.getApiKey();
    const first = this.database.listPaMessages(accountId, chatId).find((message) => message.role === 'user');
    if (!key || !first) return;
    const revision = this.database.claimPaChatNaming(accountId, chatId);
    if (!revision) return;
    const epoch = this.chatNamingEpoch;
    void this.nameChat(key, [{ request: first.text.slice(0, 4_000), replies: [] }]).then((title) => {
      if (epoch !== this.chatNamingEpoch || !this.requireSelectedProfile(accountId)) return;
      const parsed = paChatTitleSchema.safeParse(title);
      if (parsed.success && this.database.renamePaChat(accountId, chatId, parsed.data, revision)) this.onChatsChanged(accountId);
    }).catch(() => { /* Naming failure cannot fail or repeat the user's real request. */ });
  }

  renameChat(accountId: string, chatId: string, title: string, expectedRevision: string): AppResult<PaChatState> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    const parsed = paChatTitleSchema.safeParse(title);
    if (!parsed.success || typeof expectedRevision !== 'string') return { ok: false, code: 'VALIDATION', message: 'Enter a chat name of 1–60 characters on one line.' };
    if (!this.database.renamePaChat(accountId, chatId, parsed.data, expectedRevision)) return { ok: false, code: 'VALIDATION', message: 'This chat changed or was removed. Reopen Rename and try again.' };
    this.onChatsChanged(accountId);
    return this.listChats(accountId);
  }

  async suggestChatTitle(accountId: string, chatId: string): Promise<AppResult<{ title: string }>> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    const chat = this.database.getPaChat(accountId, chatId);
    if (!chat) return { ok: false, code: 'VALIDATION', message: 'This chat is no longer available.' };
    const key = this.credentials.getApiKey();
    if (!key) return { ok: false, code: 'VALIDATION', message: 'Add your Gemini key to request a suggested name. You can still name this chat yourself.' };
    const epoch = this.chatNamingEpoch;
    try {
      const exchanges = paTitleExchanges(this.database.listPaMessages(accountId, chatId));
      if (!exchanges.length) return { ok: false, code: 'VALIDATION', message: 'Send a request before asking for a name.' };
      const title = paChatTitleSchema.parse(await this.nameChat(key, exchanges));
      if (epoch !== this.chatNamingEpoch || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
      return { ok: true, data: { title } };
    } catch { return { ok: false, code: 'CONNECTIVITY', message: 'Gemini could not suggest a name. Keep typing your own, or try again later.' }; }
  }

  renameAssistant(accountId: string, name: string): AppResult<PaPreferences> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 40 || /[\r\n\x00-\x1f]/.test(name)) {
      return { ok: false, code: 'VALIDATION', message: 'Enter an assistant name of 1–40 characters on one line.' };
    }
    const current = this.database.getPaPreferences(accountId);
    return this.savePreferences(accountId, { ...current, assistantName: name.trim() });
  }

  private pendingReviewsForChat(accountId: string, chatId: string): PaPendingReview[] {
    const messages = this.database.listPaMessages(accountId, chatId);
    let originalRequest = '';
    const reviews: PaPendingReview[] = [];
    for (const message of messages) {
      if (message.role === 'user') { originalRequest = message.text; continue; }
      for (const ref of message.actionRefs ?? []) {
        if (ref.kind === 'plannerBatch') {
          const batch = this.database.getPaPlannerBatch(accountId, ref.id);
          if (batch?.state !== 'pending') continue;
          const preview = batch.items.slice(0, 4).map((item) => {
            const after = item.after;
            return `${item.kind} ${after?.title ?? item.before?.title ?? 'Planner item'}${after
              ? ` on ${after.dueDate}${after.dueTime ? ` at ${after.dueTime}` : ''}` : ''}`;
          }).join('; ');
          reviews.push({ id: batch.id, kind: 'plannerBatch', originalRequest, preview });
        } else if (ref.kind === 'calendarProposal') {
          const proposal = this.database.getPaCalendarProposal(accountId, ref.id);
          if (proposal?.state !== 'pending' || proposal.deletion?.attemptedAt) continue;
          reviews.push({ id: proposal.id, kind: 'calendarProposal', originalRequest,
            preview: `${proposal.kind} ${proposal.title} on ${proposal.calendarId} from ${proposal.startsAt} to ${proposal.endsAt}`
              + (proposal.deletion ? `; scope ${proposal.deletion.scope}, boundary ${proposal.deletion.originalStartsAt}, guest updates ${proposal.deletion.sendUpdates}` : '') });
        } else if (ref.kind === 'schedulePlan') {
          const plan = this.database.getPaSchedulePlan(accountId, ref.id);
          if (plan?.state !== 'pending' || plan.approvedAt) continue;
          reviews.push({ id: plan.id, kind: 'schedulePlan', originalRequest,
            preview: JSON.stringify(plan.intent) });
        } else if (ref.kind === 'marksBatch') {
          const batch = this.database.getPaMarksBatch(accountId, ref.id);
          if (batch?.state !== 'pending') continue;
          reviews.push({ id: batch.id, kind: 'marksBatch', originalRequest,
            preview: batch.items.slice(0, 4).map((item) =>
              `${item.after.courseCode} ${item.after.courseName}: expected final ${item.after.projectedFinalPercent ?? 'not set'}%, target ${item.after.targetPercent}%`).join('; ') });
        } else if (ref.kind === 'marksPlanProposal') {
          const proposal = this.database.getPaMarksPlanProposal(accountId, ref.id);
          if (proposal?.state !== 'pending') continue;
          reviews.push({ id: proposal.id, kind: 'marksPlanProposal', originalRequest,
            preview: `${proposal.kind} Marks plan: ${JSON.stringify(proposal.after ?? proposal.before).slice(0, 2_500)}` });
        } else if (ref.kind === 'notificationBatch') {
          const batch = this.database.getPaNotificationBatch(accountId, ref.id);
          if (batch?.state !== 'pending') continue;
          reviews.push({ id: batch.id, kind: 'notificationBatch', originalRequest,
            preview: `Profile notification settings: ${JSON.stringify(batch.after).slice(0, 1_200)}` });
        } else if (ref.kind === 'gradeSettingsProposal') {
          const proposal = this.database.getPaGradeSettingsProposal(accountId, ref.id);
          if (proposal?.state !== 'pending') continue;
          reviews.push({ id: proposal.id, kind: 'gradeSettingsProposal', originalRequest,
            preview: `Marks baseline: ${JSON.stringify(proposal.after)}` });
        } else if (ref.kind === 'resultLabelProposal') {
          const proposal = this.database.getPaResultLabelProposal(accountId, ref.id);
          if (proposal?.state !== 'pending') continue;
          reviews.push({ id: proposal.id, kind: 'resultLabelProposal', originalRequest,
            preview: `Result term ${proposal.session}: ${proposal.before} to ${proposal.after}` });
        } else if (ref.kind === 'semesterProposal') {
          const proposal = this.database.getPaSemesterProposal(accountId, ref.id);
          if (proposal?.state !== 'pending') continue;
          reviews.push({ id: proposal.id, kind: 'semesterProposal', originalRequest,
            preview: `Close ${proposal.currentLabel} and open ${proposal.nextLabel}` });
        } else if (ref.kind === 'revisionBatch') {
          const batch = this.database.getPaRevisionBatch(accountId, ref.id);
          if (batch?.state !== 'pending') continue;
          reviews.push({ id: batch.id, kind: 'revisionBatch', originalRequest,
            preview: batch.items.map((item) => `${item.examTitle}: ${item.plannerItem.title} on ${item.plannerItem.dueDate} at ${item.plannerItem.dueTime}, ${item.plannerItem.studyDurationMinutes} minutes${item.copyToCalendar ? `, copy to ${item.calendarId}` : ''}`).join('; ').slice(0, 3_000),
            sessions: batch.items.map((item) => ({ itemId: item.id, examId: item.examPlannerItemId,
              title: item.plannerItem.title, dueDate: item.plannerItem.dueDate, dueTime: item.plannerItem.dueTime,
              durationMinutes: item.plannerItem.studyDurationMinutes, selected: item.selected,
              copyToCalendar: item.copyToCalendar, calendarId: item.calendarId ?? '' })) });
        } else if (ref.kind === 'attachmentRequest') {
          const request = this.database.getPaAttachmentRequest(accountId, ref.id);
          if (request?.state !== 'awaiting_file') continue;
          reviews.push({ id: request.id, kind: 'attachmentRequest', originalRequest,
            preview: `Attach a user-selected local file to ${request.plannerItemTitle} (${request.plannerItemId})` });
        }
      }
    }
    return reviews.slice(-12);
  }

  private completeReplacement(accountId: string, kind: PaPendingReview['kind'],
    oldId: string, newId: string, correction: string): boolean {
    if (kind === 'schedulePlan') {
      const old = this.database.getPaSchedulePlan(accountId, oldId), next = this.database.getPaSchedulePlan(accountId, newId);
      return Boolean(old && next && old.state === 'pending' && !old.approvedAt && next.state === 'pending');
    }
    if (kind === 'revisionBatch') {
      const oldBatch = this.database.getPaRevisionBatch(accountId, oldId);
      const newBatch = this.database.getPaRevisionBatch(accountId, newId);
      return Boolean(oldBatch && newBatch && oldBatch.items.length === newBatch.items.length
        && JSON.stringify(oldBatch.items.map((item) => item.examPlannerItemId).sort())
          === JSON.stringify(newBatch.items.map((item) => item.examPlannerItemId).sort()));
    }
    if (kind === 'plannerBatch') {
      const oldBatch = this.database.getPaPlannerBatch(accountId, oldId);
      const newBatch = this.database.getPaPlannerBatch(accountId, newId);
      if (!oldBatch || !newBatch || oldBatch.items.length !== newBatch.items.length) return false;
      const keys = (items: PaPlannerBatch['items']) => items.map((item) =>
        `${item.kind}:${item.before?.id ?? 'new'}`).sort();
      return JSON.stringify(keys(oldBatch.items)) === JSON.stringify(keys(newBatch.items))
        || /\b(?:meant|wrong|instead|rather|different\s+item)\b/i.test(correction);
    }
    if (kind === 'marksBatch') {
      const oldBatch = this.database.getPaMarksBatch(accountId, oldId);
      const newBatch = this.database.getPaMarksBatch(accountId, newId);
      if (!oldBatch || !newBatch || oldBatch.items.length !== newBatch.items.length) return false;
      const ids = (items: PaMarksBatch['items']) => items.map((item) => item.before.id).sort();
      return JSON.stringify(ids(oldBatch.items)) === JSON.stringify(ids(newBatch.items))
        || /\b(?:meant|wrong|instead|rather|different\s+(?:course|plan))\b/i.test(correction);
    }
    if (kind === 'marksPlanProposal') {
      const oldReview = this.database.getPaMarksPlanProposal(accountId, oldId);
      const newReview = this.database.getPaMarksPlanProposal(accountId, newId);
      const oldTarget = oldReview?.before?.id ?? oldReview?.after?.courseCode;
      const newTarget = newReview?.before?.id ?? newReview?.after?.courseCode;
      return Boolean(oldReview && newReview && oldReview.kind === newReview.kind
        && oldReview.semesterId === newReview.semesterId && oldTarget && newTarget
        && (oldTarget === newTarget || /\b(?:meant|wrong|instead|rather|different\s+(?:course|plan))\b/i.test(correction)));
    }
    if (kind === 'notificationBatch') return Boolean(this.database.getPaNotificationBatch(accountId, oldId)
      && this.database.getPaNotificationBatch(accountId, newId));
    if (kind === 'gradeSettingsProposal') {
      const oldReview = this.database.getPaGradeSettingsProposal(accountId, oldId);
      const newReview = this.database.getPaGradeSettingsProposal(accountId, newId);
      return Boolean(oldReview && newReview && oldReview.semesterId === newReview.semesterId);
    }
    if (kind === 'resultLabelProposal') {
      const oldReview = this.database.getPaResultLabelProposal(accountId, oldId);
      const newReview = this.database.getPaResultLabelProposal(accountId, newId);
      return Boolean(oldReview && newReview && oldReview.semesterId === newReview.semesterId
        && (oldReview.session === newReview.session || /\b(?:meant|wrong|instead|rather|different\s+(?:term|session))\b/i.test(correction)));
    }
    if (kind === 'semesterProposal') {
      const oldReview = this.database.getPaSemesterProposal(accountId, oldId);
      const newReview = this.database.getPaSemesterProposal(accountId, newId);
      return Boolean(oldReview && newReview && oldReview.currentSemesterId === newReview.currentSemesterId);
    }
    if (kind === 'attachmentRequest') {
      const oldReview = this.database.getPaAttachmentRequest(accountId, oldId);
      const newReview = this.database.getPaAttachmentRequest(accountId, newId);
      return Boolean(oldReview && newReview && (oldReview.plannerItemId === newReview.plannerItemId
        || /\b(?:meant|wrong|instead|rather|different\s+item)\b/i.test(correction)));
    }
    const oldProposal = this.database.getPaCalendarProposal(accountId, oldId);
    const newProposal = this.database.getPaCalendarProposal(accountId, newId);
    return Boolean(oldProposal && newProposal && !oldProposal.deletion?.attemptedAt && oldProposal.kind === newProposal.kind
      && (oldProposal.kind === 'create' || oldProposal.eventId === newProposal.eventId
        || /\b(?:meant|wrong|instead|rather|different\s+event)\b/i.test(correction)));
  }

  checkSource(accountId: string, source: PaSourceRef,
    calendar: Pick<PaGoogleCalendarService, 'getLiveEvent'>): Promise<AppResult<PaSourceCheck>> {
    return checkPaSource(this.database, accountId, source, calendar);
  }

  async reportAppliedAction(accountId: string, chatId: string, sourceMessageId: string): Promise<AppResult<{
    ready: boolean; messages: PaMessage[];
  }>> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    const messages = this.database.listPaMessages(accountId, chatId);
    const source = messages.find((message) => message.id === sourceMessageId && message.role === 'assistant');
    if (!source?.actionRefs?.length) return { ok: false, code: 'VALIDATION', message: 'This review does not belong to the selected chat.' };
    const refKey = `${accountId}:${sourceMessageId}`;
    if (this.reportingActionMessages.has(refKey)) return { ok: true, data: { ready: false, messages } };
    const deletionRef = source.actionRefs.find((ref) => ref.kind === 'calendarProposal');
    const deletion = deletionRef ? this.database.getPaCalendarProposal(accountId, deletionRef.id) : null;
    const verified = source.actionRefs.filter((ref) => ref.kind !== 'attachmentRequest')
      .map((ref) => {
        const outcome = getPaVerifiedChatAction(this.database, accountId, ref);
        return ref.kind === 'plannerBatch' && outcome?.state === 'pending'
          && deletion?.kind === 'delete' && deletion.state !== 'applied' && deletion.lastApplyError
          ? { ...outcome, state: 'blocked', summary: 'Planner removal was not executed because Google deletion is not confirmed.' } : outcome;
      });
    if (!verified.length || verified.some((item) => !item || !['applied', 'partial', 'failed', 'dismissed', 'blocked'].includes(item.state))
      || !verified.some((item) => item && ['applied', 'partial', 'failed'].includes(item.state))) {
      return { ok: true, data: { ready: false, messages } };
    }
    const outcomeFingerprint = createHash('sha256').update(JSON.stringify(verified)).digest('hex');
    if (this.database.getPaActionReport(accountId, chatId, sourceMessageId)?.outcomeFingerprint === outcomeFingerprint) {
      return { ok: true, data: { ready: true, messages } };
    }
    this.reportingActionMessages.add(refKey);
    try {
      const exact = verified.map((item) => `${item!.state === 'applied' ? 'Saved' : item!.state === 'partial'
        ? 'Partly saved' : item!.state === 'failed' ? 'Failed' : 'Not applied'}: ${item!.summary}`).join('\n');
      let reply = `Tendo checked the result of your Apply click:\n${exact}`;
      let modelId = 'Tendo verified';
      const key = this.credentials.getApiKey();
      if (key) {
        try {
          const context = buildPaContext(this.database, accountId, chatId, 'planner');
          const noExtraRecords = { ...context, planner: [], exams: [], courses: [], classes: [],
            attendance: [], marks: [], calendarEvents: [], calendars: [], changes: [],
            memories: [], followUps: [], recentChat: [], chatActions: [], relevantPastRequests: [],
            archivedSemesters: [], toolResult: undefined, toolResults: [],
            verifiedExecution: { fingerprint: outcomeFingerprint, outcomes: verified.map((item) => item!) } };
          const generated = await this.generate(key, PA_MODEL_IDS.ordinary,
            'Write the final reply for this Apply operation using only verifiedExecution. Explain what completed and what did not complete. Include the relevant changed date, time, mark, or setting when provided.',
            noExtraRecords);
          const answer = generated.answer.trim();
          if (!generated.readTool && generated.executionFingerprint === outcomeFingerprint
            && answer.length > 0 && answer.length <= 4_000) {
            reply = answer;
            modelId = generated.modelId;
          }
        } catch { /* The verified result is still available without Gemini. */ }
      }
      const report = this.database.addPaActionReport(accountId, chatId, sourceMessageId, outcomeFingerprint, reply, modelId);
      if (!report) return { ok: false, code: 'INTERNAL', message: 'Tendo could not save the Apply result to this chat.' };
      return { ok: true, data: { ready: true, messages: this.database.listPaMessages(accountId, chatId) } };
    } finally { this.reportingActionMessages.delete(refKey); }
  }

  listResultLabelProposals(accountId: string, chatId: string): AppResult<PaResultLabelProposal[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaResultLabelProposals(accountId, chatId) };
  }

  async applyResultLabelProposal(accountId: string, proposalId: string): Promise<AppResult<PaResultLabelProposal>> {
    const proposal = this.database.getPaResultLabelProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, proposal.chatId)
      || !this.plannerService?.saveResultTermLabel || !['pending', 'failed'].includes(proposal.state)
      || this.applyingResultLabels.has(proposalId)) {
      return { ok: false, code: 'VALIDATION', message: 'This result-label proposal is unavailable.' };
    }
    if (this.database.getCurrentSemester(accountId)?.id !== proposal.semesterId) {
      return { ok: false, code: 'VALIDATION', message: 'The active semester changed. Ask for a fresh label proposal.' };
    }
    this.applyingResultLabels.add(proposalId);
    try {
      const results = this.database.getOfficialResults(accountId);
      const term = [...(results?.current ?? []), ...(results?.history ?? [])]
        .find((candidate) => candidate.session === proposal.session);
      const current = term?.customLabel ?? '';
      if (!term || current !== proposal.before && current !== proposal.after) {
        proposal.state = 'failed'; proposal.error = 'This result term or its label changed since review. Ask for a fresh proposal.';
      } else if (current === proposal.after) {
        proposal.state = 'applied'; proposal.error = null;
      } else {
        const saved = await this.plannerService.saveResultTermLabel({ accountId,
          session: proposal.session, label: proposal.after })
          .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Could not save the result label.' }));
        proposal.state = saved.ok ? 'applied' : 'failed';
        proposal.error = saved.ok ? null : saved.message;
      }
      this.database.savePaResultLabelProposal(proposal);
      return { ok: true, data: proposal };
    } finally { this.applyingResultLabels.delete(proposalId); }
  }

  dismissResultLabelProposal(accountId: string, proposalId: string): AppResult<PaResultLabelProposal> {
    const proposal = this.database.getPaResultLabelProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || !['pending', 'failed'].includes(proposal.state)
      || this.applyingResultLabels.has(proposalId)) {
      return { ok: false, code: 'VALIDATION', message: 'This result-label proposal is unavailable.' };
    }
    proposal.state = 'dismissed'; this.database.savePaResultLabelProposal(proposal);
    return { ok: true, data: proposal };
  }

  listGradeSettingsProposals(accountId: string, chatId: string): AppResult<PaGradeSettingsProposal[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaGradeSettingsProposals(accountId, chatId) };
  }

  async applyGradeSettingsProposal(accountId: string, proposalId: string): Promise<AppResult<PaGradeSettingsProposal>> {
    const proposal = this.database.getPaGradeSettingsProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, proposal.chatId)
      || !this.plannerService?.saveGradeSettings || !['pending', 'failed'].includes(proposal.state)
      || this.applyingGradeSettingsProposals.has(proposalId)) {
      return { ok: false, code: 'VALIDATION', message: 'This Marks baseline proposal is unavailable.' };
    }
    if (this.database.getCurrentSemester(accountId)?.id !== proposal.semesterId) {
      return { ok: false, code: 'VALIDATION', message: 'The active semester changed. Ask for a fresh baseline proposal.' };
    }
    this.applyingGradeSettingsProposals.add(proposalId);
    try {
    const current = this.database.getGradeSettings(accountId);
    if (JSON.stringify(current) === JSON.stringify(proposal.after)) {
      proposal.state = 'applied'; proposal.error = null;
      this.database.savePaGradeSettingsProposal(proposal);
      return { ok: true, data: proposal };
    }
    if (JSON.stringify(current) !== JSON.stringify(proposal.before)) {
      proposal.state = 'failed'; proposal.error = 'The Marks baseline changed since review. Ask for a fresh proposal.';
      this.database.savePaGradeSettingsProposal(proposal);
      return { ok: true, data: proposal };
    }
    const saved = await this.plannerService.saveGradeSettings(accountId, proposal.after)
      .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Could not save the Marks baseline. Check Marks before retrying.' }));
    proposal.state = saved.ok ? 'applied' : 'failed';
    proposal.error = saved.ok ? null : saved.message;
    this.database.savePaGradeSettingsProposal(proposal);
    return { ok: true, data: proposal };
    } finally { this.applyingGradeSettingsProposals.delete(proposalId); }
  }

  dismissGradeSettingsProposal(accountId: string, proposalId: string): AppResult<PaGradeSettingsProposal> {
    const proposal = this.database.getPaGradeSettingsProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || !['pending', 'failed'].includes(proposal.state)
      || this.applyingGradeSettingsProposals.has(proposalId)) {
      return { ok: false, code: 'VALIDATION', message: 'This Marks baseline proposal is unavailable.' };
    }
    proposal.state = 'dismissed'; this.database.savePaGradeSettingsProposal(proposal);
    return { ok: true, data: proposal };
  }

  listFollowUps(accountId: string): AppResult<PaFollowUp[]> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    return { ok: true, data: this.database.listPaFollowUps(accountId) };
  }

  listFollowUpProposals(accountId: string, chatId: string): AppResult<PaFollowUpProposal[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaFollowUpProposals(accountId, chatId) };
  }

  applyFollowUpProposal(accountId: string, proposalId: string): AppResult<PaFollowUpProposal> {
    const proposal = this.database.getPaFollowUpProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, proposal.chatId)
      || proposal.state !== 'pending') {
      return { ok: false, code: 'VALIDATION', message: 'This follow-up is unavailable for Apply.' };
    }
    if (proposal.followUp.condition === 'time' && Date.parse(proposal.followUp.dueAt ?? '') <= Date.now()) {
      return { ok: false, code: 'VALIDATION', message: 'That follow-up time has passed. Ask for a new time.' };
    }
    if (proposal.followUp.condition !== 'time') {
      const exam = this.database.getExamTimetable(accountId).records.find((item) =>
        item.courseCode.toUpperCase() === proposal.followUp.courseCode?.toUpperCase());
      const released = exam && (proposal.followUp.condition === 'exam_venue' && Boolean(exam.venue)
        || proposal.followUp.condition === 'exam_seating' && Boolean(exam.seatingRange)
        || proposal.followUp.condition === 'exam_index' && Boolean(exam.candidateIndex));
      if (released) return { ok: false, code: 'VALIDATION',
        message: 'TARUMT already released that exam detail. Open the official exam record instead.' };
    }
    if (this.database.getPaFollowUp(accountId, proposal.followUp.id)) {
      proposal.state = 'applied';
      this.database.savePaFollowUpProposal(proposal);
      return { ok: true, data: proposal };
    }
    this.database.savePaFollowUp(proposal.followUp);
    proposal.state = 'applied';
    this.database.savePaFollowUpProposal(proposal);
    this.onLocalDataChanged(accountId);
    return { ok: true, data: proposal };
  }

  dismissFollowUpProposal(accountId: string, proposalId: string): AppResult<PaFollowUpProposal> {
    const proposal = this.database.getPaFollowUpProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || proposal.state !== 'pending') {
      return { ok: false, code: 'VALIDATION', message: 'This follow-up proposal is unavailable.' };
    }
    proposal.state = 'dismissed';
    this.database.savePaFollowUpProposal(proposal);
    return { ok: true, data: proposal };
  }

  markFollowUpRead(accountId: string, id: string): AppResult<PaFollowUp[]> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    const followUp = this.database.getPaFollowUp(accountId, id);
    if (!followUp || followUp.state !== 'delivered') {
      return { ok: false, code: 'VALIDATION', message: 'This follow-up is not in the inbox.' };
    }
    if (!followUp.readAt) {
      const now = new Date().toISOString();
      this.database.savePaFollowUp({ ...followUp, readAt: now, updatedAt: now });
      this.onLocalDataChanged(accountId);
    }
    return this.listFollowUps(accountId);
  }

  dismissFollowUp(accountId: string, id: string): AppResult<PaFollowUp[]> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    const followUp = this.database.getPaFollowUp(accountId, id);
    if (!followUp) return { ok: false, code: 'VALIDATION', message: 'This follow-up is unavailable.' };
    if (followUp.state !== 'dismissed') {
      const now = new Date().toISOString();
      this.database.savePaFollowUp({ ...followUp, state: 'dismissed', readAt: followUp.readAt ?? now,
        updatedAt: now });
      this.onLocalDataChanged(accountId);
    }
    return this.listFollowUps(accountId);
  }

  deliverFollowUp(accountId: string, id: string): AppResult<PaFollowUp> {
    const followUp = this.database.getPaFollowUp(accountId, id);
    if (!followUp || followUp.state === 'dismissed') {
      return { ok: false, code: 'VALIDATION', message: 'This follow-up is no longer pending.' };
    }
    if (followUp.state === 'delivered') return { ok: true, data: followUp };
    const now = new Date().toISOString();
    const delivered: PaFollowUp = { ...followUp, state: 'delivered', deliveredAt: now,
      updatedAt: now };
    this.database.savePaFollowUp(delivered);
    this.onLocalDataChanged(accountId);
    return { ok: true, data: delivered };
  }

  async handleIncoming(accountId: string, chatId: string | null, input: {
    kind: 'text' | 'file'; text?: string; filename?: string;
    mimeType?: 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp'; bytes?: Uint8Array;
  }, onProgress?: (phase: PaTurnProgress['phase'], text: string) => void): Promise<AppResult<PaSendResult>> {
    if (this.inFlightMessages.has(accountId)) {
      return { ok: false, code: 'VALIDATION', message: 'Wait for the current Tendo AI response to finish.' };
    }
    this.inFlightMessages.add(accountId);
    try {
      if (!this.requireSelectedProfile(accountId)) return this.profileError();
      const key = this.credentials.getApiKey();
      if (!key) return { ok: false, code: 'VALIDATION', message: 'Add a Gemini API key in General settings first.' };
      if (!input || !['text', 'file'].includes(input.kind)
        || input.kind === 'text' && (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 20_000)
        || input.kind === 'file' && (!input.bytes || !input.mimeType || !input.filename)) {
        return { ok: false, code: 'VALIDATION', message: 'Paste text or choose one PDF or screenshot.' };
      }
      const userLabel = input.kind === 'text' ? `Review this announcement:\n${input.text!.trim()}`
        : `Review selected file: ${input.filename!.slice(0, 255)}`;
      const freshChat = !chatId;
      let selectedChatId = chatId;
      if (!selectedChatId) selectedChatId = this.database.createPaChatWithFirstMessage(accountId, userLabel).id;
      if (!selectedChatId || !this.database.getPaChat(accountId, selectedChatId)) {
        return { ok: false, code: 'VALIDATION', message: 'Choose an existing chat or start a new one.' };
      }
      this.database.setSelectedPaChat(accountId, selectedChatId);
      const lastTurn = this.database.listPaMessages(accountId, selectedChatId).at(-1);
      if (lastTurn?.role !== 'user' || lastTurn.text !== userLabel) {
        this.database.addPaMessage(accountId, selectedChatId, 'user', userLabel);
      }
      if (freshChat) this.startChatNaming(accountId, selectedChatId);
      try {
        onProgress?.('reading', input.kind === 'text' ? 'Reading pasted text' : 'Reading selected file');
        const sourceText = input.kind === 'text' ? input.text!.trim()
          : await this.extractIncoming(key, input.mimeType!, input.bytes!);
        if (input.kind === 'file' && /^no relevant academic text found[.!]?$/i.test(sourceText.trim())) {
          this.database.addPaMessage(accountId, selectedChatId, 'assistant',
            'I could not find an academic announcement in that file. Nothing was added to Planner.', PA_MODEL_IDS.ordinary);
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId), modelId: PA_MODEL_IDS.ordinary } };
        }
        onProgress?.('planning', 'Checking for existing Planner items');
        const planner = this.database.listPlannerItems(accountId);
        const interpreted = await this.interpretIncoming(key, sourceText, planner,
          withPaPreferenceContext(fetch, paMemoryContext(this.database, accountId)));
        let batch: PaPlannerBatch | null = null;
        let answer = interpreted.summary;
        if (interpreted.clarification.trim()) answer += `\n\n${interpreted.clarification.trim()}`;
        else if (interpreted.actions.length) {
          const semesterId = this.database.getCurrentSemester(accountId)?.id;
          if (!semesterId) throw new Error('The active semester is unavailable.');
          batch = buildPaPlannerBatch(accountId, selectedChatId, semesterId,
            `From ${input.kind === 'text' ? 'pasted announcement' : input.filename}`, interpreted, planner);
          this.database.savePaPlannerBatch(batch);
          answer += `\n\nI found ${batch.items.length} Planner change${batch.items.length === 1 ? '' : 's'} for review. Nothing has been saved.`;
        } else answer += '\n\nI did not find a clear Planner change to prepare.';
        const reply = this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
          PA_MODEL_IDS.ordinary);
        if (batch) this.database.anchorPaAction(accountId, selectedChatId, reply.id, 'plannerBatch', batch.id);
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId),
          modelId: PA_MODEL_IDS.ordinary, plannerBatchId: batch?.id } };
      } catch (error) {
        if (error instanceof PaModelError) {
          const message = error.reason === 'daily_limit' ? 'The available free model is out of daily requests.'
            : error.reason === 'minute_limit' ? 'Gemini is temporarily rate-limited. Try again shortly.'
              : error.reason === 'rejected_key' ? 'Google rejected the saved Gemini key.'
                : error.reason === 'invalid_response' ? 'Tendo AI could not verify the announcement. Try a clearer source.'
                  : 'Tendo AI could not read this source right now.';
          return { ok: false, code: error.reason === 'rejected_key' ? 'VALIDATION' : 'CONNECTIVITY', message };
        }
        return { ok: false, code: 'VALIDATION', message: error instanceof Error ? error.message : 'The announcement needs a clearer date or target.' };
      }
    } finally {
      this.inFlightMessages.delete(accountId);
    }
  }

  listAttachmentRequests(accountId: string, chatId: string): AppResult<PaAttachmentRequest[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaAttachmentRequests(accountId, chatId) };
  }

  attachmentRequestForPicker(accountId: string, requestId: string): AppResult<PaAttachmentRequest> {
    const request = this.database.getPaAttachmentRequest(accountId, requestId);
    if (!request || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, request.chatId)
      || request.state !== 'awaiting_file') {
      return { ok: false, code: 'VALIDATION', message: 'This file request is no longer available.' };
    }
    const item = this.database.getPlannerItem(accountId, request.plannerItemId);
    if (!item || item.updatedAt !== request.plannerUpdatedAt) {
      return { ok: false, code: 'VALIDATION', message: 'The Planner item changed. Ask to attach the file again.' };
    }
    return { ok: true, data: request };
  }

  async prepareAttachmentRequest(accountId: string, requestId: string, paths: string[]): Promise<AppResult<{
    request: PaAttachmentRequest; batch: PaPlannerBatch;
  }>> {
    const validated = this.attachmentRequestForPicker(accountId, requestId);
    if (!validated.ok) return validated;
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > 30
      || paths.some((path) => typeof path !== 'string' || !isAbsolute(path) || path.length > 2_000)) {
      return { ok: false, code: 'VALIDATION', message: 'Select up to 30 local files.' };
    }
    if (this.preparingAttachmentRequests.has(requestId)) {
      return { ok: false, code: 'VALIDATION', message: 'Files are already being prepared for this request.' };
    }
    this.preparingAttachmentRequests.add(requestId);
    try {
    try {
      const files = await Promise.all(paths.map((path) => stat(path)));
      if (files.some((file) => !file.isFile())) throw new Error('Not a file');
    } catch { return { ok: false, code: 'VALIDATION', message: 'A selected file is unavailable. Choose it again.' }; }
    const request = this.database.getPaAttachmentRequest(accountId, requestId);
    const before = request ? this.database.getPlannerItem(accountId, request.plannerItemId) : null;
    const semesterId = this.database.getCurrentSemester(accountId)?.id;
    if (!request || request.state !== 'awaiting_file' || !before || before.updatedAt !== request.plannerUpdatedAt || !semesterId
      || before.semesterId && before.semesterId !== semesterId) {
      return { ok: false, code: 'VALIDATION', message: 'The Planner item changed while choosing files. Ask to attach them again.' };
    }
    const attachmentPaths = [...new Set([...before.attachmentPaths, ...paths])];
    if (attachmentPaths.length > 30 || attachmentPaths.length === before.attachmentPaths.length) {
      return { ok: false, code: 'VALIDATION', message: 'No new file was selected, or this item already has 30 local files.' };
    }
    const now = new Date().toISOString();
    const after = plannerItemSchema.parse({ ...before, attachmentPaths, updatedAt: now });
    const batch: PaPlannerBatch = { id: randomUUID(), accountId, chatId: request.chatId, semesterId,
      prompt: `Attach selected local file${paths.length === 1 ? '' : 's'} to ${before.title}`,
      createdAt: now, state: 'pending', items: [{ id: randomUUID(), kind: 'save', before, after,
        evictedPin: null, selected: true, state: 'pending', error: null }] };
    this.database.savePaPlannerBatch(batch);
    request.state = 'prepared'; request.plannerBatchId = batch.id;
    this.database.savePaAttachmentRequest(request);
    const sourceReply = this.database.listPaMessages(accountId, request.chatId)
      .find((message) => message.actionRefs?.some((ref) => ref.kind === 'attachmentRequest' && ref.id === request.id));
    if (sourceReply) this.database.anchorPaAction(accountId, request.chatId, sourceReply.id, 'plannerBatch', batch.id);
    return { ok: true, data: { request, batch } };
    } finally {
      this.preparingAttachmentRequests.delete(requestId);
    }
  }

  listMarksPlanProposals(accountId: string, chatId: string): AppResult<PaMarksPlanProposal[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaMarksPlanProposals(accountId, chatId) };
  }

  dismissMarksPlanProposal(accountId: string, proposalId: string): AppResult<PaMarksPlanProposal> {
    const proposal = this.database.getPaMarksPlanProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || !['pending', 'failed'].includes(proposal.state)
      || this.applyingMarksPlanProposals.has(proposalId)) {
      return { ok: false, code: 'VALIDATION', message: 'This Marks plan proposal can no longer be discarded.' };
    }
    proposal.state = 'dismissed';
    this.database.savePaMarksPlanProposal(proposal);
    return { ok: true, data: proposal };
  }

  async applyMarksPlanProposal(accountId: string, proposalId: string, confirmation: string): Promise<AppResult<PaMarksPlanProposal>> {
    const proposal = this.database.getPaMarksPlanProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, proposal.chatId)
      || !this.plannerService?.saveGradeCourse || !this.plannerService.removeGradeCourse
      || !['pending', 'failed', 'applying'].includes(proposal.state)
      || this.applyingMarksPlanProposals.has(proposalId)) {
      return { ok: false, code: 'VALIDATION', message: 'This Marks plan proposal is unavailable for Apply.' };
    }
    if (this.database.getCurrentSemester(accountId)?.id !== proposal.semesterId) {
      return { ok: false, code: 'VALIDATION', message: 'The active semester changed. Ask for a fresh Marks plan proposal.' };
    }
    if (proposal.kind === 'delete' && confirmation !== `DELETE ${proposal.before?.courseCode} MARKS PLAN`) {
      return { ok: false, code: 'VALIDATION', message: `Type DELETE ${proposal.before?.courseCode} MARKS PLAN to confirm deletion.` };
    }
    this.applyingMarksPlanProposals.add(proposalId);
    try {
      const courses = this.database.listGradeCourses(accountId);
      if (proposal.kind === 'create' && proposal.after) {
        const current = courses.find((course) => course.id === proposal.after!.id);
        const duplicate = courses.find((course) => course.id !== proposal.after!.id
          && course.courseCode.trim().toUpperCase() === proposal.after!.courseCode.trim().toUpperCase());
        if (current && JSON.stringify(current) === JSON.stringify(proposal.after)) {
          proposal.state = 'applied'; proposal.error = null;
        } else if (current || duplicate) {
          proposal.state = 'failed'; proposal.error = duplicate
            ? 'A Marks plan for this course now exists. Review it instead.'
            : 'A course plan now uses this proposal ID. Ask for a fresh proposal.';
        } else {
          if (!proposal.applyStartedAt) {
            const at = new Date().toISOString();
            proposal.after = { ...proposal.after, createdAt: at, updatedAt: at };
            proposal.applyStartedAt = at;
          }
          proposal.state = 'applying';
          this.database.savePaMarksPlanProposal(proposal);
          const saved = await this.plannerService.saveGradeCourse(proposal.after)
            .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Could not create the Marks plan.' }));
          proposal.state = saved.ok ? 'applied' : 'failed';
          proposal.error = saved.ok ? null : saved.message;
        }
      } else if (proposal.kind === 'delete' && proposal.before) {
        const current = courses.find((course) => course.id === proposal.before!.id);
        if (!current && proposal.applyStartedAt) {
          proposal.state = 'applied'; proposal.error = null;
        } else if (!current || current.updatedAt !== proposal.before.updatedAt) {
          proposal.state = 'failed'; proposal.error = 'This Marks plan changed or disappeared since review. Ask for a fresh proposal.';
        } else {
          proposal.state = 'applying'; proposal.applyStartedAt = new Date().toISOString();
          this.database.savePaMarksPlanProposal(proposal);
          const removed = await this.plannerService.removeGradeCourse(accountId, current.id)
            .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Could not delete the Marks plan.' }));
          proposal.state = removed.ok ? 'applied' : 'failed';
          proposal.error = removed.ok ? null : removed.message;
        }
      } else {
        proposal.state = 'failed'; proposal.error = 'This Marks plan proposal is incomplete.';
      }
      this.database.savePaMarksPlanProposal(proposal);
      return { ok: true, data: proposal };
    } finally {
      if (proposal.state === 'applying') {
        proposal.state = 'failed'; proposal.error = 'Could not confirm the change. Check Marks before retrying.';
        this.database.savePaMarksPlanProposal(proposal);
      }
      this.applyingMarksPlanProposals.delete(proposalId);
    }
  }

  listSemesterProposals(accountId: string, chatId: string): AppResult<PaSemesterProposal[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaSemesterProposals(accountId, chatId) };
  }

  dismissSemesterProposal(accountId: string, proposalId: string): AppResult<PaSemesterProposal> {
    const proposal = this.database.getPaSemesterProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || !['pending', 'failed'].includes(proposal.state)
      || this.applyingSemesterProposals.has(proposalId)) {
      return { ok: false, code: 'VALIDATION', message: 'This semester proposal can no longer be discarded.' };
    }
    proposal.state = 'dismissed';
    this.database.savePaSemesterProposal(proposal);
    return { ok: true, data: proposal };
  }

  async applySemesterProposal(accountId: string, proposalId: string, confirmation: string): Promise<AppResult<PaSemesterProposal>> {
    const proposal = this.database.getPaSemesterProposal(accountId, proposalId);
    if (!proposal || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, proposal.chatId)
      || !this.plannerService?.closeSemester || !['pending', 'failed', 'applying'].includes(proposal.state)
      || this.applyingSemesterProposals.has(proposalId)) {
      return { ok: false, code: 'VALIDATION', message: 'This semester proposal is unavailable for Apply.' };
    }
    const required = `CLOSE ${proposal.currentLabel}`;
    if (confirmation !== required) return { ok: false, code: 'VALIDATION', message: `Type ${required} to confirm semester closure.` };
    this.applyingSemesterProposals.add(proposalId);
    try {
      const current = this.database.getCurrentSemester(accountId);
      if (current?.id !== proposal.currentSemesterId) {
        const old = this.database.listSemesters(accountId).find((semester) => semester.id === proposal.currentSemesterId);
        const appliedAt = Date.parse(proposal.applyStartedAt ?? '');
        const closedAt = Date.parse(old?.closedAt ?? '');
        const newAt = Date.parse(current?.createdAt ?? '');
        const wasThisApply = Number.isFinite(appliedAt) && Number.isFinite(closedAt) && Number.isFinite(newAt)
          && old?.status === 'closed' && current?.label === proposal.nextLabel
          && closedAt >= appliedAt && newAt >= appliedAt;
        proposal.state = wasThisApply ? 'applied' : 'failed';
        proposal.error = wasThisApply ? null : 'The active semester changed. Ask for a fresh closure proposal.';
      } else {
        const snapshot = snapshotPaSemester(this.database, accountId);
        if (!snapshot || snapshot.hash !== proposal.snapshotHash) {
          proposal.state = 'failed';
          proposal.error = 'This semester changed since review. Ask for a fresh closure proposal.';
        } else {
          proposal.state = 'applying'; proposal.applyStartedAt = new Date().toISOString();
          this.database.savePaSemesterProposal(proposal);
          const closed = await this.plannerService.closeSemester(accountId, proposal.nextLabel)
            .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Could not close the semester.' }));
          proposal.state = closed.ok ? 'applied' : 'failed';
          proposal.error = closed.ok ? null : closed.message;
        }
      }
      this.database.savePaSemesterProposal(proposal);
      return { ok: true, data: proposal };
    } finally {
      if (proposal.state === 'applying') {
        proposal.state = 'failed'; proposal.error = 'Could not confirm closure. Check the semester before retrying.';
        this.database.savePaSemesterProposal(proposal);
      }
      this.applyingSemesterProposals.delete(proposalId);
    }
  }

  listNotificationBatches(accountId: string, chatId: string): AppResult<PaNotificationBatch[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaNotificationBatches(accountId, chatId) };
  }

  dismissNotificationBatch(accountId: string, batchId: string): AppResult<PaNotificationBatch> {
    const batch = this.database.getPaNotificationBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || !['pending', 'failed'].includes(batch.state)
      || this.applyingNotificationBatches.has(batchId)) {
      return { ok: false, code: 'VALIDATION', message: 'This notification proposal can no longer be discarded.' };
    }
    batch.state = 'dismissed';
    this.database.savePaNotificationBatch(batch);
    return { ok: true, data: batch };
  }

  async applyNotificationBatch(accountId: string, batchId: string): Promise<AppResult<PaNotificationBatch>> {
    const batch = this.database.getPaNotificationBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, batch.chatId)
      || !this.plannerService?.saveNotificationPreferences || !['pending', 'failed', 'applying'].includes(batch.state)
      || this.applyingNotificationBatches.has(batchId)) {
      return { ok: false, code: 'VALIDATION', message: 'This notification proposal is unavailable for Apply.' };
    }
    this.applyingNotificationBatches.add(batchId);
    try {
      const same = (left: NotificationPreferences, right: NotificationPreferences) =>
        JSON.stringify(notificationPreferencesSchema.parse(left)) === JSON.stringify(notificationPreferencesSchema.parse(right));
      const current = this.database.getNotificationPreferences(accountId);
      if (same(current, batch.after)) {
        batch.state = 'applied'; batch.error = null;
      } else if (!same(current, batch.before)) {
        batch.state = 'failed'; batch.error = 'Notification settings changed since review. Ask for a fresh proposal.';
      } else {
        batch.state = 'applying';
        this.database.savePaNotificationBatch(batch);
        const saved = await this.plannerService.saveNotificationPreferences(accountId, batch.after)
          .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Could not save notification settings.' }));
        batch.state = saved.ok ? 'applied' : 'failed';
        batch.error = saved.ok ? null : saved.message;
      }
      this.database.savePaNotificationBatch(batch);
      return { ok: true, data: batch };
    } finally {
      if (batch.state === 'applying') {
        batch.state = 'failed'; batch.error = 'Could not confirm the settings. Check them before retrying.';
        this.database.savePaNotificationBatch(batch);
      }
      this.applyingNotificationBatches.delete(batchId);
    }
  }

  listMarksBatches(accountId: string, chatId: string): AppResult<PaMarksBatch[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaMarksBatches(accountId, chatId) };
  }

  setMarksBatchItemSelected(accountId: string, batchId: string, itemId: string, selected: boolean): AppResult<PaMarksBatch> {
    const batch = this.database.getPaMarksBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || !['pending', 'partial'].includes(batch.state)
      || this.applyingMarksBatches.has(batchId) || typeof selected !== 'boolean') {
      return { ok: false, code: 'VALIDATION', message: 'This Marks proposal can no longer be changed.' };
    }
    const item = batch.items.find((candidate) => candidate.id === itemId);
    if (!item || (batch.state === 'partial' && item.state !== 'failed')) {
      return { ok: false, code: 'VALIDATION', message: 'Only unfinished Marks changes can be excluded after Apply.' };
    }
    item.selected = selected;
    if (batch.state === 'partial' && !selected) {
      const remaining = batch.items.filter((candidate) => candidate.selected);
      batch.state = remaining.length === 0 ? 'dismissed'
        : remaining.every((candidate) => candidate.state === 'applied') ? 'applied' : 'partial';
    }
    this.database.savePaMarksBatch(batch);
    return { ok: true, data: batch };
  }

  dismissMarksBatch(accountId: string, batchId: string): AppResult<PaMarksBatch> {
    const batch = this.database.getPaMarksBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || batch.state !== 'pending'
      || this.applyingMarksBatches.has(batchId)) {
      return { ok: false, code: 'VALIDATION', message: 'This Marks proposal can no longer be discarded.' };
    }
    batch.state = 'dismissed';
    this.database.savePaMarksBatch(batch);
    return { ok: true, data: batch };
  }

  async applyMarksBatch(accountId: string, batchId: string): Promise<AppResult<PaMarksBatch>> {
    const batch = this.database.getPaMarksBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, batch.chatId)
      || !this.plannerService?.saveGradeCourse || !['pending', 'partial', 'applying'].includes(batch.state)
      || this.applyingMarksBatches.has(batchId)) {
      return { ok: false, code: 'VALIDATION', message: 'This Marks proposal is unavailable for Apply.' };
    }
    if (this.database.getCurrentSemester(accountId)?.id !== batch.semesterId) {
      return { ok: false, code: 'VALIDATION', message: 'The active semester changed. Ask Tendo AI for a fresh Marks proposal.' };
    }
    const selected = batch.items.filter((item) => item.selected);
    if (!selected.length) return { ok: false, code: 'VALIDATION', message: 'Select at least one Marks change.' };
    this.applyingMarksBatches.add(batchId);
    try {
      batch.state = 'applying';
      this.database.savePaMarksBatch(batch);
      for (const item of selected) {
        if (item.state === 'applied') continue;
        const current = this.database.listGradeCourses(accountId).find((course) => course.id === item.before.id);
        if (current && JSON.stringify(current) === JSON.stringify(item.after)) {
          item.state = 'applied'; item.error = null;
        } else if (!current || current.updatedAt !== item.before.updatedAt) {
          item.state = 'failed'; item.error = 'This course plan changed since review. Ask for a fresh proposal.';
        } else {
          const minimum = Date.parse(item.before.updatedAt) + 1;
          item.after = { ...item.after,
            updatedAt: new Date(Math.max(Date.now(), Number.isFinite(minimum) ? minimum : 0)).toISOString() };
          this.database.savePaMarksBatch(batch);
          const saved = await this.plannerService.saveGradeCourse(item.after)
            .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Could not save this course plan.' }));
          item.state = saved.ok ? 'applied' : 'failed'; item.error = saved.ok ? null : saved.message;
        }
        this.database.savePaMarksBatch(batch);
      }
      batch.state = selected.every((item) => item.state === 'applied') ? 'applied' : 'partial';
      this.database.savePaMarksBatch(batch);
      return { ok: true, data: batch };
    } finally {
      if (batch.state === 'applying') { batch.state = 'partial'; this.database.savePaMarksBatch(batch); }
      this.applyingMarksBatches.delete(batchId);
    }
  }

  listPlannerBatches(accountId: string, chatId: string): AppResult<PaPlannerBatch[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaPlannerBatches(accountId, chatId) };
  }

  setPlannerBatchItemSelected(accountId: string, batchId: string, itemId: string, selected: boolean): AppResult<PaPlannerBatch> {
    const batch = this.database.getPaPlannerBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || !['pending', 'partial'].includes(batch.state)
      || this.applyingPlannerBatches.has(batchId) || typeof selected !== 'boolean') {
      return { ok: false, code: 'VALIDATION', message: 'This Planner proposal can no longer be changed.' };
    }
    const item = batch.items.find((candidate) => candidate.id === itemId);
    if (!item) return { ok: false, code: 'VALIDATION', message: 'This Planner change is unavailable.' };
    if (batch.state === 'partial' && item.state !== 'failed') {
      return { ok: false, code: 'VALIDATION', message: 'Only unfinished changes can be excluded after Apply.' };
    }
    item.selected = selected;
    if (batch.state === 'partial' && !selected) {
      const remaining = batch.items.filter((candidate) => candidate.selected);
      batch.state = remaining.length === 0 ? 'dismissed'
        : remaining.every((candidate) => candidate.state === 'applied') ? 'applied' : 'partial';
    }
    this.database.savePaPlannerBatch(batch);
    return { ok: true, data: batch };
  }

  dismissPlannerBatch(accountId: string, batchId: string): AppResult<PaPlannerBatch> {
    const batch = this.database.getPaPlannerBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || batch.state !== 'pending'
      || this.applyingPlannerBatches.has(batchId)) {
      return { ok: false, code: 'VALIDATION', message: 'This Planner proposal can no longer be discarded.' };
    }
    batch.state = 'dismissed';
    this.database.savePaPlannerBatch(batch);
    return { ok: true, data: batch };
  }

  async applyPlannerBatch(accountId: string, batchId: string, confirmation: string): Promise<AppResult<PaPlannerBatch>> {
    const batch = this.database.getPaPlannerBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, batch.chatId)
      || !this.plannerService || !['pending', 'partial', 'applying'].includes(batch.state)
      || this.applyingPlannerBatches.has(batchId)) {
      return { ok: false, code: 'VALIDATION', message: 'This Planner proposal is unavailable for Apply.' };
    }
    const selected = batch.items.filter((item) => item.selected);
    if (!selected.length) return { ok: false, code: 'VALIDATION', message: 'Select at least one Planner change.' };
    const deletes = selected.filter((item) => item.kind === 'remove' && item.state !== 'applied').length;
    if (deletes) {
      const anchor = this.database.listPaMessages(accountId, batch.chatId).find((message) =>
        message.actionRefs?.some((ref) => ref.kind === 'plannerBatch' && ref.id === batch.id));
      const calendarRef = anchor?.actionRefs?.find((ref) => ref.kind === 'calendarProposal');
      const calendar = calendarRef ? this.database.getPaCalendarProposal(accountId, calendarRef.id) : null;
      if (calendar?.kind === 'delete' && calendar.state !== 'applied') {
        return { ok: false, code: 'VALIDATION', message: 'Confirm the approved Google Calendar deletion first. Planner remains unchanged until Google is confirmed.' };
      }
    }
    const required = `DELETE ${deletes} PLANNER ITEM${deletes === 1 ? '' : 'S'}`;
    if (deletes && confirmation !== required) {
      return { ok: false, code: 'VALIDATION', message: `Type ${required} to confirm the selected deletion${deletes === 1 ? '' : 's'}.` };
    }
    if (this.database.getCurrentSemester(accountId)?.id !== batch.semesterId) {
      const message = 'The active semester changed. Ask Tendo AI for a fresh Planner proposal.';
      const anchor = this.database.listPaMessages(accountId, batch.chatId).find((turn) =>
        turn.actionRefs?.some((ref) => ref.kind === 'plannerBatch' && ref.id === batch.id));
      const calendarRef = anchor?.actionRefs?.find((ref) => ref.kind === 'calendarProposal');
      const calendar = calendarRef ? this.database.getPaCalendarProposal(accountId, calendarRef.id) : null;
      if (calendar?.kind === 'delete' && calendar.state === 'applied') {
        for (const item of selected.filter((item) => item.state !== 'applied')) { item.state = 'failed'; item.error = message; }
        batch.state = 'partial'; this.database.savePaPlannerBatch(batch);
      }
      return { ok: false, code: 'VALIDATION', message };
    }
    this.applyingPlannerBatches.add(batchId);
    try {
      batch.state = 'applying';
      this.database.savePaPlannerBatch(batch);
      for (const item of selected) {
        if (item.state === 'applied') continue;
        const before = item.before;
        const current = before ? this.database.getPlannerItem(accountId, before.id) : item.after
          ? this.database.getPlannerItem(accountId, item.after.id) : null;
        if (item.kind === 'remove') {
          if (!current) { item.state = 'applied'; item.error = null; }
          else if (!before || current.updatedAt !== before.updatedAt
            || this.database.listPlannerItems(accountId).some((candidate) => candidate.revisionForPlannerItemId === current.id)) {
            item.state = 'failed'; item.error = 'This Planner item changed or has linked Revision Sessions. Review a new proposal.';
          } else {
            const removed = await this.plannerService.removePlannerItem(accountId, current.id)
              .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Could not remove this Planner item.' }));
            item.state = removed.ok ? 'applied' : 'failed'; item.error = removed.ok ? null : removed.message;
          }
        } else if (!item.after) {
          item.state = 'failed'; item.error = 'The proposed Planner item is incomplete.';
        } else if (current && plannerMatchesProposal(current, item.after)) {
          item.state = 'applied'; item.error = null;
        } else if ((before && (!current || current.updatedAt !== before.updatedAt)) || (!before && current)) {
          item.state = 'failed'; item.error = 'This Planner item changed since review. Ask for a fresh proposal.';
        } else {
          const otherPins = item.after.pinnedAt && !before?.pinnedAt
            ? this.database.listPlannerItems(accountId).filter((candidate) => candidate.id !== item.after!.id
              && Boolean(candidate.pinnedAt) && ['planned', 'started'].includes(candidate.status))
              .sort((a, b) => (a.pinnedAt ?? '').localeCompare(b.pinnedAt ?? '')) : [];
          const evicted = otherPins.length >= 3 ? otherPins[0] : null;
          if ((evicted?.id ?? null) !== (item.evictedPin?.id ?? null)
            || (evicted && evicted.updatedAt !== item.evictedPin?.updatedAt)) {
            item.state = 'failed'; item.error = 'Deadline Desk pins changed since review. Ask for a fresh proposal.';
          } else {
            // Persist the exact write payload before calling the service. If the app
            // exits after the save but before recording the result, retry can match it.
            if (item.state === 'pending' || item.state === 'failed') {
              const minimum = before ? Date.parse(before.updatedAt) + 1 : 0;
              const savedAt = new Date(Math.max(Date.now(), Number.isFinite(minimum) ? minimum : 0)).toISOString();
              item.after = { ...item.after, updatedAt: savedAt,
                pinnedAt: item.after.pinnedAt && !before?.pinnedAt ? savedAt : item.after.pinnedAt };
              this.database.savePaPlannerBatch(batch);
            }
            const saved = await this.plannerService.savePlannerItem(item.after)
              .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Could not save this Planner item.' }));
            item.state = saved.ok ? 'applied' : 'failed'; item.error = saved.ok ? null : saved.message;
          }
        }
        this.database.savePaPlannerBatch(batch);
      }
      batch.state = selected.every((item) => item.state === 'applied') ? 'applied' : 'partial';
      this.database.savePaPlannerBatch(batch);
      return { ok: true, data: batch };
    } finally {
      if (batch.state === 'applying') { batch.state = 'partial'; this.database.savePaPlannerBatch(batch); }
      this.applyingPlannerBatches.delete(batchId);
    }
  }

  private revisionWindow(item: PlannerItem): { start: number; end: number } | null {
    if (!item.dueTime || !item.studyDurationMinutes) return null;
    const start = Date.parse(`${item.dueDate}T${item.dueTime}:00+08:00`);
    const end = start + item.studyDurationMinutes * 60_000;
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
  }

  private revisionOccupiedIntervals(accountId: string, exceptPlannerIds: ReadonlySet<string> = new Set()): PaBusyInterval[] {
    return [
      ...this.database.listSessions(accountId).filter((session) => session.status !== 'cancelled')
        .map((session) => ({ startsAt: session.startsAt, endsAt: session.endsAt, source: 'class' as const })),
      ...this.database.getExamTimetable(accountId).records.flatMap((exam) => {
        const startsAt = `${exam.examDate}T${exam.startTime}:00+08:00`;
        const start = Date.parse(startsAt);
        return Number.isFinite(start) && exam.durationMinutes > 0
          ? [{ startsAt, endsAt: new Date(start + exam.durationMinutes * 60_000).toISOString(), source: 'exam' as const }]
          : [];
      }),
      ...this.database.listPlannerItems(accountId).filter((item) => item.type === 'study_session'
        && !exceptPlannerIds.has(item.id) && ['planned', 'started'].includes(item.status)).flatMap((item) => {
        const window = this.revisionWindow(item);
        return window ? [{ startsAt: new Date(window.start).toISOString(), endsAt: new Date(window.end).toISOString(), source: 'planner' as const }] : [];
      }),
    ];
  }

  listRevisionBatches(accountId: string, chatId: string): AppResult<PaRevisionBatch[]> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    return { ok: true, data: this.database.listPaRevisionBatches(accountId, chatId) };
  }

  updateRevisionBatch(accountId: string, batchId: string, itemId: string, input: {
    selected: boolean; copyToCalendar: boolean; calendarId: string | null;
    title: string; dueDate: string; dueTime: string; studyDurationMinutes: number;
  }): AppResult<PaRevisionBatch> {
    const batch = this.database.getPaRevisionBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, batch.chatId)
      || !['pending', 'partial'].includes(batch.state) || this.applyingRevisionBatches.has(batchId)) {
      return { ok: false, code: 'VALIDATION', message: 'This revision plan can no longer be edited.' };
    }
    const item = batch.items.find((candidate) => candidate.id === itemId);
    if (!item) return { ok: false, code: 'VALIDATION', message: 'This session cannot be edited now.' };
    if (batch.state === 'partial') {
      const skippingFailedCopy = item.plannerState === 'applied' && item.calendarState === 'failed'
        && item.copyToCalendar && item.selected && input.selected && !input.copyToCalendar
        && input.calendarId === null && input.title === item.plannerItem.title
        && input.dueDate === item.plannerItem.dueDate && input.dueTime === item.plannerItem.dueTime
        && input.studyDurationMinutes === item.plannerItem.studyDurationMinutes;
      if (!skippingFailedCopy) return { ok: false, code: 'VALIDATION', message: 'Only a failed optional Calendar copy can be skipped now.' };
      const updated: PaRevisionBatch = { ...batch, items: batch.items.map((candidate) => candidate.id === itemId
        ? { ...candidate, copyToCalendar: false, calendarId: null, calendarState: 'skipped' as const, error: null } : candidate) };
      updated.state = updated.items.filter((candidate) => candidate.selected).every((candidate) => candidate.plannerState === 'applied'
        && (!candidate.copyToCalendar || candidate.calendarState === 'applied')) ? 'applied' : 'partial';
      this.database.savePaRevisionBatch(updated);
      return { ok: true, data: updated };
    }
    if (item.plannerState === 'applied') return { ok: false, code: 'VALIDATION', message: 'This session cannot be edited now.' };
    const next = plannerItemSchema.safeParse({ ...item.plannerItem, title: input.title, dueDate: input.dueDate,
      dueTime: input.dueTime, studyDurationMinutes: input.studyDurationMinutes });
    const parent = this.database.getPlannerItem(accountId, item.examPlannerItemId);
    const window = next.success ? this.revisionWindow(next.data) : null;
    const examStart = parent ? Date.parse(`${parent.dueDate}T${parent.dueTime ?? '23:59'}:00+08:00`) : NaN;
    if (!next.success || !parent || parent.type !== 'final_exam'
      || !window || window.start <= Date.now() || window.end > examStart) {
      return { ok: false, code: 'VALIDATION', message: 'Check the session title, time, duration, and linked exam.' };
    }
    if (input.selected && batch.items.some((candidate) => {
      if (candidate.id === itemId || !candidate.selected) return false;
      const other = this.revisionWindow(candidate.plannerItem);
      return other && window.start < other.end && window.end > other.start;
    })) return { ok: false, code: 'VALIDATION', message: 'This session overlaps another selected Revision Session.' };
    const calendarAllowed = !input.copyToCalendar || (typeof input.calendarId === 'string'
      && this.database.listPaGoogleCalendars(accountId).some((calendar) =>
        calendar.id === input.calendarId && calendar.selected && ['owner', 'writer'].includes(calendar.accessRole)));
    if (!calendarAllowed) return { ok: false, code: 'VALIDATION', message: 'Select a writable Google Calendar for the optional copy.' };
    const updated = { ...batch, items: batch.items.map((candidate) => candidate.id === itemId
      ? { ...candidate, plannerItem: next.data, selected: input.selected,
        copyToCalendar: input.selected && input.copyToCalendar,
        calendarId: input.selected && input.copyToCalendar ? input.calendarId : null } : candidate) };
    this.database.savePaRevisionBatch(updated);
    return { ok: true, data: updated };
  }

  dismissRevisionBatch(accountId: string, batchId: string): AppResult<PaRevisionBatch> {
    const batch = this.database.getPaRevisionBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || batch.state !== 'pending') {
      return { ok: false, code: 'VALIDATION', message: 'This revision plan can no longer be dismissed.' };
    }
    const dismissed = { ...batch, state: 'dismissed' as const };
    this.database.savePaRevisionBatch(dismissed);
    return { ok: true, data: dismissed };
  }

  async applyRevisionBatch(accountId: string, batchId: string): Promise<AppResult<PaRevisionBatch>> {
    const batch = this.database.getPaRevisionBatch(accountId, batchId);
    if (!batch || !this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, batch.chatId)
      || !this.plannerService || !['pending', 'partial', 'applying'].includes(batch.state)
      || this.applyingRevisionBatches.has(batchId)) {
      return { ok: false, code: 'VALIDATION', message: 'This revision plan is unavailable for Apply.' };
    }
    if (!batch.items.some((item) => item.selected)) return { ok: false, code: 'VALIDATION', message: 'Select at least one session.' };
    const selected = batch.items.filter((item) => item.selected);
    const windows = selected.map((item) => this.revisionWindow(item.plannerItem));
    if (windows.some((window) => !window) || selected.some((item, index) => {
      const window = windows[index]!;
      const exam = this.database.getPlannerItem(accountId, item.examPlannerItemId);
      return !exam || exam.type !== 'final_exam'
        || window.start <= Date.now()
        || window.end > Date.parse(`${exam.dueDate}T${exam.dueTime ?? '23:59'}:00+08:00`)
        || windows.some((other, otherIndex) => otherIndex !== index && other
          && window.start < other.end && window.end > other.start);
    })) return { ok: false, code: 'VALIDATION', message: 'The revision plan has a past, overlapping, or exam-time session. Review it before Apply.' };
    const occupied = this.revisionOccupiedIntervals(accountId, new Set(selected.map((item) => item.plannerItem.id)));
    const selectedCalendars = new Set(this.database.getPaGoogleConnection(accountId)
      ? this.database.listPaGoogleCalendars(accountId).filter((calendar) => calendar.selected).map((calendar) => calendar.id) : []);
    const ownCalendarCopies = new Set(selected.flatMap((item) => {
      const proposal = item.calendarProposalId ? this.database.getPaCalendarProposal(accountId, item.calendarProposalId) : null;
      return proposal ? [`${proposal.calendarId}\0${proposal.eventId}`] : [];
    }));
    const latestEnd = new Date(Math.max(...windows.map((window) => window!.end))).toISOString();
    const calendarEvents = this.database.listPaGoogleEvents(accountId, new Date().toISOString(), latestEnd)
      .filter((event) => selectedCalendars.has(event.calendarId) && !ownCalendarCopies.has(`${event.calendarId}\0${event.id}`)
        && event.transparency !== 'transparent'
        && this.database.getPaCalendarTimeDecision(accountId, event) !== 'reminder');
    const conflicts = windows.some((window) => occupied.some((interval) => {
      const start = Date.parse(interval.startsAt); const end = Date.parse(interval.endsAt);
      return Number.isFinite(start) && Number.isFinite(end)
        && window!.start < end + 15 * 60_000 && window!.end > start - 15 * 60_000;
    }) || calendarEvents.some((event) => window!.start < Date.parse(event.endsAt) + 15 * 60_000
      && window!.end > Date.parse(event.startsAt) - 15 * 60_000));
    if (conflicts) return { ok: false, code: 'VALIDATION',
      message: 'A class, exam, existing study session, or selected Calendar event now occupies one of these times. Ask Tendo AI for a fresh plan.' };
    this.applyingRevisionBatches.add(batchId);
    try {
    batch.state = 'applying';
    this.database.savePaRevisionBatch(batch);
    for (const item of batch.items.filter((candidate) => candidate.selected)) {
      if (item.plannerState !== 'applied') {
        const parent = this.database.getPlannerItem(accountId, item.examPlannerItemId);
        if (!parent || parent.type !== 'final_exam' || parent.updatedAt !== item.examUpdatedAt) {
          item.plannerState = 'failed'; item.error = 'The linked Final Exam changed. Review a new plan.';
          this.database.savePaRevisionBatch(batch);
          continue;
        }
        const saved = await this.plannerService.savePlannerItem(item.plannerItem)
          .catch(() => ({ ok: false as const, code: 'INTERNAL' as const, message: 'Tendo could not save this session. Retry unfinished changes.' }));
        if (!saved.ok) {
          item.plannerState = 'failed'; item.error = saved.message;
          this.database.savePaRevisionBatch(batch);
          continue;
        }
        item.plannerState = 'applied'; item.error = null;
        this.database.savePaRevisionBatch(batch);
      }
      if (!item.copyToCalendar || !item.calendarId || item.calendarState === 'applied') continue;
      if (!this.actions) { item.calendarState = 'failed'; item.error = 'Google Calendar actions are unavailable.'; continue; }
      if (!item.calendarProposalId) {
        const start = new Date(`${item.plannerItem.dueDate}T${item.plannerItem.dueTime}:00+08:00`);
        const end = new Date(start.valueOf() + (item.plannerItem.studyDurationMinutes ?? 60) * 60_000);
        const proposed = await this.actions.propose(accountId, batch.chatId, {
          kind: 'create', calendarId: item.calendarId, title: item.plannerItem.title,
          startsAt: start.toISOString(), endsAt: end.toISOString(),
          sourcePlannerItemId: item.plannerItem.id,
        }).catch(() => ({ ok: false as const, code: 'CONNECTIVITY' as const,
          message: 'Google Calendar could not prepare this copy. Retry unfinished changes.' }));
        if (!proposed.ok) {
          item.calendarState = 'failed';
          item.error = proposed.message;
          this.database.savePaRevisionBatch(batch);
          continue;
        }
        if (proposed.data.kind === 'time_clarification') {
          item.calendarState = 'failed';
          item.error = `Confirm whether ${proposed.data.event.summary} takes up this time, then retry.`;
          this.database.savePaRevisionBatch(batch);
          continue;
        }
        item.calendarProposalId = proposed.data.id;
        this.database.savePaRevisionBatch(batch);
      }
      const applied = await this.actions.apply(accountId, item.calendarProposalId)
        .catch(() => ({ ok: false as const, code: 'CONNECTIVITY' as const,
          message: 'Google Calendar did not confirm this copy. Check Calendar before retrying.' }));
      item.calendarState = applied.ok ? 'applied' : 'failed';
      item.error = applied.ok ? null : applied.message;
      this.database.savePaRevisionBatch(batch);
    }
    batch.state = batch.items.filter((item) => item.selected).every((item) => item.plannerState === 'applied'
      && (!item.copyToCalendar || item.calendarState === 'applied')) ? 'applied' : 'partial';
    this.database.savePaRevisionBatch(batch);
    return { ok: true, data: batch };
    } finally {
      if (batch.state === 'applying') {
        batch.state = 'partial';
        this.database.savePaRevisionBatch(batch);
      }
      this.applyingRevisionBatches.delete(batchId);
    }
  }

  captureChanges(accountId: string): void {
    if (!this.database.getPrivateAccount(accountId)) return;
    const changed = this.database.capturePaWorkspaceChanges(accountId);
    if (changed.length > 0) this.onLocalDataChanged(accountId);
  }

  catchUp(accountId: string): AppResult<{ changes: ReturnType<DatabaseService['listPaActivity']>; lastReadAt: string | null }> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    const lastReadAt = this.database.getPaCatchupPosition(accountId);
    return { ok: true, data: { changes: this.database.listPaActivity(accountId, lastReadAt, 40), lastReadAt } };
  }

  markCaughtUp(accountId: string): AppResult<{ lastReadAt: string }> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    const now = new Date().toISOString();
    this.database.advancePaCatchupPosition(accountId, now);
    this.onLocalDataChanged(accountId);
    return { ok: true, data: { lastReadAt: this.database.getPaCatchupPosition(accountId)! } };
  }

  getPreferences(accountId: string): AppResult<PaPreferences> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    return { ok: true, data: this.database.getPaPreferences(accountId) };
  }

  savePreferences(accountId: string, input: Pick<PaPreferences, 'assistantName' | 'dailyBriefEnabled' | 'dailyBriefTime'>
    & { importantChangesEnabled?: boolean }): AppResult<PaPreferences> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    if (!input || typeof input.assistantName !== 'string' || typeof input.dailyBriefEnabled !== 'boolean'
      || typeof input.dailyBriefTime !== 'string') {
      return { ok: false, code: 'VALIDATION', message: 'Check the Tendo AI preferences.' };
    }
    try {
      if (input.importantChangesEnabled !== undefined && typeof input.importantChangesEnabled !== 'boolean') {
        return { ok: false, code: 'VALIDATION', message: 'Choose whether important-change alerts are enabled.' };
      }
      this.database.savePaPreferences(accountId, { ...input,
        importantChangesEnabled: input.importantChangesEnabled ?? this.database.getPaPreferences(accountId).importantChangesEnabled ?? false,
        timeZone: 'Asia/Kuala_Lumpur', updatedAt: new Date().toISOString() });
      this.onLocalDataChanged(accountId);
      this.onChatsChanged(accountId);
      return this.getPreferences(accountId);
    } catch {
      return { ok: false, code: 'VALIDATION', message: 'Check the Tendo AI name and daily brief time.' };
    }
  }

  listBriefs(accountId: string): AppResult<PaBrief[]> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    return { ok: true, data: this.database.listPaBriefs(accountId) };
  }

  markBriefRead(accountId: string, date: string): AppResult<PaBrief[]> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    this.database.markPaBriefRead(accountId, date);
    this.onLocalDataChanged(accountId);
    return this.listBriefs(accountId);
  }

  markAllInboxRead(accountId: string): AppResult<{ briefs: PaBrief[]; followUps: PaFollowUp[] }> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    try {
      if (this.database.markAllPaInboxRead(accountId)) this.onLocalDataChanged(accountId);
      return { ok: true, data: { briefs: this.database.listPaBriefs(accountId),
        followUps: this.database.listPaFollowUps(accountId) } };
    } catch {
      return { ok: false, code: 'INTERNAL', message: 'Could not mark the inbox as read. Try again.' };
    }
  }

  /** Button/scheduled answers use the same validated reads as ordinary chat. */
  private async generateReadOnlyAnswer(accountId: string, key: string, question: string,
    initialContext: ReturnType<typeof buildPaContext>, initialModel: PaModelId = PA_MODEL_IDS.ordinary) {
    let context = initialContext;
    let model = initialModel;
    const tried: PaModelId[] = [];
    const seen = new Set<string>();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      if (context.calendarUnavailable) {
        const status = this.calendar?.status?.(accountId);
        if (status?.ok && status.data.health?.message) context = { ...context, calendarFailureMessage: status.data.health.message };
      }
      tried.push(model);
      try {
        if (model === PA_MODEL_IDS.fallback
          && Math.ceil(JSON.stringify(context).length / 4) > MAX_GEMMA_INPUT_TOKENS) {
          throw new PaModelError('invalid_response');
        }
        const generated = await this.generate(key, model, question, context);
        if (generated.readTool) {
          const identity = JSON.stringify(generated.readTool);
          if (seen.size >= 6 || seen.has(identity)) throw new PaModelError('invalid_response');
          seen.add(identity);
          if (generated.readTool.kind === 'calendar_list' && !context.calendarUnavailable) {
            const fresh = await this.calendar?.ensureFreshEvents(accountId, 0).catch(() => false) ?? true;
            if (!fresh) context = { ...context, calendarUnavailable: true, calendars: [], calendarEvents: [],
              changes: context.changes.filter((change) => change.entityType !== 'pa_calendar_event') };
          }
          const toolResult = runPaReadTool(this.database, accountId, generated.readTool, !context.calendarUnavailable);
          if (generated.readTool.kind === 'calendar_list'
            && /could not be refreshed|not connected/i.test(toolResult.error ?? '')) {
            context = { ...context, calendarUnavailable: true, calendars: [], calendarEvents: [],
              changes: context.changes.filter((change) => change.entityType !== 'pa_calendar_event') };
          }
          context = { ...context, toolResult, toolResults: [...(context.toolResults ?? []), toolResult] };
          continue;
        }
        const escalation = model === PA_MODEL_IDS.ordinary
          ? escalationPaModel(generated.needsEscalation, tried) : null;
        if (escalation) { model = escalation; continue; }
        const reads = context.calendarUnavailable
          ? (context.toolResults ?? []).filter((result) => result.kind !== 'calendar_list') : context.toolResults ?? [];
        const window = context.requestedWindow && context.calendarUnavailable
          ? { ...context.requestedWindow, requiredKinds: context.requestedWindow.requiredKinds
            .filter((kind) => kind !== 'calendar_list') } : context.requestedWindow;
        if (!paReadCoverageComplete(reads) || window && !paRequestedWindowCovered(reads, window)) {
          throw new PaModelError('invalid_response');
        }
        const answer = context.calendarUnavailable
          && !/Google Calendar.*(?:unavailable|could not be checked|not checked)/i.test(generated.answer)
          ? `${generated.answer}\n\n${context.calendarFailureMessage ?? 'Google Calendar could not be checked.'} This answer uses Tendo records only.` : generated.answer;
        return { ...generated, answer };
      } catch (error) {
        if (!(error instanceof PaModelError)) throw error;
        const fallback = quotaFallbackPaModel({ failedModel: model,
          failure: error.reason === 'daily_limit' ? 'daily_limit' : error.reason === 'minute_limit' ? 'minute_limit' : 'other',
          purpose: 'read_only', triedModels: tried, gemmaEnabled: this.database.getPaGemmaFallbackEnabled(),
          estimatedInputTokens: Math.ceil(JSON.stringify(context).length / 4) });
        if (!fallback) throw error;
        model = fallback;
      }
    }
    throw new PaModelError('invalid_response');
  }

  async generateScheduledBrief(accountId: string, date: string): Promise<AppResult<PaBrief>> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    const existing = this.database.getPaBrief(accountId, date);
    if (existing) return { ok: true, data: existing };
    const key = this.credentials.getApiKey();
    if (!key) return { ok: false, code: 'VALIDATION', message: 'Add a Gemini API key before scheduling daily briefs.' };
    const calendarAvailable = await this.calendar?.ensureFreshEvents(accountId, 0).catch(() => false) ?? true;
    let context = buildPaContext(this.database, accountId, null, 'courses');
    if (!calendarAvailable) context = { ...context, calendarUnavailable: true,
      calendarEvents: [], calendars: [],
      changes: context.changes.filter((change) => change.entityType !== 'pa_calendar_event') };
    try {
      let model: PaModelId = initialPaModel();
      const requestedWindow = buildPaRequestedWindow(this.database, accountId, context, 1, calendarAvailable);
      if (context.calendarEvents.length > 0 || context.changes.some((change) => change.entityType === 'pa_calendar_event')) {
        try {
          const judgment = await this.judgeCalendar(key, 'scheduled_brief', `Brief me on ${date}.`, context);
          context = selectPaCalendarContext(context, judgment, 'academic');
        } catch (error) {
          if (!(error instanceof PaModelError) || error.reason !== 'daily_limit'
            || !this.database.getPaGemmaFallbackEnabled()) throw error;
          model = PA_MODEL_IDS.fallback;
        }
      }
      context = { ...context, changes: [], responseScope: 'academic',
        requestedWindow };
      const question = `Prepare a concise daily academic briefing for ${date}. Include today's classes, near deadlines, official exams, and academically related selected Google Calendar events. Do not assume a missing record means no commitment.`;
      const generated = await this.generateReadOnlyAnswer(accountId, key, question, context, model);
      const briefText = context.calendarUnavailable && !/Google Calendar.*(?:unavailable|could not be checked|not checked)/i.test(generated.answer)
        ? `${generated.answer}\n\nGoogle Calendar could not be checked for this brief.` : generated.answer;
      const brief: PaBrief = { accountId, date, text: briefText, modelId: generated.modelId,
        generatedAt: new Date().toISOString(), readAt: null };
      this.database.savePaBrief(brief);
      this.onLocalDataChanged(accountId);
      return { ok: true, data: brief };
    } catch {
      return { ok: false, code: 'CONNECTIVITY', message: 'Tendo AI could not prepare the scheduled brief. It will try again later.' };
    }
  }

  status(): AppResult<PaStatus> {
    return { ok: true, data: {
      hasApiKey: this.credentials.hasApiKey(),
      gemmaFallbackEnabled: this.database.getPaGemmaFallbackEnabled(),
    } };
  }

  saveApiKey(value: string): AppResult<PaStatus> {
    try {
      this.credentials.saveApiKey(value);
      return this.status();
    } catch {
      return { ok: false, code: 'VALIDATION', message: 'Enter a valid Gemini API key.' };
    }
  }

  clearApiKey(): AppResult<PaStatus> {
    this.credentials.clearApiKey();
    return this.status();
  }

  setGemmaFallback(enabled: boolean): AppResult<PaStatus> {
    if (typeof enabled !== 'boolean') return { ok: false, code: 'VALIDATION', message: 'Choose whether Gemma fallback is enabled.' };
    this.database.setPaGemmaFallbackEnabled(enabled);
    return this.status();
  }

  async checkApiKey(): Promise<AppResult<{ modelId: string }>> {
    const result = await probeGeminiKey(this.credentials.getApiKey());
    if (result.ok) return { ok: true, data: { modelId: result.modelId } };
    return { ok: false, code: result.reason === 'rejected_key' || result.reason === 'missing_key' ? 'VALIDATION' : 'CONNECTIVITY', message: result.message };
  }

  private requireSelectedProfile(accountId: string): boolean {
    return typeof accountId === 'string' && accountId === this.database.getSelectedAccountId()
      && this.database.getPrivateAccount(accountId) !== null;
  }

  private profileError(): AppResult<never> {
    return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile before using Tendo AI.' };
  }

  listChats(accountId: string): AppResult<PaChatState> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    return { ok: true, data: {
      chats: this.database.listPaChats(accountId),
      selectedChatId: this.database.getSelectedPaChatId(accountId),
    } };
  }

  createChat(accountId: string): AppResult<PaChatState> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    this.database.setSelectedPaChat(accountId, null);
    return this.listChats(accountId);
  }

  selectChat(accountId: string, chatId: string): AppResult<PaChatState> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    try {
      this.database.setSelectedPaChat(accountId, chatId);
      return this.listChats(accountId);
    } catch {
      return { ok: false, code: 'VALIDATION', message: 'This chat is not available for the selected Profile.' };
    }
  }

  deleteChat(accountId: string, chatId: string): AppResult<PaChatState> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    if (this.database.listPaSchedulePlans(accountId, chatId).some((plan) => plan.approvedAt
      && ['queued', 'running', 'paused'].includes(plan.state))) {
      return { ok: false, code: 'VALIDATION', message: 'Finish the Schedule Plan or pause and discard its remaining work before deleting this chat. Completed records will not be undone.' };
    }
    if (!this.database.deletePaChat(accountId, chatId)) {
      return { ok: false, code: 'VALIDATION', message: 'This chat is not available for the selected Profile.' };
    }
    this.onLocalDataChanged(accountId);
    return this.listChats(accountId);
  }

  listMessages(accountId: string, chatId: string): AppResult<PaMessage[]> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    if (!this.database.getPaChat(accountId, chatId)) {
      return { ok: false, code: 'VALIDATION', message: 'This chat is not available for the selected Profile.' };
    }
    return { ok: true, data: this.database.listPaMessages(accountId, chatId) };
  }

  async planStudy(accountId: string, chatId: string, plannerItemId: string, durationMinutes: number,
    options: { occupied?: PaBusyInterval[]; diversify?: boolean; skipExplanation?: boolean;
      window?: PaStudyWindow } = {}): Promise<AppResult<PaStudyPlan>> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    const item = this.database.getPlannerItem(accountId, plannerItemId);
    if (!item || ['submitted', 'graded'].includes(item.status)) {
      return { ok: false, code: 'VALIDATION', message: 'Choose an unfinished Planner item in the current semester.' };
    }
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 240) {
      return { ok: false, code: 'VALIDATION', message: 'Choose a study session from 15 minutes to four hours.' };
    }
    const key = this.credentials.getApiKey();
    if (!key) return { ok: false, code: 'VALIDATION', message: 'Add a Gemini API key in General settings first.' };
    if (this.calendar && !(await this.calendar.ensureFreshEvents(accountId, 0))) {
      return { ok: false, code: 'CONNECTIVITY', message: 'Google Calendar could not refresh. Retry before choosing a free study time.' };
    }
    const context = buildPaContext(this.database, accountId, chatId, 'planner');
    const dueTime = item.dueTime || '23:59';
    const deadline = new Date(`${item.dueDate}T${/^\d{2}:\d{2}$/.test(dueTime) ? `${dueTime}:00` : dueTime}+08:00`);
    if (!Number.isFinite(deadline.valueOf()) || deadline.valueOf() <= Date.now()) {
      return { ok: false, code: 'VALIDATION', message: 'Choose a Planner item with a future deadline.' };
    }
    const window = paStudyWindowSchema.safeParse(options.window ?? {});
    if (!window.success) return { ok: false, code: 'VALIDATION', message: 'The requested study-time window is invalid. Clarify the dates and hours.' };
    const searchStart = new Date(Math.max(Date.now(), window.data.from ? Date.parse(window.data.from) : Date.now()));
    const searchEnd = new Date(Math.min(deadline.valueOf(), Date.now() + 14 * 86_400_000,
      window.data.to ? Date.parse(window.data.to) : Infinity));
    if (searchStart.valueOf() >= searchEnd.valueOf()) return { ok: false, code: 'VALIDATION',
      message: 'That window has no future time before the deadline within the next 14 days. Choose a nearer date.' };
    const horizon = searchEnd.toISOString();
    const selectedCalendars = new Set(this.database.getPaGoogleConnection(accountId)
      ? this.database.listPaGoogleCalendars(accountId).filter((calendar) => calendar.selected).map((calendar) => calendar.id) : []);
    const calendarEvents = this.database.listPaGoogleEvents(accountId, new Date().toISOString(), horizon)
      .filter((event) => selectedCalendars.has(event.calendarId));
    const timeDecisions = new Map<string, 'busy' | 'reminder' | 'uncertain'>();
    const undecided: PaGoogleEvent[] = [];
    for (const event of calendarEvents) {
      const identity = `${event.calendarId}\0${event.id}`;
      const remembered = this.database.getPaCalendarTimeDecision(accountId, event);
      if (remembered) timeDecisions.set(identity, remembered);
      else if (event.transparency === 'transparent') timeDecisions.set(identity, 'reminder');
      else undecided.push(event);
    }
    try {
      for (let start = 0; start < undecided.length; start += 24) {
        const batch = undecided.slice(start, start + 24);
        const packet = { ...context, changes: [], calendarEvents: batch.map((event) => ({
          id: event.id, calendarId: event.calendarId, summary: event.summary,
          description: event.description?.slice(0, 400) ?? null, location: event.location,
          startsAt: event.startsAt, endsAt: event.endsAt, transparency: event.transparency ?? null,
        })) };
        const judgment = await this.judgeCalendar(key, 'planning', `Find study time for ${item.title}`, packet);
        judgment.events.forEach((decision, index) => {
          const event = batch[index];
          timeDecisions.set(`${event.calendarId}\0${event.id}`, decision.time);
        });
      }
    } catch {
      return { ok: false, code: 'CONNECTIVITY', message: 'Tendo AI could not check which Calendar entries occupy time. Try again shortly.' };
    }
    const uncertainEvents = calendarEvents.filter((event) => timeDecisions.get(`${event.calendarId}\0${event.id}`) === 'uncertain');
    const intervals: PaBusyInterval[] = [
      ...this.revisionOccupiedIntervals(accountId),
      ...calendarEvents.filter((event) => timeDecisions.get(`${event.calendarId}\0${event.id}`) === 'busy')
        .map((event) => ({ startsAt: event.startsAt, endsAt: event.endsAt, source: 'calendar' as const })),
      ...(options.occupied ?? []),
    ];
    const possible = suggestPaStudySlots(new Date(), searchEnd, durationMinutes, intervals,
      { maximum: 500, workStart: window.data.workStart, workEnd: window.data.workEnd, notBefore: searchStart });
    const overlapsUncertain = (slot: { startsAt: string; endsAt: string }, event: PaGoogleEvent) =>
      Date.parse(slot.startsAt) < Date.parse(event.endsAt) + 15 * 60_000
      && Date.parse(slot.endsAt) > Date.parse(event.startsAt) - 15 * 60_000;
    const clearSlots = possible.filter((slot) => !uncertainEvents.some((event) => overlapsUncertain(slot, event)));
    const slots = options.diversify
      ? clearSlots.filter((slot, index, all) => all.findIndex((candidate) => malaysiaDate.format(new Date(candidate.startsAt))
        === malaysiaDate.format(new Date(slot.startsAt))) === index).slice(0, 4)
      : clearSlots.slice(0, 3);
    if (slots.length === 0 && possible.length > 0 && uncertainEvents.length > 0) {
      const event = uncertainEvents.find((candidate) => overlapsUncertain(possible[0], candidate));
      if (event) return { ok: true, data: { plannerItemId, title: item.title,
        explanation: 'Does this Calendar entry take up your time? I will remember your answer for this event.',
        modelId: PA_MODEL_IDS.ordinary, slots: [],
        clarification: { calendarId: event.calendarId, eventId: event.id, summary: event.summary,
          startsAt: event.startsAt, endsAt: event.endsAt } } };
    }
    if (slots.length === 0) return { ok: false, code: 'VALIDATION', message: 'No free study slot fits the requested hours before this deadline in the next 14 days. Would you like a shorter session or a different time window?' };
    if (options.skipExplanation) return { ok: true, data: { plannerItemId, title: item.title,
      explanation: 'These times avoid known classes, exams, and busy Calendar events.',
      modelId: 'Tendo local', slots: slots.map(({ startsAt, endsAt }) => ({ startsAt, endsAt })) } };
    try {
      const planningContext = { ...context, changes: [], calendarEvents: context.calendarEvents.filter((event) =>
        timeDecisions.get(`${event.calendarId}\0${event.id}`) === 'busy') };
      const question = `For the Planner item ${JSON.stringify(item.title)}, explain briefly why these Tendo-verified free slots are useful. Do not state any dates or times; Tendo shows the exact slots separately. The candidate slots are ${JSON.stringify(slots)}. Do not claim an event was created.`;
      const generated = await this.generateReadOnlyAnswer(accountId, key, question, planningContext);
      return { ok: true, data: { plannerItemId, title: item.title, explanation: generated.answer, modelId: generated.modelId,
        slots: slots.map(({ startsAt, endsAt }) => ({ startsAt, endsAt })) } };
    } catch (error) {
      return { ok: false, code: 'CONNECTIVITY', message: error instanceof PaModelError && error.reason === 'daily_limit'
        ? 'The available free models are out of daily requests. Try again when the quota returns.'
        : 'Tendo AI could not explain these study options right now. Try again shortly.' };
    }
  }

  private async prepareRevisionBatch(accountId: string, chatId: string, prompt: string,
    draft?: PaRevisionIntent): Promise<AppResult<{
    batch: PaRevisionBatch | null; clarification: string | null; timeQuestion: PaCalendarTimeQuestion | null;
  }>> {
    const key = this.credentials.getApiKey();
    if (!key) return { ok: false, code: 'VALIDATION', message: 'Add a Gemini API key first.' };
    const now = new Date();
    const exams = this.database.listPlannerItems(accountId).filter((item) => item.type === 'final_exam'
      && ['planned', 'started'].includes(item.status)
      && Date.parse(`${item.dueDate}T${item.dueTime ?? '23:59'}:00+08:00`) > now.valueOf());
    if (exams.length === 0) return { ok: false, code: 'VALIDATION',
      message: 'No upcoming Final Exam Planner items are available to link revision sessions.' };
    let intent;
    try { intent = draft ?? await this.interpretRevision(key, prompt, exams,
      withPaPreferenceContext(fetch, paMemoryContext(this.database, accountId))); }
    catch { return { ok: false, code: 'CONNECTIVITY', message: 'Tendo AI could not interpret the revision request. Try again.' }; }
    if (intent.clarification.trim()) return { ok: true, data: { batch: null, clarification: intent.clarification.trim(), timeQuestion: null } };
    const occupied: PaBusyInterval[] = [];
    const items: PaRevisionBatch['items'] = [];
    for (const examId of intent.examPlannerIds) {
      const exam = exams.find((item) => item.id === examId);
      if (!exam) return { ok: false, code: 'VALIDATION', message: 'An exam in that request is no longer available.' };
      const plan = await this.planStudy(accountId, chatId, exam.id, intent.durationMinutes,
        { occupied, diversify: true, skipExplanation: true, window: intent.window });
      if (!plan.ok) return plan;
      if (plan.data.clarification) return { ok: true, data: { batch: null,
        clarification: `Does "${plan.data.clarification.summary}" take up your time? I can continue the plan after you answer.`,
        timeQuestion: plan.data.clarification } };
      if (plan.data.slots.length < intent.sessionsPerExam) return { ok: false, code: 'VALIDATION',
        message: `I could not fit ${intent.sessionsPerExam} separate revision days before ${exam.title}. Ask for fewer or shorter sessions.` };
      for (const [index, slot] of plan.data.slots.slice(0, intent.sessionsPerExam).entries()) {
        occupied.push({ startsAt: slot.startsAt, endsAt: slot.endsAt, source: 'calendar' });
        const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur',
          year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        }).formatToParts(new Date(slot.startsAt));
        const field = (name: string) => parts.find((part) => part.type === name)?.value ?? '';
        const id = randomUUID();
        const plannerItem: PlannerItem = {
          id, accountId, type: 'study_session', title: `Revision: ${exam.title} · session ${index + 1}`.slice(0, 160),
          courseCode: exam.courseCode, dueDate: `${field('year')}-${field('month')}-${field('day')}`,
          dueTime: `${field('hour')}:${field('minute')}`, priority: 'medium', status: 'planned',
          notes: '', link: null, submissionUrl: null, attachmentPaths: [],
          revisionForPlannerItemId: exam.id, studyDurationMinutes: intent.durationMinutes,
          remindersEnabled: false, reminders: [], notificationText: null,
          createdAt: now.toISOString(), updatedAt: now.toISOString(),
        };
        items.push({ id, examPlannerItemId: exam.id, examTitle: exam.title,
          examUpdatedAt: exam.updatedAt, plannerItem, selected: true, copyToCalendar: false,
          calendarId: null, plannerState: 'pending', calendarState: 'skipped',
          calendarProposalId: null, error: null });
      }
    }
    const batch: PaRevisionBatch = { id: randomUUID(), accountId, chatId, prompt,
      createdAt: now.toISOString(), state: 'pending', items };
    this.database.savePaRevisionBatch(batch);
    return { ok: true, data: { batch, clarification: null, timeQuestion: null } };
  }

  async answerCalendarTime(accountId: string, question: PaCalendarTimeQuestion,
    decision: 'busy' | 'reminder'): Promise<AppResult<null>> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    if (!['busy', 'reminder'].includes(decision)) {
      return { ok: false, code: 'VALIDATION', message: 'Choose whether this event takes up time.' };
    }
    if (!question || typeof question.calendarId !== 'string' || typeof question.eventId !== 'string') {
      return { ok: false, code: 'VALIDATION', message: 'This Calendar question is no longer available.' };
    }
    if (this.calendar && !(await this.calendar.ensureFreshEvents(accountId, 0))) {
      return { ok: false, code: 'CONNECTIVITY', message: 'Refresh Google Calendar before answering about this event.' };
    }
    const selected = this.database.listPaGoogleCalendars(accountId)
      .some((calendar) => calendar.id === question.calendarId && calendar.selected);
    const event = selected ? this.database.listPaGoogleEvents(accountId, '1900-01-01T00:00:00Z', '2100-01-01T00:00:00Z')
      .find((candidate) => candidate.calendarId === question.calendarId && candidate.id === question.eventId) : null;
    if (!event) return { ok: false, code: 'VALIDATION', message: 'This Calendar event is no longer available. Find study time again.' };
    if (event.summary !== question.summary || Date.parse(event.startsAt) !== Date.parse(question.startsAt)
      || Date.parse(event.endsAt) !== Date.parse(question.endsAt)) {
      return { ok: false, code: 'VALIDATION', message: 'This Calendar event changed. Find study time again before answering.' };
    }
    this.database.savePaCalendarTimeDecision(accountId, event, decision);
    this.onLocalDataChanged(accountId);
    return { ok: true, data: null };
  }

  async proposeCalendarAction(accountId: string, chatId: string,
    draft: Parameters<PaCalendarActions['propose']>[2]): ReturnType<PaCalendarActions['propose']> {
    if (!this.requireSelectedProfile(accountId) || !this.database.getPaChat(accountId, chatId)) return this.profileError();
    if (!this.actions) return { ok: false, code: 'VALIDATION', message: 'Google Calendar changes are unavailable.' };
    const result = await this.actions.propose(accountId, chatId, draft);
    if (result.ok && result.data.kind !== 'time_clarification') {
      const reply = this.database.addPaMessage(accountId, chatId, 'assistant',
        `Google Calendar ${result.data.kind === 'create' ? 'creation' : result.data.kind === 'delete' ? 'deletion' : 'move'} ready for review. Nothing has been saved yet.`, 'Tendo local');
      this.database.anchorPaAction(accountId, chatId, reply.id, 'calendarProposal', result.data.id);
    }
    return result;
  }

  async sendMessage(accountId: string, chatId: string | null, text: string, page: PaPage,
    options: { retryLast?: boolean; onProgress?: (phase: PaTurnProgress['phase'], text: string, delta?: string) => void } = {}): Promise<AppResult<PaSendResult>> {
    if (this.inFlightMessages.has(accountId)) {
      return { ok: false, code: 'VALIDATION', message: 'Wait for the current Tendo AI response to finish.' };
    }
    this.inFlightMessages.add(accountId);
    const controller = new AbortController();
    this.activeMessageControllers.set(accountId, controller);
    try {
      const result = await this.sendMessageInner(accountId, chatId, text, page,
        { ...options, signal: controller.signal });
      if (controller.signal.aborted) return { ok: false, code: 'VALIDATION',
        message: 'Tendo AI stopped this request. Retry the message when you are ready.' };
      if (result.ok) {
        const reply = result.data.messages.at(-1);
        if (reply?.role === 'assistant') {
          const actions: Array<[PaActionRef['kind'], string | undefined]> = [
            ['revisionBatch', result.data.revisionBatchId], ['plannerBatch', result.data.plannerBatchId],
            ['marksBatch', result.data.marksBatchId], ['marksPlanProposal', result.data.marksPlanProposalId],
            ['attachmentRequest', result.data.attachmentRequestId], ['followUpProposal', result.data.followUpProposalId],
            ['gradeSettingsProposal', result.data.gradeSettingsProposalId], ['resultLabelProposal', result.data.resultLabelProposalId],
            ['notificationBatch', result.data.notificationBatchId], ['semesterProposal', result.data.semesterProposalId],
            ['calendarProposal', result.data.calendarProposalId],
          ];
          for (const [kind, id] of actions) if (id) this.database.anchorPaAction(accountId, result.data.chatId, reply.id, kind, id);
          result.data.messages = this.database.listPaMessages(accountId, result.data.chatId);
        }
      }
      return result;
    }
    catch (error) {
      if (controller.signal.aborted) return { ok: false, code: 'VALIDATION',
        message: 'Tendo AI stopped this request. Retry the message when you are ready.' };
      throw error;
    } finally {
      this.activeMessageControllers.delete(accountId);
      this.inFlightMessages.delete(accountId);
    }
  }

  stopMessage(accountId: string): AppResult<null> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    const controller = this.activeMessageControllers.get(accountId);
    if (!controller) return { ok: false, code: 'VALIDATION', message: 'No Tendo AI request is running.' };
    controller.abort();
    return { ok: true, data: null };
  }

  private async prepareRevisionCorrection(accountId: string, chatId: string, oldId: string,
    correction: string, key: string, draft?: PaRevisionCorrectionIntent): Promise<PaToolPreparation> {
    const oldBatch = this.database.getPaRevisionBatch(accountId, oldId);
    if (!oldBatch || oldBatch.chatId !== chatId || oldBatch.state !== 'pending') {
      return { summary: 'That revision plan is no longer pending. Ask for a fresh plan.' };
    }
    const calendars = this.database.listPaGoogleCalendars(accountId).filter((item) => item.selected)
      .map((item) => ({ id: item.id, name: item.name, writable: ['owner', 'writer'].includes(item.accessRole) }));
    const intent = draft ?? await this.interpretRevisionCorrection(key, correction, oldBatch, calendars,
      withPaPreferenceContext(fetch, paMemoryContext(this.database, accountId)));
    if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
    if (intent.items.length !== oldBatch.items.length
      || new Set(intent.items.map((item) => item.itemId)).size !== oldBatch.items.length
      || !intent.items.some((item) => item.selected)) {
      return { summary: 'I need one complete corrected plan with at least one selected session.' };
    }
    const now = new Date().toISOString();
    const items = oldBatch.items.map((oldItem) => {
      const edit = intent.items.find((item) => item.itemId === oldItem.id);
      if (!edit) return null;
      const parent = this.database.getPlannerItem(accountId, oldItem.examPlannerItemId);
      if (!parent || parent.updatedAt !== oldItem.examUpdatedAt) return null;
      const id = randomUUID();
      const copyToCalendar = edit.selected && edit.copyToCalendar;
      return { ...oldItem, id, plannerItem: { ...oldItem.plannerItem, id,
        title: edit.title, dueDate: edit.dueDate, dueTime: edit.dueTime,
        studyDurationMinutes: edit.durationMinutes, createdAt: now, updatedAt: now },
      selected: edit.selected, copyToCalendar, calendarId: copyToCalendar ? edit.calendarId : null,
      plannerState: 'pending' as const, calendarState: copyToCalendar ? 'pending' as const : 'skipped' as const,
      calendarProposalId: null, error: null };
    });
    if (items.some((item) => !item)) {
      return { summary: 'An exam or session in the earlier plan changed. Ask for a fresh revision plan.' };
    }
    const replacement: PaRevisionBatch = { ...oldBatch, id: randomUUID(), prompt: correction,
      createdAt: now, state: 'pending', supersededBy: undefined,
      items: items as PaRevisionBatch['items'] };
    this.database.savePaRevisionBatch(replacement);
    for (const [index, item] of replacement.items.entries()) {
      const edit = intent.items.find((candidate) => candidate.itemId === oldBatch.items[index].id)!;
      const checked = this.updateRevisionBatch(accountId, replacement.id, item.id, {
        selected: edit.selected, copyToCalendar: edit.copyToCalendar,
        calendarId: edit.copyToCalendar ? edit.calendarId : null,
        title: edit.title, dueDate: edit.dueDate, dueTime: edit.dueTime,
        studyDurationMinutes: edit.durationMinutes,
      });
      if (!checked.ok) {
        const invalid = this.database.getPaRevisionBatch(accountId, replacement.id);
        if (invalid?.state === 'pending') this.database.savePaRevisionBatch({ ...invalid, state: 'dismissed' });
        return { summary: `The earlier plan is still available. The corrected session could not be reviewed: ${checked.message}` };
      }
    }
    return { summary: `${replacement.items.length} corrected Revision Sessions are ready for review. Nothing was saved.`,
      ref: { kind: 'revisionBatch', id: replacement.id } };
  }

  private async prepareRoutedTool(name: PaToolName, accountId: string, chatId: string,
    prompt: string, key: string, revisesActionId?: string, correctionText?: string,
    readResults: PaReadToolResult[] = [], drafts?: PaToolRouting['drafts'], request: typeof fetch = fetch,
    onProgress: (message: string) => void = () => {}): Promise<PaToolPreparation> {
    const preferenceRequest = withPaPreferenceContext(request, paMemoryContext(this.database, accountId));
    const inspected = (kinds: PaReadToolResult['kind'][], sourceKind: PaSourceRef['kind']) => {
      const reads = readResults.filter((result) => kinds.includes(result.kind));
      const ids = new Set(reads.flatMap((result) => result.sources ?? [])
        .filter((source) => source.kind === sourceKind).map((source) => source.id));
      return { requested: reads.length > 0, ids };
    };
    const inspectedVersion = (sourceKind: 'planner' | 'marks', id: string) => {
      for (const result of [...readResults].reverse()) {
        if (!result.found || !result.kind.startsWith(`${sourceKind}_`) || !result.record) continue;
        const items = Array.isArray(result.record.items) ? result.record.items as Array<Record<string, unknown>>
          : [result.record];
        const record = items.find((item) => item.id === id);
        if (record && typeof record.updatedAt === 'string') return record.updatedAt;
      }
      return null;
    };
    const latestRead = (kind: PaReadToolResult['kind']) => [...readResults].reverse()
      .find((result) => result.kind === kind && result.found)?.record;
    const readItems = (kind: PaReadToolResult['kind']) => readResults.filter((result) => result.kind === kind && result.found)
      .flatMap((result) => Array.isArray(result.record?.items) ? result.record.items as Array<Record<string, unknown>> : []);
    if (name === 'prepare_schedule_plan') {
      if (!this.plannerService) return { summary: 'Scheduling is unavailable on this device.' };
      const direct = paScheduleIntentSchema.safeParse(drafts?.schedule);
      const context = buildPaContext(this.database, accountId, chatId, 'planner', prompt);
      let intent = direct.success ? direct.data : await generatePaScheduleIntent(key, prompt, context, preferenceRequest);
      if (intent.clarification || intent.mode === 'clarify') return { summary: intent.clarification || 'Recurring at fixed times or flexible individual sessions?' };
      if (intent.calendar && !intent.calendarId) {
        const writable = context.calendars.filter((calendar) => calendar.writable);
        if (writable.length !== 1) return { summary: 'Which selected writable Google Calendar should receive this plan?' };
        intent = { ...intent, calendarId: writable[0].id };
      }
      try {
        const clarificationContext = this.database.listPaMessages(accountId, chatId).slice(-6)
          .map((message) => `${message.role}: ${message.text.slice(0, 600)}`).join('\n');
        const plan = await this.schedules().prepare(accountId, chatId,
          `${prompt}\nRecent clarification context:\n${clarificationContext}`, intent, onProgress);
        return { summary: `${plan.sessions.length} ${intent.mode === 'recurring' ? 'fixed recurring' : 'flexible'} sessions ready for review`
          + ` from ${intent.startDate} through ${intent.endDate}. ${plan.jobs.length} Google Calendar ${intent.mode === 'recurring' ? 'series' : 'events'} planned. Nothing has been saved.`,
          ref: { kind: 'schedulePlan', id: plan.id } };
      } catch (error) { return { summary: error instanceof Error ? error.message : 'Could not prepare the complete planning window.' }; }
    }
    if (name === 'find_study_time') {
      const scope = inspected(['planner_list', 'planner_detail'], 'planner');
      const candidates = this.database.listPlannerItems(accountId).filter((item) =>
        !['submitted', 'graded'].includes(item.status) && (!scope.requested || scope.ids.has(item.id)));
      const direct = paStudyIntentSchema.safeParse(drafts?.study);
      const intent = direct.success ? direct.data : await generatePaStudyIntent(key, prompt, candidates, preferenceRequest);
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      const item = candidates.find((candidate) => candidate.id === intent.plannerItemId);
      if (!item) return { summary: 'Which unfinished Planner item should I find study time for?' };
      if (scope.requested && inspectedVersion('planner', item.id) !== item.updatedAt) {
        return { summary: 'That Planner item changed after I checked it. Ask again for fresh study options.' };
      }
      const planned = await this.planStudy(accountId, chatId, item.id, intent.durationMinutes,
        { window: intent.window, skipExplanation: true });
      if (!planned.ok) return { summary: planned.message };
      if (planned.data.clarification) return { summary: planned.data.explanation,
        revisionTimeQuestion: planned.data.clarification };
      const when = (value: string) => new Intl.DateTimeFormat('en-MY', { timeZone: 'Asia/Kuala_Lumpur',
        dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' }).format(new Date(value));
      const hasCalendar = this.database.getPaGoogleConnection(accountId)
        && this.database.listPaGoogleCalendars(accountId).some((calendar) => calendar.selected);
      return { summary: `Available ${intent.durationMinutes}-minute study options for ${item.title}:\n`
        + planned.data.slots.map((slot, index) => `${index + 1}. ${when(slot.startsAt)} to ${when(slot.endsAt)} MYT`).join('\n')
        + '\nThese are alternatives, not sessions saved together. They avoid known classes, exams and Planner study sessions.'
        + (hasCalendar ? ' Selected Google Calendar commitments were freshly checked.'
          : ' Google Calendar is not connected or no calendars are selected; these options use Tendo records only.')
        + ' Nothing has been created. Reply with your choice and ask to add it to Google Calendar if wanted.',
        sources: [{ kind: 'planner', id: item.id, label: item.title }] };
    }
    if (name === 'prepare_planner_change') {
      if (!this.plannerService) return { summary: 'Planner changes are unavailable on this device.' };
      const planner = this.database.listPlannerItems(accountId);
      const scope = inspected(['planner_list', 'planner_detail'], 'planner');
      if (scope.requested && !scope.ids.size) return { summary: 'I could not inspect a matching Planner item. Name it more precisely and try again.' };
      const candidates = scope.requested ? planner.filter((item) => scope.ids.has(item.id)) : planner;
      const direct = paPlannerIntentSchema.safeParse(drafts?.planner);
      const canUseDirect = direct.success && (Boolean(direct.data.clarification)
        || direct.data.actions.every((action) => action.kind === 'create') || scope.requested);
      const intent = canUseDirect ? direct.data : await this.interpretPlanner(key, prompt, candidates,
        this.database.listPaMessages(accountId, chatId).slice(-7, -1), preferenceRequest,
        buildPaChatRecall(this.database, accountId, chatId, prompt));
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      if (!intent.actions.length) return { summary: 'I could not identify a Planner change to prepare. Which item and change do you mean?' };
      if (intent.actions.some((action) => action.kind !== 'create'
        && !candidates.some((item) => item.id === action.targetId))) {
        return { summary: 'The proposed target was not among the Planner records checked for this request. Name the item and try again.' };
      }
      if (canUseDirect && intent.actions.some((action) => action.kind !== 'create'
        && inspectedVersion('planner', action.targetId) !== candidates.find((item) => item.id === action.targetId)?.updatedAt)) {
        return { summary: 'A Planner item changed after I checked it. Ask again so I can prepare a fresh preview.' };
      }
      try {
        const semesterId = this.database.getCurrentSemester(accountId)?.id;
        if (!semesterId) throw new Error('The active semester is unavailable.');
        const batch = buildPaPlannerBatch(accountId, chatId, semesterId, prompt, intent, planner);
        this.database.savePaPlannerBatch(batch);
        return { summary: `${batch.items.length} Planner change${batch.items.length === 1 ? '' : 's'} ready for review.`,
          ref: { kind: 'plannerBatch', id: batch.id } };
      } catch (error) { return { summary: error instanceof Error ? error.message : 'Could not prepare the Planner change.' }; }
    }
    if (name === 'prepare_marks_change') {
      if (!this.plannerService?.saveGradeCourse) return { summary: 'Marks changes are unavailable on this device.' };
      const courses = this.database.listGradeCourses(accountId);
      if (!courses.length) return { summary: 'Add a course plan in Marks first, then I can prepare this change.' };
      const scope = inspected(['marks_list', 'marks_detail'], 'marks');
      if (scope.requested && !scope.ids.size) return { summary: 'I could not inspect a matching Marks plan. Name the course more precisely and try again.' };
      const candidates = scope.requested ? courses.filter((item) => scope.ids.has(item.id)) : courses;
      const direct = paMarksIntentSchema.safeParse(drafts?.marks);
      const canUseDirect = direct.success && Boolean(scope.requested || direct.data.clarification);
      const intent = canUseDirect
        ? direct.data : await this.interpretMarks(key, prompt, candidates,
        this.database.listPaMessages(accountId, chatId).slice(-7, -1), preferenceRequest,
        buildPaChatRecall(this.database, accountId, chatId, prompt));
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      if (!intent.actions.length) return { summary: 'I could not identify a Marks change to prepare. Which course and value do you mean?' };
      if (intent.actions.some((action) => !candidates.some((item) => item.id === action.courseId))) {
        return { summary: 'The proposed course was not among the Marks plans checked for this request. Name the course and try again.' };
      }
      if (canUseDirect && intent.actions.some((action) => inspectedVersion('marks', action.courseId)
        !== candidates.find((item) => item.id === action.courseId)?.updatedAt)) {
        return { summary: 'A Marks plan changed after I checked it. Ask again so I can prepare a fresh preview.' };
      }
      try {
        const semesterId = this.database.getCurrentSemester(accountId)?.id;
        if (!semesterId) throw new Error('The active semester is unavailable.');
        const batch = buildPaMarksBatch(accountId, chatId, semesterId, prompt, intent, courses);
        this.database.savePaMarksBatch(batch);
        return { summary: `${batch.items.length} Marks course plan${batch.items.length === 1 ? '' : 's'} ready for review.`,
          ref: { kind: 'marksBatch', id: batch.id } };
      } catch (error) { return { summary: error instanceof Error ? error.message : 'Could not prepare the Marks change.' }; }
    }
    if (name === 'prepare_follow_up') {
      const planner = this.database.listPlannerItems(accountId);
      const exams = this.database.getExamTimetable(accountId).records;
      const direct = paFollowUpIntentSchema.safeParse(drafts?.followUp);
      const inspectedCourseCodes = new Set(readResults.filter((result) => result.found
        && ['exam_list', 'planner_list', 'planner_detail'].includes(result.kind)).flatMap((result) => {
        const record = result.record;
        return Array.isArray(record?.items) ? record.items as Array<Record<string, unknown>> : record ? [record] : [];
      }).flatMap((record) => typeof record.courseCode === 'string' ? [record.courseCode.toUpperCase()] : []));
      const useDirect = direct.success && (['time', 'clarify'].includes(direct.data.condition)
        || inspectedCourseCodes.has(direct.data.courseCode.toUpperCase()));
      const intent = useDirect ? direct.data : await this.interpretFollowUp(key, prompt, planner, exams, preferenceRequest,
        this.database.listPaMessages(accountId, chatId).slice(-7, -1),
        buildPaChatRecall(this.database, accountId, chatId, prompt));
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      if (intent.condition === 'clarify') return { summary: 'What should I remind you about?' };
      const now = new Date();
      const dueAt = intent.condition === 'time' ? intent.dueAt.trim() : null;
      const courseCode = intent.condition === 'time' ? null : intent.courseCode.trim().toUpperCase();
      const listedCourse = courseCode && (planner.some((item) => item.type === 'final_exam'
        && item.courseCode?.toUpperCase() === courseCode)
        || exams.some((exam) => exam.courseCode.toUpperCase() === courseCode));
      const due = dueAt ? Date.parse(dueAt) : NaN;
      if (!intent.text.trim() || /^(?:follow.?up|check.?in|remind(?:er| me)?)\.?$/i.test(intent.text.trim())) return { summary: 'What should I remind you about?' };
      if (intent.text.length > 300 || intent.condition === 'time' && (!/([+-]\d{2}:\d{2}|Z)$/.test(dueAt ?? '')
        || !Number.isFinite(due) || due <= now.valueOf() + 60_000 || due > now.valueOf() + 366 * 86_400_000)
        || intent.condition !== 'time' && !listedCourse) {
        return { summary: 'I need a clear future time or an exact Final Exam course to save that follow-up.' };
      }
      const currentExam = exams.find((exam) => exam.courseCode.toUpperCase() === courseCode);
      const alreadyReleased = currentExam && (intent.condition === 'exam_venue' && Boolean(currentExam.venue)
        || intent.condition === 'exam_seating' && Boolean(currentExam.seatingRange)
        || intent.condition === 'exam_index' && Boolean(currentExam.candidateIndex));
      if (alreadyReleased) return { summary: `${courseCode} already has that exam detail. Check the official exam record.` };
      const followUp: PaFollowUp = { id: randomUUID(), accountId, text: intent.text.trim(),
        condition: intent.condition, dueAt, courseCode, state: 'pending', createdAt: now.toISOString(),
        updatedAt: now.toISOString(), deliveredAt: null, readAt: null };
      this.database.savePaFollowUp(followUp);
      this.onLocalDataChanged(accountId);
      const trigger = dueAt ? new Intl.DateTimeFormat('en-MY', { timeZone: 'Asia/Kuala_Lumpur',
        dateStyle: 'medium', timeStyle: 'short' }).format(new Date(dueAt)) : `when ${courseCode} exam details arrive`;
      return { summary: `Follow-up saved: ${followUp.text}. ${trigger}. You can cancel it from chat or the PA inbox.`,
        followUpsChanged: true };
    }
    if (name === 'cancel_follow_up') {
      const pending = this.database.listPaFollowUps(accountId, 40).filter((item) => item.state === 'pending');
      if (!pending.length) return { summary: 'There are no pending PA follow-ups to cancel.' };
      const direct = paFollowUpCancelIntentSchema.safeParse(drafts?.cancelFollowUp);
      const inspectedFollowUps = readItems('followup_list');
      const useDirect = direct.success && (direct.data.clarification
        || inspectedFollowUps.some((item) => item.id === direct.data.followUpId));
      const intent = useDirect ? direct.data : await this.interpretFollowUpCancel(key, prompt, pending,
        this.database.listPaMessages(accountId, chatId).slice(-7, -1), preferenceRequest);
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      const selected = pending.find((item) => item.id === intent.followUpId);
      if (!selected) return { summary: 'Which pending PA follow-up should I cancel?' };
      if (useDirect && !inspectedFollowUps.some((item) => item.id === selected.id && item.updatedAt === selected.updatedAt)) {
        return { summary: 'That follow-up changed after I checked it. Ask again so I can confirm the current reminder.' };
      }
      const result = this.dismissFollowUp(accountId, selected.id);
      if (!result.ok) return { summary: result.message };
      return { summary: `Cancelled the PA follow-up: ${selected.text}.`, followUpsChanged: true };
    }
    if (name === 'prepare_revision_plan') {
      if (!this.plannerService) return { summary: 'Revision planning is unavailable on this device.' };
      if (revisesActionId) {
        const correction = paRevisionCorrectionIntentSchema.safeParse(drafts?.revisionCorrection);
        return this.prepareRevisionCorrection(accountId, chatId, revisesActionId,
          correctionText ?? prompt, key, correction.success ? correction.data : undefined);
      }
      const direct = paRevisionIntentSchema.safeParse(drafts?.revision);
      const scope = inspected(['planner_list', 'planner_detail'], 'planner');
      let draft: PaRevisionIntent | undefined;
      if (direct.success && (direct.data.clarification || scope.requested)) {
        if (direct.data.examPlannerIds.some((id) => !scope.ids.has(id)
          || inspectedVersion('planner', id) !== this.database.getPlannerItem(accountId, id)?.updatedAt)) {
          return { summary: 'A Final Exam target was not checked or changed after I read it. Ask again for a fresh revision plan.' };
        }
        draft = direct.data;
      }
      const prepared = await this.prepareRevisionBatch(accountId, chatId, prompt, draft);
      if (!prepared.ok) return { summary: prepared.message };
      if (prepared.data.clarification) return { summary: prepared.data.clarification,
        revisionTimeQuestion: prepared.data.timeQuestion ?? undefined };
      const batch = prepared.data.batch;
      if (!batch) return { summary: 'I could not prepare those Revision Sessions.' };
      return { summary: `${batch.items.length} Revision Sessions ready for review.`,
        ref: { kind: 'revisionBatch', id: batch.id } };
    }
    if (name === 'prepare_calendar_change') {
      if (!this.actions) return { summary: 'Google Calendar changes are unavailable on this device.' };
      const refreshed = await this.calendar?.ensureFreshEvents(accountId, 0).catch(() => false) ?? true;
      if (!refreshed) return { summary: 'Google Calendar could not be refreshed. I cannot prepare that change from old event data.' };
      let context = buildPaContext(this.database, accountId, chatId, 'planner', prompt);
      const calendarReads = readResults.filter((result) => result.kind === 'calendar_list');
      if (calendarReads.length) {
        if (calendarReads.some((result) => !result.found)) {
          return { summary: 'Google Calendar could not be inspected for that request. Try again when it is available.' };
        }
        const permitted = new Set(calendarReads.flatMap((result) => result.sources ?? [])
          .filter((source) => source.kind === 'calendar' && source.calendarId)
          .map((source) => `${source.calendarId}\0${source.id}`));
        const events = calendarReads.flatMap((result) => {
          const record = result.record;
          return Array.isArray(record?.items) ? record.items as Array<Record<string, unknown>> : [];
        }).flatMap((item) => {
          if (typeof item.id !== 'string' || typeof item.calendarId !== 'string'
            || typeof item.summary !== 'string' || typeof item.startsAt !== 'string'
            || typeof item.endsAt !== 'string' || !permitted.has(`${item.calendarId}\0${item.id}`)) return [];
          return [{ id: item.id, calendarId: item.calendarId, summary: item.summary,
            description: typeof item.description === 'string' ? item.description : null,
            startsAt: item.startsAt, endsAt: item.endsAt,
            location: typeof item.location === 'string' ? item.location : null,
            transparency: item.transparency === 'opaque' || item.transparency === 'transparent'
              ? item.transparency as 'opaque' | 'transparent' : null }];
        });
        context = { ...context, calendarEvents: events, toolResults: calendarReads };
      }
      const writable = context.calendars.filter((calendar) => calendar.writable);
      if (!writable.length) return { summary: 'Connect and select a writable Google Calendar in General settings first.' };
      const direct = paCalendarIntentSchema.safeParse(drafts?.calendar);
      let intent = direct.success && calendarReads.length
        ? { ...direct.data, modelId: drafts!.calendar!.modelId }
        : await this.parseAction(key, PA_MODEL_IDS.ordinary, prompt, context, preferenceRequest);
      if (intent.needsEscalation && intent.modelId !== PA_MODEL_IDS.complex) {
        intent = await this.parseAction(key, PA_MODEL_IDS.complex, prompt, context, preferenceRequest);
      }
      if (intent.kind === 'clarify') return { summary: intent.clarification || 'Which Calendar event and time do you mean?' };
      const calendarId = intent.calendarId || (writable.length === 1 ? writable[0].id : '');
      if (['move', 'delete'].includes(intent.kind) && !context.calendarEvents.some((event) => event.id === intent.eventId
        && event.calendarId === calendarId)) {
        return { summary: 'I could not identify one matching event in your selected Calendar. Refresh it or tell me its title and date.' };
      }
      if (intent.sourcePlannerItemId) {
        const source = this.database.getPlannerItem(accountId, intent.sourcePlannerItemId);
        if (!source || inspectedVersion('planner', source.id) !== source.updatedAt) {
          return { summary: 'The study option’s Planner source needs a fresh check. Ask again before preparing the Calendar copy.' };
        }
      }
      const proposed = await this.actions.propose(accountId, chatId, {
        kind: intent.kind, calendarId, eventId: intent.eventId || undefined,
        title: intent.title || undefined, startsAt: intent.startsAt, endsAt: intent.endsAt,
        sourcePlannerItemId: intent.kind === 'create' ? intent.sourcePlannerItemId : undefined,
        deleteScope: intent.deleteScope, sendUpdates: intent.sendUpdates,
      });
      if (!proposed.ok) return { summary: intent.kind === 'delete' ? proposed.message : `Could not prepare the Calendar change: ${proposed.message}`,
        calendarDeletionRequested: intent.kind === 'delete' };
      if (proposed.data.kind === 'time_clarification') return {
        summary: `Before I prepare the Calendar change, does "${proposed.data.event.summary}" take up your time?`,
        calendarQuestion: proposed.data,
      };
      return { summary: `Google Calendar ${intent.kind === 'create' ? 'creation' : intent.kind === 'delete' ? 'deletion' : 'move'} ready for review.`,
        ref: { kind: 'calendarProposal', id: proposed.data.id }, calendarDeletionRequested: intent.kind === 'delete' };
    }
    if (name === 'prepare_marks_plan') {
      if (!this.plannerService?.saveGradeCourse || !this.plannerService.removeGradeCourse) {
        return { summary: 'Marks plan changes are unavailable on this device.' };
      }
      const courses = this.database.listGradeCourses(accountId);
      const scope = inspected(['marks_list', 'marks_detail'], 'marks');
      const candidates = scope.requested ? courses.filter((item) => scope.ids.has(item.id)) : courses;
      const direct = paMarksPlanIntentSchema.safeParse(drafts?.marksPlan);
      const useDirect = direct.success && (direct.data.kind !== 'delete' || scope.requested);
      const intent = useDirect ? direct.data : await this.interpretMarksPlan(key, prompt, candidates, preferenceRequest);
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      if (intent.kind === 'clarify') return { summary: 'Which course plan should I create or remove?' };
      if (useDirect && intent.kind === 'delete' && (!scope.ids.has(intent.targetId)
        || inspectedVersion('marks', intent.targetId) !== courses.find((course) => course.id === intent.targetId)?.updatedAt)) {
        return { summary: 'The Marks plan was not checked or changed after I read it. Ask again for a fresh deletion preview.' };
      }
      try {
        const semesterId = this.database.getCurrentSemester(accountId)?.id;
        if (!semesterId) throw new Error('The active semester is unavailable.');
        const proposal = buildPaMarksPlanProposal(accountId, chatId, semesterId, prompt, intent, courses);
        this.database.savePaMarksPlanProposal(proposal);
        return { summary: intent.kind === 'create'
          ? `New Marks plan for ${proposal.after!.courseCode} ready for review.`
          : `Deletion of the ${proposal.before!.courseCode} Marks plan ready for review.`,
        ref: { kind: 'marksPlanProposal', id: proposal.id } };
      } catch (error) { return { summary: error instanceof Error ? error.message : 'Could not prepare the Marks plan.' }; }
    }
    if (name === 'prepare_notification_settings') {
      if (!this.plannerService?.saveNotificationPreferences) return { summary: 'Notification settings are unavailable on this device.' };
      const current = this.database.getNotificationPreferences(accountId);
      const direct = paNotificationIntentSchema.safeParse(drafts?.notification);
      const inspectedSettings = latestRead('notification_settings')?.settings;
      const useDirect = direct.success && Boolean(inspectedSettings || direct.data.clarification);
      if (useDirect && !direct.data.clarification && JSON.stringify(inspectedSettings) !== JSON.stringify(current)) {
        return { summary: 'Notification settings changed after I checked them. Ask again for a fresh preview.' };
      }
      const intent = useDirect ? direct.data : await this.interpretNotification(key, prompt, current,
        this.database.listPaMessages(accountId, chatId).slice(-7, -1), preferenceRequest);
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      if (!intent.actions.length) return { summary: 'Which notification setting should I change?' };
      try {
        const batch = buildPaNotificationBatch(accountId, chatId, prompt, intent, current);
        this.database.savePaNotificationBatch(batch);
        return { summary: 'Notification settings ready for review.', ref: { kind: 'notificationBatch', id: batch.id } };
      } catch (error) { return { summary: error instanceof Error ? error.message : 'Could not prepare notification settings.' }; }
    }
    if (name === 'prepare_semester_closure') {
      if (!this.plannerService?.closeSemester) return { summary: 'Semester closure is unavailable on this device.' };
      const snapshot = snapshotPaSemester(this.database, accountId);
      if (!snapshot) return { summary: 'The current semester is unavailable.' };
      const direct = paSemesterIntentSchema.safeParse(drafts?.semester);
      const inspectedSemester = latestRead('semester_current');
      const useDirect = direct.success && Boolean(inspectedSemester || direct.data.clarification);
      if (useDirect && !direct.data.clarification && inspectedSemester?.id !== snapshot.semesterId) {
        return { summary: 'The current semester changed after I checked it. Ask again for a fresh preview.' };
      }
      const intent = useDirect ? direct.data : await this.interpretSemester(key, prompt, snapshot.label, preferenceRequest);
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      const nextLabel = intent.nextLabel.trim();
      if (!nextLabel || nextLabel.length > 80 || /[\u0000-\u001F\u007F]/.test(nextLabel)
        || nextLabel.toLocaleLowerCase() === snapshot.label.toLocaleLowerCase()) {
        return { summary: 'What should the new semester be called? Give it a name different from the current semester.' };
      }
      const proposal: PaSemesterProposal = { id: randomUUID(), accountId, chatId, prompt,
        createdAt: new Date().toISOString(), state: 'pending', currentSemesterId: snapshot.semesterId,
        currentLabel: snapshot.label, nextLabel, snapshotHash: snapshot.hash, counts: snapshot.counts,
        applyStartedAt: null, error: null };
      this.database.savePaSemesterProposal(proposal);
      return { summary: `Closing ${snapshot.label} and starting ${nextLabel} is ready for review.`,
        ref: { kind: 'semesterProposal', id: proposal.id } };
    }
    if (name === 'prepare_grade_settings') {
      if (!this.plannerService?.saveGradeSettings) return { summary: 'Marks baseline changes are unavailable on this device.' };
      const before = this.database.getGradeSettings(accountId);
      const direct = paGradeSettingsIntentSchema.safeParse(drafts?.gradeSettings);
      const inspectedSettings = latestRead('grade_settings');
      const useDirect = direct.success && Boolean(inspectedSettings || direct.data.clarification);
      if (useDirect && !direct.data.clarification && (JSON.stringify(inspectedSettings?.settings) !== JSON.stringify(before)
        || inspectedSettings?.semesterId !== this.database.getCurrentSemester(accountId)?.id)) {
        return { summary: 'The Marks baseline changed after I checked it. Ask again for a fresh preview.' };
      }
      const intent = useDirect ? direct.data : await this.interpretGradeSettings(key, prompt, before, preferenceRequest);
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      try {
        const semesterId = this.database.getCurrentSemester(accountId)?.id;
        if (!semesterId) throw new Error('The active semester is unavailable.');
        const proposal = buildPaGradeSettingsProposal(accountId, chatId, semesterId, intent, before);
        this.database.savePaGradeSettingsProposal(proposal);
        return { summary: 'Marks baseline ready for review.', ref: { kind: 'gradeSettingsProposal', id: proposal.id } };
      } catch (error) { return { summary: error instanceof Error ? error.message : 'Could not prepare the Marks baseline.' }; }
    }
    if (name === 'prepare_result_label') {
      if (!this.plannerService?.saveResultTermLabel) return { summary: 'Result-term labels are unavailable on this device.' };
      const results = this.database.getOfficialResults(accountId);
      const terms = [...(results?.current ?? []), ...(results?.history ?? [])];
      if (!terms.length) return { summary: 'There is no official result term to label yet. Refresh Marks when TARUMT publishes results.' };
      const direct = paResultLabelIntentSchema.safeParse(drafts?.resultLabel);
      const inspectedTerms = readItems('result_terms');
      const useDirect = direct.success && Boolean(direct.data.clarification
        || inspectedTerms.some((term) => term.session === direct.data.session));
      const intent = useDirect ? direct.data : await this.interpretResultLabel(key, prompt, terms, preferenceRequest);
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      const term = terms.find((candidate) => candidate.session === intent.session);
      if (useDirect && term && !inspectedTerms.some((read) => read.session === term.session
        && read.customLabel === (term.customLabel ?? ''))) {
        return { summary: 'The result-term label changed after I checked it. Ask again for a fresh preview.' };
      }
      const semesterId = this.database.getCurrentSemester(accountId)?.id;
      if (!term || !semesterId) return { summary: 'Which result term should I label?' };
      if ((term.customLabel ?? '') === intent.label.trim()) return { summary: 'That result term already has this label.' };
      const proposal: PaResultLabelProposal = { id: randomUUID(), accountId, chatId, semesterId,
        session: term.session, before: term.customLabel ?? '', after: intent.label.trim(),
        createdAt: new Date().toISOString(), state: 'pending', error: null };
      this.database.savePaResultLabelProposal(proposal);
      return { summary: 'Result-term label ready for review.', ref: { kind: 'resultLabelProposal', id: proposal.id } };
    }
    if (name === 'prepare_attachment_request') {
      if (!this.plannerService) return { summary: 'Planner attachments are unavailable on this device.' };
      const planner = this.database.listPlannerItems(accountId);
      const scope = inspected(['planner_list', 'planner_detail'], 'planner');
      if (scope.requested && !scope.ids.size) return { summary: 'I could not inspect a matching Planner item for that attachment.' };
      const candidates = scope.requested ? planner.filter((item) => scope.ids.has(item.id)) : planner;
      const direct = paAttachmentIntentSchema.safeParse(drafts?.attachment);
      const useDirect = direct.success && Boolean(scope.requested || direct.data.clarification);
      const intent = useDirect ? direct.data : await this.interpretAttachment(key, prompt, candidates, preferenceRequest);
      if (intent.clarification.trim()) return { summary: intent.clarification.trim() };
      const item = candidates.find((candidate) => candidate.id === intent.plannerItemId);
      if (!item) return { summary: 'Which Planner item should receive the file?' };
      if (useDirect && inspectedVersion('planner', item.id) !== item.updatedAt) {
        return { summary: 'That Planner item changed after I checked it. Ask again before choosing the attachment.' };
      }
      const request: PaAttachmentRequest = { id: randomUUID(), accountId, chatId,
        plannerItemId: item.id, plannerItemTitle: item.title, plannerUpdatedAt: item.updatedAt,
        createdAt: new Date().toISOString(), state: 'awaiting_file', plannerBatchId: null };
      this.database.savePaAttachmentRequest(request);
      return { summary: `Choose the local file to attach to ${item.title}. I will show the exact change before saving.`,
        ref: { kind: 'attachmentRequest', id: request.id } };
    }
    return { summary: 'I can answer your question, but no change was prepared.' };
  }

  private async sendMessageInner(accountId: string, chatId: string | null, text: string, page: PaPage,
    options: { retryLast?: boolean; onProgress?: (phase: PaTurnProgress['phase'], text: string, delta?: string) => void;
      signal?: AbortSignal } = {}): Promise<AppResult<PaSendResult>> {
    if (!this.requireSelectedProfile(accountId)) return this.profileError();
    if (typeof text !== 'string' || !text.trim() || text.length > 4_000 || !['courses', 'planner', 'marks'].includes(page)) {
      return { ok: false, code: 'VALIDATION', message: 'Enter a shorter message and try again.' };
    }
    const key = this.credentials.getApiKey();
    if (!key) return { ok: false, code: 'VALIDATION', message: 'Add a Gemini API key in General settings first.' };
    const remembered = /^(?:please\s+)?remember(?:\s+that)?\s*[:,-]?\s+(.+)$/is.exec(text.trim())?.[1]?.trim();
    if (remembered && !/^to\b/i.test(remembered)
      && (remembered.length > 400 || /\b(password|api key|refresh token|secret key)\b/i.test(remembered))) {
      return { ok: false, code: 'VALIDATION', message: 'Memory must be under 400 characters and cannot contain credentials.' };
    }
    const freshChat = !chatId;
    let selectedChatId = chatId;
    if (!selectedChatId) selectedChatId = this.database.createPaChatWithFirstMessage(accountId, text).id;
    if (!selectedChatId || !this.database.getPaChat(accountId, selectedChatId)) {
      return { ok: false, code: 'VALIDATION', message: 'Choose an existing chat or start a new one.' };
    }
    this.database.setSelectedPaChat(accountId, selectedChatId);
    options.onProgress?.('reading', 'Reading Tendo records');
    if (remembered && !/^to\b/i.test(remembered)) {
      if (remembered.length > 400 || /\b(password|api key|refresh token|secret key)\b/i.test(remembered)) {
        return { ok: false, code: 'VALIDATION', message: 'Memory must be under 400 characters and cannot contain credentials.' };
      }
      if (!freshChat) this.database.addPaMessage(accountId, selectedChatId, 'user', text);
      if (freshChat) this.startChatNaming(accountId, selectedChatId);
      this.database.createPaMemory(accountId, remembered, selectedChatId);
      this.onLocalDataChanged(accountId);
      this.database.addPaMessage(accountId, selectedChatId, 'assistant', 'I’ll remember that for this Profile. You can remove this chat to remove its chat-derived memory.', 'Tendo local');
      return { ok: true, data: { chatId: selectedChatId,
        messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
    }
    const recentMessages = this.database.listPaMessages(accountId, selectedChatId).slice(-2);
    const repeatedUserTurn = options.retryLast && (
      (recentMessages.at(-1)?.role === 'user' && recentMessages.at(-1)?.text === text.trim())
      || (recentMessages.length === 2 && recentMessages[0].role === 'user'
        && recentMessages[0].text === text.trim() && recentMessages[1].role === 'assistant'));
    if (!freshChat && !repeatedUserTurn) {
      this.database.addPaMessage(accountId, selectedChatId, 'user', text);
    }
    if (freshChat) this.startChatNaming(accountId, selectedChatId);
    const tried: PaModelId[] = [];
    let model = initialPaModel();
    let readRounds = 0;
    const seenReadRequests = new Set<string>();
    const abortableFetch: typeof fetch = (input, init) => fetch(input, {
      ...init, signal: options.signal
        ? AbortSignal.any([init?.signal ?? AbortSignal.timeout(45_000), options.signal]) : init?.signal,
    });
    const actionRequest = withPaPreferenceContext(abortableFetch, paMemoryContext(this.database, accountId));
    try {
      let toolReadOnly = false;
      let routerQuotaReadOnly = false;
      // An injected interpreter is an explicit alternate decision boundary used by focused
      // callers and tests. The app's default boundary lets Gemini select preparation tools.
      const defaultInterpreters = this.generate === generatePaAnswer
        && this.parseAction === generatePaCalendarIntent
        && this.interpretRevision === generatePaRevisionIntent
        && this.interpretPlanner === generatePaPlannerIntent
        && this.interpretMarks === generatePaMarksIntent
        && this.interpretNotification === generatePaNotificationIntent
        && this.interpretSemester === generatePaSemesterIntent
        && this.interpretMarksPlan === generatePaMarksPlanIntent
        && this.interpretAttachment === generatePaAttachmentIntent
        && this.interpretFollowUp === generatePaFollowUpIntent
        && this.interpretGradeSettings === generatePaGradeSettingsIntent
        && this.interpretResultLabel === generatePaResultLabelIntent
        && this.interpretRevisionCorrection === generatePaRevisionCorrectionIntent;
      if (defaultInterpreters || this.routeTools !== routePaToolCalls) {
        options.onProgress?.('planning', 'Understanding your request');
        let routed: Awaited<ReturnType<typeof routePaToolCalls>> | null = null;
        const pendingReviews = this.pendingReviewsForChat(accountId, selectedChatId);
        const routingReads: ReturnType<typeof runPaReadTool>[] = [];
        const seenRoutingReads = new Set<string>();
        const availableData = buildPaContext(this.database, accountId, selectedChatId, page, text).availableData;
        const capabilities = { planner: Boolean(this.plannerService),
          marks: Boolean(this.plannerService?.saveGradeCourse),
          calendar: Boolean(this.actions && this.database.listPaGoogleCalendars(accountId)
            .some((calendar) => calendar.selected && ['owner', 'writer'].includes(calendar.accessRole))) };
        const recentChat = this.database.listPaMessages(accountId, selectedChatId).slice(-7, -1);
        const recall = buildPaChatRecall(this.database, accountId, selectedChatId, text.trim());
        const routeWith = (modelId?: PaModelId) => this.routeTools(key, text.trim(), page,
          capabilities, actionRequest, recentChat, recall, pendingReviews,
          routingReads, availableData, modelId);
        let routingModel: PaModelId = PA_MODEL_IDS.ordinary;
        for (let round = 0; round <= 6; round += 1) {
          try {
            routed = await routeWith(routingModel);
          } catch (error) {
            if (!(error instanceof PaModelError) || error.reason !== 'daily_limit') throw error;
            if (routingModel === PA_MODEL_IDS.ordinary) {
              routingModel = PA_MODEL_IDS.complex;
              round -= 1;
              continue;
            }
            if (!this.database.getPaGemmaFallbackEnabled()) throw error;
            // Without a working action router, the fallback can only explain supplied facts.
            // Never infer a preparation tool from the wording of this request.
            routerQuotaReadOnly = true;
            model = PA_MODEL_IDS.fallback;
            tried.push(PA_MODEL_IDS.ordinary, PA_MODEL_IDS.complex);
            routed = { calls: ['respond_without_action'] };
            break;
          }
          if (!routed.readTool) break;
          const identity = JSON.stringify(routed.readTool);
          if (round === 6 || seenRoutingReads.has(identity)) {
            this.database.addPaMessage(accountId, selectedChatId, 'assistant',
              'I could not inspect the whole request reliably. Narrow the date range or name the course or item you want changed.',
              'Tendo local');
            return { ok: true, data: { chatId: selectedChatId,
              messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
          }
          seenRoutingReads.add(identity);
          options.onProgress?.('reading', `Checking ${routed.readTool.kind.replaceAll('_', ' ')}`, '');
          const calendarAvailable = routed.readTool.kind !== 'calendar_list'
            || (await this.calendar?.ensureFreshEvents(accountId, 0).catch(() => false) ?? true);
          routingReads.push(runPaReadTool(this.database, accountId, routed.readTool, calendarAvailable));
          if (options.signal?.aborted) throw new PaModelError('network');
        }
        if (routed?.clarification && routed.calls.length === 1 && routed.calls[0] === 'respond_without_action') {
          this.database.addPaMessage(accountId, selectedChatId, 'assistant', routed.clarification, PA_MODEL_IDS.ordinary);
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId), modelId: PA_MODEL_IDS.ordinary } };
        }
        const shortCorrection = text.trim().length < 180
          && /^(?:actually|instead|sorry|no,?|wait,?|make (?:it|that)|change (?:it|that)|move (?:it|that)|set (?:it|that))\b/i.test(text.trim());
        if (shortCorrection && pendingReviews.length > 1
          && !Object.values(routed?.revisions ?? {}).some(Boolean)
          && routed?.calls.some((call) => call !== 'respond_without_action')) {
          this.database.addPaMessage(accountId, selectedChatId, 'assistant',
            'Which pending review should I change? Name the Planner item, Calendar event, or other review so I can update the right one.',
            'Tendo local');
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
        }
        toolReadOnly = routed?.calls[0] === 'respond_without_action';
        if (options.signal?.aborted) throw new PaModelError('network');
        if (routed?.calls.some((call) => call !== 'respond_without_action')) {
          if (!paReadCoverageComplete(routingReads)) {
            this.database.addPaMessage(accountId, selectedChatId, 'assistant',
              'I could not check every matching record yet. Narrow the course or date range and try again; no change was prepared.',
              'Tendo local');
            return { ok: true, data: { chatId: selectedChatId,
              messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
          }
          const pendingSiblingDiscards: Array<{ kind: 'plannerBatch' | 'calendarProposal'; id: string }> = [];
          for (const oldId of Object.values(routed.revisions ?? {})) {
            if (!oldId) continue;
            const source = this.database.listPaMessages(accountId, selectedChatId).find((message) =>
              message.actionRefs?.some((ref) => ref.id === oldId));
            const sibling = source?.actionRefs?.find((ref) => (ref.kind === 'plannerBatch' || ref.kind === 'calendarProposal')
              && ref.id !== oldId && pendingReviews.some((review) => review.id === ref.id));
            if (!sibling || Object.values(routed.revisions ?? {}).includes(sibling.id)) continue;
            const explicitlyOnlyOnePart = routed.partialCombinedRevision
              && /\b(?:only|just|without|not\s+(?:the\s+)?(?:planner|calendar))\b/i.test(text);
            if (!explicitlyOnlyOnePart) {
              this.database.addPaMessage(accountId, selectedChatId, 'assistant',
                'This pending review changes both Planner and Google Calendar. Should I correct both parts, or only one? Nothing has changed yet.',
                'Tendo local');
              return { ok: true, data: { chatId: selectedChatId,
                messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
            }
            pendingSiblingDiscards.push({ kind: sibling.kind as 'plannerBatch' | 'calendarProposal', id: sibling.id });
          }
          const prepared: Array<PaToolPreparation & { call: PaToolName }> = [];
          for (const call of routed.calls) {
            if (options.signal?.aborted) throw new PaModelError('network');
            if (call === 'respond_without_action') continue;
            options.onProgress?.('planning', `Preparing ${call.replace('prepare_', '').replaceAll('_', ' ')}`);
            const oldId = routed.revisions?.[call];
            const original = oldId ? pendingReviews.find((item) => item.id === oldId) : null;
            const preparationPrompt = original
              ? `Original request: ${original.originalRequest}\nPending preview: ${original.preview}\nCorrection: ${text.trim()}\nPrepare a replacement preview. Keep unchanged details from the pending preview.`
              : text.trim();
            try { prepared.push({ ...(await this.prepareRoutedTool(call, accountId, selectedChatId,
              preparationPrompt, key, oldId, text.trim(), routingReads, routed.drafts, abortableFetch,
              (message) => options.onProgress?.('planning', message))), call }); }
            catch (error) {
              prepared.push({ call, summary: error instanceof PaModelError
                ? 'The model could not prepare this part. Try again shortly.'
                : error instanceof Error ? error.message : 'Could not prepare this part.' });
            }
          }
          const calendarPart = prepared.find((item) => item.call === 'prepare_calendar_change');
          const plannerPartRef = prepared.find((item) => item.call === 'prepare_planner_change')?.ref;
          const removesPlanner = plannerPartRef?.kind === 'plannerBatch'
            && this.database.getPaPlannerBatch(accountId, plannerPartRef.id)?.items.some((item) => item.kind === 'remove');
          const calendarDeletion = prepared.find((item) => item.calendarDeletionRequested)
            ?? (removesPlanner && calendarPart && !calendarPart.ref ? calendarPart : undefined);
          if (calendarDeletion && routed.calls.includes('prepare_planner_change')) {
            const plannerPart = prepared.find((item) => item.call === 'prepare_planner_change');
            if (!calendarDeletion.ref || !plannerPart?.ref) {
              for (const part of [calendarDeletion, plannerPart]) {
                if (!part?.ref) continue;
                if (part.ref.kind === 'plannerBatch') {
                  const batch = this.database.getPaPlannerBatch(accountId, part.ref.id);
                  if (batch?.state === 'pending') this.database.savePaPlannerBatch({ ...batch, state: 'dismissed' });
                } else if (part.ref.kind === 'calendarProposal') {
                  const proposal = this.database.getPaCalendarProposal(accountId, part.ref.id);
                  if (proposal?.state === 'pending') this.database.savePaCalendarProposal({ ...proposal, state: 'dismissed' });
                }
                part.ref = undefined;
                part.summary = 'The combined deletion needs both targets and the Calendar scope resolved before any Apply review. Nothing was deleted.';
              }
            }
          }
          const requestedReplacements = prepared.flatMap((item) => {
            const oldId = routed.revisions?.[item.call];
            if (!oldId) return [];
            const kind: PaPendingReview['kind'] | null = item.call === 'prepare_planner_change' ? 'plannerBatch'
              : item.call === 'prepare_calendar_change' ? 'calendarProposal'
                : item.call === 'prepare_revision_plan' ? 'revisionBatch'
                : item.call === 'prepare_marks_change' ? 'marksBatch'
                  : item.call === 'prepare_marks_plan' ? 'marksPlanProposal'
                    : item.call === 'prepare_notification_settings' ? 'notificationBatch'
                      : item.call === 'prepare_grade_settings' ? 'gradeSettingsProposal'
                          : item.call === 'prepare_result_label' ? 'resultLabelProposal'
                          : item.call === 'prepare_semester_closure' ? 'semesterProposal'
                            : item.call === 'prepare_attachment_request' ? 'attachmentRequest'
                              : item.call === 'prepare_schedule_plan' ? 'schedulePlan' : null;
            const newId = item.ref?.kind === kind ? item.ref.id : null;
            return kind ? [{ kind, oldId, newId: newId
              && this.completeReplacement(accountId, kind, oldId, newId, text) ? newId : null }] : [];
          });
          let replacementSucceeded = false;
          if (requestedReplacements.length > 0) {
            const allReady = requestedReplacements.every((item) => item.newId);
            const superseded = allReady && this.database.supersedePaReviews(accountId, selectedChatId,
              requestedReplacements.map((item) => ({ kind: item.kind, oldId: item.oldId, newId: item.newId! })),
              [...new Map(pendingSiblingDiscards.map((item) => [`${item.kind}:${item.id}`, item])).values()]);
            replacementSucceeded = superseded;
            if (!superseded) {
              for (const item of prepared) {
                if (!routed.revisions?.[item.call] || !item.ref) continue;
                if (item.ref.kind === 'plannerBatch') {
                  const batch = this.database.getPaPlannerBatch(accountId, item.ref.id);
                  if (batch?.state === 'pending') this.database.savePaPlannerBatch({ ...batch, state: 'dismissed' });
                } else if (item.ref.kind === 'calendarProposal') {
                  const proposal = this.database.getPaCalendarProposal(accountId, item.ref.id);
                  if (proposal?.state === 'pending') this.database.savePaCalendarProposal({ ...proposal, state: 'dismissed' });
                } else if (item.ref.kind === 'schedulePlan') {
                  const plan = this.database.getPaSchedulePlan(accountId, item.ref.id);
                  if (plan?.state === 'pending') this.database.savePaSchedulePlan({ ...plan, state: 'dismissed' });
                } else if (item.ref.kind === 'revisionBatch') {
                  const batch = this.database.getPaRevisionBatch(accountId, item.ref.id);
                  if (batch?.state === 'pending') this.database.savePaRevisionBatch({ ...batch, state: 'dismissed' });
                } else if (item.ref.kind === 'marksBatch') {
                  const batch = this.database.getPaMarksBatch(accountId, item.ref.id);
                  if (batch?.state === 'pending') this.database.savePaMarksBatch({ ...batch, state: 'dismissed' });
                } else if (item.ref.kind === 'marksPlanProposal') {
                  const proposal = this.database.getPaMarksPlanProposal(accountId, item.ref.id);
                  if (proposal?.state === 'pending') this.database.savePaMarksPlanProposal({ ...proposal, state: 'dismissed' });
                } else if (item.ref.kind === 'notificationBatch') {
                  const batch = this.database.getPaNotificationBatch(accountId, item.ref.id);
                  if (batch?.state === 'pending') this.database.savePaNotificationBatch({ ...batch, state: 'dismissed' });
                } else if (item.ref.kind === 'gradeSettingsProposal') {
                  const proposal = this.database.getPaGradeSettingsProposal(accountId, item.ref.id);
                  if (proposal?.state === 'pending') this.database.savePaGradeSettingsProposal({ ...proposal, state: 'dismissed' });
                } else if (item.ref.kind === 'resultLabelProposal') {
                  const proposal = this.database.getPaResultLabelProposal(accountId, item.ref.id);
                  if (proposal?.state === 'pending') this.database.savePaResultLabelProposal({ ...proposal, state: 'dismissed' });
                } else if (item.ref.kind === 'semesterProposal') {
                  const proposal = this.database.getPaSemesterProposal(accountId, item.ref.id);
                  if (proposal?.state === 'pending') this.database.savePaSemesterProposal({ ...proposal, state: 'dismissed' });
                } else if (item.ref.kind === 'attachmentRequest') {
                  const request = this.database.getPaAttachmentRequest(accountId, item.ref.id);
                  if (request?.state === 'awaiting_file') this.database.savePaAttachmentRequest({ ...request, state: 'dismissed' });
                }
                item.ref = undefined;
                item.summary = 'That correction did not produce a complete replacement preview.';
              }
              prepared.push({ call: 'respond_without_action', summary: 'The previous review is still available. I could not prepare a complete replacement; please give the exact item and change.' });
            }
          }
          const refs = prepared.flatMap((item) => item.ref ? [item.ref] : []);
          const followUpsChanged = prepared.some((item) => item.followUpsChanged);
          const summary = [...prepared.map((item) => item.summary),
            ...(pendingSiblingDiscards.length && replacementSucceeded
              ? ['The untouched part of the earlier combined review was discarded.'] : [])].join('\n');
          const sources = prepared.flatMap((item) => item.sources ?? []);
          const reply = this.database.addPaMessage(accountId, selectedChatId, 'assistant', summary,
            refs.length ? PA_MODEL_IDS.ordinary : 'Tendo local',
            capturePaSourceSnapshots(buildPaContext(this.database, accountId, selectedChatId, page, text), sources));
          for (const ref of refs) this.database.anchorPaAction(accountId, selectedChatId, reply.id, ref.kind, ref.id);
          const id = (kind: PaActionRef['kind']) => refs.find((ref) => ref.kind === kind)?.id;
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId),
            modelId: refs.length ? PA_MODEL_IDS.ordinary : 'Tendo local',
            revisionBatchId: id('revisionBatch'), plannerBatchId: id('plannerBatch'),
            marksBatchId: id('marksBatch'), marksPlanProposalId: id('marksPlanProposal'),
            attachmentRequestId: id('attachmentRequest'), followUpProposalId: id('followUpProposal'),
            calendarProposalId: id('calendarProposal'),
            schedulePlanId: id('schedulePlan'),
            gradeSettingsProposalId: id('gradeSettingsProposal'), resultLabelProposalId: id('resultLabelProposal'),
            notificationBatchId: id('notificationBatch'), semesterProposalId: id('semesterProposal'),
            calendarQuestion: prepared.find((item) => item.calendarQuestion)?.calendarQuestion,
            revisionTimeQuestion: prepared.find((item) => item.revisionTimeQuestion)?.revisionTimeQuestion,
            followUpsChanged,
          } };
        }
      }
      const followUpRequest = /\b(?:remember to|remind me|notify me|follow up)\b/i.test(text);
      if (!toolReadOnly && followUpRequest) {
        options.onProgress?.('planning', 'Preparing a follow-up');
        const planner = this.database.listPlannerItems(accountId);
        const exams = this.database.getExamTimetable(accountId).records;
        const intent = await this.interpretFollowUp(key, text.trim(), planner, exams, actionRequest,
          this.database.listPaMessages(accountId, selectedChatId).slice(-7, -1));
        let proposal: PaFollowUpProposal | null = null;
        let answer = intent.clarification.trim();
        if (!answer && intent.condition !== 'clarify') {
          const now = new Date();
          const dueAt = intent.condition === 'time' ? intent.dueAt.trim() : null;
          const courseCode = intent.condition === 'time' ? null : intent.courseCode.trim().toUpperCase();
          const listedCourse = courseCode && (planner.some((item) => item.type === 'final_exam'
            && item.courseCode?.toUpperCase() === courseCode)
            || exams.some((exam) => exam.courseCode.toUpperCase() === courseCode));
          const due = dueAt ? Date.parse(dueAt) : NaN;
          if (!intent.text.trim() || intent.text.length > 300
            || intent.condition === 'time' && (!/([+-]\d{2}:\d{2}|Z)$/.test(dueAt ?? '')
              || !Number.isFinite(due) || due <= now.valueOf() + 60_000 || due > now.valueOf() + 366 * 86_400_000)
            || intent.condition !== 'time' && !listedCourse) {
            answer = 'I need a clear future time or an exact Final Exam course to save that follow-up.';
          } else {
            const currentExam = exams.find((exam) => exam.courseCode.toUpperCase() === courseCode);
            const alreadyReleased = currentExam && (intent.condition === 'exam_venue' && Boolean(currentExam.venue)
              || intent.condition === 'exam_seating' && Boolean(currentExam.seatingRange)
              || intent.condition === 'exam_index' && Boolean(currentExam.candidateIndex));
            if (alreadyReleased) answer = `${courseCode} already has that exam detail. Check the official exam record.`;
            else {
              const followUp: PaFollowUp = { id: randomUUID(), accountId, text: intent.text.trim(),
                condition: intent.condition, dueAt, courseCode,
                state: 'pending', createdAt: now.toISOString(), updatedAt: now.toISOString(),
                deliveredAt: null, readAt: null };
              proposal = { id: randomUUID(), accountId, chatId: selectedChatId,
                createdAt: now.toISOString(), state: 'pending', followUp };
              this.database.savePaFollowUpProposal(proposal);
              answer = 'I prepared that follow-up. Review it before saving.';
            }
          }
        }
        if (!answer) answer = 'When should I remind you, or which exam detail should I watch?';
        this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
          proposal ? PA_MODEL_IDS.ordinary : 'Tendo local');
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId),
          modelId: proposal ? PA_MODEL_IDS.ordinary : 'Tendo local', followUpProposalId: proposal?.id } };
      }
      const revisionRequest = /\b(?:plan|schedule|organize)\b[\s\S]{0,100}\b(?:revision|study|finals?|exams?)\b/i.test(text)
        && !/\b(?:marks|grades?|course plan|assessment split)\b/i.test(text);
      if (!toolReadOnly && revisionRequest && this.plannerService) {
        options.onProgress?.('planning', 'Finding revision times');
        const prepared = await this.prepareRevisionBatch(accountId, selectedChatId, text.trim());
        const response = !prepared.ok ? prepared.message
          : prepared.data.clarification ?? `I prepared ${prepared.data.batch!.items.length} Revision Sessions linked to ${new Set(prepared.data.batch!.items.map((item) => item.examPlannerItemId)).size} Final Exams. Review the complete plan before anything is saved.`;
        this.database.addPaMessage(accountId, selectedChatId, 'assistant', response,
          prepared.ok && prepared.data.batch ? PA_MODEL_IDS.ordinary : 'Tendo local');
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId),
          modelId: prepared.ok && prepared.data.batch ? PA_MODEL_IDS.ordinary : 'Tendo local',
          revisionBatchId: prepared.ok ? prepared.data.batch?.id : undefined,
          revisionTimeQuestion: prepared.ok ? prepared.data.timeQuestion ?? undefined : undefined } };
      }
      const closeSemesterRequest = /\b(?:close|archive|end)\b[\s\S]{0,100}\bsemester\b/i.test(text);
      if (!toolReadOnly && closeSemesterRequest && this.plannerService?.closeSemester) {
        options.onProgress?.('planning', 'Preparing semester closure');
        const snapshot = snapshotPaSemester(this.database, accountId);
        if (!snapshot) return { ok: false, code: 'VALIDATION', message: 'The current semester is unavailable.' };
        const intent = await this.interpretSemester(key, text.trim(), snapshot.label, actionRequest);
        let proposal: PaSemesterProposal | null = null;
        let answer = intent.clarification.trim();
        if (!answer) {
          const nextLabel = intent.nextLabel.trim();
          if (!nextLabel || nextLabel.length > 80 || /[\u0000-\u001F\u007F]/.test(nextLabel)
            || nextLabel.toLocaleLowerCase() === snapshot.label.toLocaleLowerCase()) {
            answer = 'What should the new semester be called? Give it a name different from the current semester.';
          } else {
            proposal = { id: randomUUID(), accountId, chatId: selectedChatId,
              prompt: text.trim(), createdAt: new Date().toISOString(), state: 'pending',
              currentSemesterId: snapshot.semesterId, currentLabel: snapshot.label,
              nextLabel, snapshotHash: snapshot.hash, counts: snapshot.counts,
              applyStartedAt: null, error: null };
            this.database.savePaSemesterProposal(proposal);
            answer = `I prepared closing ${snapshot.label} and starting ${nextLabel}. Review the archive and confirm before anything changes.`;
          }
        }
        this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
          proposal ? PA_MODEL_IDS.ordinary : 'Tendo local');
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId),
          modelId: proposal ? PA_MODEL_IDS.ordinary : 'Tendo local',
          semesterProposalId: proposal?.id } };
      }
      const attachFileRequest = /\b(?:attach|add)\b[\s\S]{0,100}\b(?:file|pdf|document|screenshot|attachment)\b/i.test(text)
        && /\b(?:planner|item|assignment|task|exam|deadline|to my)\b/i.test(text);
      if (!toolReadOnly && attachFileRequest && this.plannerService) {
        options.onProgress?.('planning', 'Finding the Planner item');
        const planner = this.database.listPlannerItems(accountId);
        const intent = await this.interpretAttachment(key, text.trim(), planner, actionRequest);
        let request: PaAttachmentRequest | null = null;
        let answer = intent.clarification.trim();
        if (!answer && intent.plannerItemId) {
          const item = planner.find((candidate) => candidate.id === intent.plannerItemId);
          if (item) {
            request = { id: randomUUID(), accountId, chatId: selectedChatId,
              plannerItemId: item.id, plannerItemTitle: item.title, plannerUpdatedAt: item.updatedAt,
              createdAt: new Date().toISOString(), state: 'awaiting_file', plannerBatchId: null };
            this.database.savePaAttachmentRequest(request);
            answer = `Choose the local file to attach to ${item.title}. I will show the exact change before saving it.`;
          }
        }
        if (!answer) answer = 'Which Planner item should receive the file?';
        this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
          request ? PA_MODEL_IDS.ordinary : 'Tendo local');
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId),
          modelId: request ? PA_MODEL_IDS.ordinary : 'Tendo local', attachmentRequestId: request?.id } };
      }
      const notificationRequest = /^(?:please\s+|can you\s+|could you\s+|i want (?:you )?to\s+)*(?:set|change|edit|update|add|remove|turn|enable|disable|mute|unmute)\b/i.test(text.trim())
        && /\b(?:notifications?|alerts?|reminders?|warnings?)\b/i.test(text);
      const specificPlannerReminder = notificationRequest
        && /\b(?:planner|item|assignment|deadline|task|final exam)\b/i.test(text)
        && !/\bnotification text\b/i.test(text);
      if (!toolReadOnly && notificationRequest && !specificPlannerReminder && !/\bnotification text\b/i.test(text)
        && this.plannerService?.saveNotificationPreferences) {
        options.onProgress?.('planning', 'Preparing notification settings');
        const current = this.database.getNotificationPreferences(accountId);
        const intent = await this.interpretNotification(key, text.trim(), current,
          this.database.listPaMessages(accountId, selectedChatId).slice(-7, -1), actionRequest);
        if (intent.clarification || intent.actions.length > 0) {
          let batch: PaNotificationBatch | null = null;
          let answer = intent.clarification.trim();
          if (!answer) {
            try {
              batch = buildPaNotificationBatch(accountId, selectedChatId, text.trim(), intent, current);
              this.database.savePaNotificationBatch(batch);
              answer = 'I prepared the notification settings for review. Nothing has changed yet.';
            } catch (error) {
              answer = error instanceof Error ? error.message : 'I could not prepare those notification settings.';
            }
          }
          this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
            batch ? PA_MODEL_IDS.ordinary : 'Tendo local');
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId),
            modelId: batch ? PA_MODEL_IDS.ordinary : 'Tendo local', notificationBatchId: batch?.id } };
        }
      }
      const changeVerb = /^(?:please\s+|can you\s+|could you\s+|i want (?:you )?to\s+)*(?:add|create|make|update|change|edit|move|reschedule|set|mark|record|clear|pin|unpin|delete|remove|append)\b/i.test(text.trim());
      const marksTerms = /\b(?:marks|score|grades?|gpa|cgpa|coursework|target|expected final|grade point|out of|percentage)\b/i.test(text);
      const plannerTerms = /\b(?:planner|deadline|due date|pin|status|notes?)\b/i.test(text);
      const calendarTerms = /\b(?:calendar|event|meeting|appointment)\b/i.test(text);
      const resultLabelRequest = /^(?:please\s+|can you\s+|could you\s+|i want (?:you )?to\s+)*(?:name|rename|label|clear)\b/i.test(text.trim())
        && /\b(?:result|term|semester)\b/i.test(text) && !calendarTerms;
      if (!toolReadOnly && resultLabelRequest && this.plannerService?.saveResultTermLabel) {
        options.onProgress?.('planning', 'Preparing a result-term label');
        const results = this.database.getOfficialResults(accountId);
        const terms = [...(results?.current ?? []), ...(results?.history ?? [])];
        if (!terms.length) {
          this.database.addPaMessage(accountId, selectedChatId, 'assistant',
            'There is no official result term to label yet. Refresh Marks when TARUMT publishes results.', 'Tendo local');
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
        }
        const intent = await this.interpretResultLabel(key, text.trim(), terms, actionRequest);
        let proposal: PaResultLabelProposal | null = null;
        let answer = intent.clarification.trim();
        if (!answer && intent.session) {
          const term = terms.find((candidate) => candidate.session === intent.session);
          const semesterId = this.database.getCurrentSemester(accountId)?.id;
          if (!term || !semesterId) answer = 'Which result term should I label?';
          else if ((term.customLabel ?? '') === intent.label.trim()) answer = 'That result term already has this label.';
          else {
            proposal = { id: randomUUID(), accountId, chatId: selectedChatId, semesterId,
              session: term.session, before: term.customLabel ?? '', after: intent.label.trim(),
              createdAt: new Date().toISOString(), state: 'pending', error: null };
            this.database.savePaResultLabelProposal(proposal);
            answer = 'I prepared the result-term label. Review it before saving.';
          }
        }
        if (!answer) answer = 'Which result term should I label, and what name should it have?';
        this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
          proposal ? PA_MODEL_IDS.ordinary : 'Tendo local');
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId),
          modelId: proposal ? PA_MODEL_IDS.ordinary : 'Tendo local', resultLabelProposalId: proposal?.id } };
      }
      const baselineRequest = changeVerb && /\b(?:cgpa|baseline|earned credits|transferred credits|ungraded credits)\b/i.test(text)
        && !plannerTerms && !calendarTerms;
      if (!toolReadOnly && baselineRequest && this.plannerService?.saveGradeSettings) {
        options.onProgress?.('planning', 'Preparing Marks baseline');
        const before = this.database.getGradeSettings(accountId);
        const intent = await this.interpretGradeSettings(key, text.trim(), before, actionRequest);
        let proposal: PaGradeSettingsProposal | null = null;
        let answer = intent.clarification.trim();
        if (!answer) {
          try {
            const semesterId = this.database.getCurrentSemester(accountId)?.id;
            if (!semesterId) throw new Error('The active semester is unavailable.');
            proposal = buildPaGradeSettingsProposal(accountId, selectedChatId, semesterId, intent, before);
            this.database.savePaGradeSettingsProposal(proposal);
            answer = 'I prepared your Marks baseline changes. Review them before saving.';
          } catch (error) {
            answer = error instanceof Error ? error.message : 'I could not prepare the Marks baseline.';
          }
        }
        this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
          proposal ? PA_MODEL_IDS.ordinary : 'Tendo local');
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId),
          modelId: proposal ? PA_MODEL_IDS.ordinary : 'Tendo local', gradeSettingsProposalId: proposal?.id } };
      }
      const marksStructureRequest = /^(?:please\s+|can you\s+|could you\s+|i want (?:you )?to\s+)*(?:add|create|make|delete|remove)\b/i.test(text.trim())
        && /\b(?:marks?|grades?|course plan|grade route)\b/i.test(text) && !calendarTerms && !plannerTerms;
      if (!toolReadOnly && marksStructureRequest && this.plannerService?.saveGradeCourse && this.plannerService.removeGradeCourse) {
        options.onProgress?.('planning', 'Preparing Marks plan');
        const courses = this.database.listGradeCourses(accountId);
        const intent = await this.interpretMarksPlan(key, text.trim(), courses, actionRequest);
        let proposal: PaMarksPlanProposal | null = null;
        let answer = intent.clarification.trim();
        if (!answer && intent.kind !== 'clarify') {
          try {
            const semesterId = this.database.getCurrentSemester(accountId)?.id;
            if (!semesterId) throw new Error('The active semester is unavailable.');
            proposal = buildPaMarksPlanProposal(accountId, selectedChatId, semesterId, text.trim(), intent, courses);
            this.database.savePaMarksPlanProposal(proposal);
            answer = intent.kind === 'create'
              ? `I prepared a new Marks plan for ${proposal.after!.courseCode}. Review its assessment split before saving.`
              : `I prepared deletion of the ${proposal.before!.courseCode} Marks plan. Nothing has been removed yet.`;
          } catch (error) {
            answer = error instanceof Error ? error.message : 'I could not prepare that Marks plan.';
          }
        }
        if (!answer) answer = 'Which course plan should I change, and what details should it use?';
        this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
          proposal ? PA_MODEL_IDS.ordinary : 'Tendo local');
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId),
          modelId: proposal ? PA_MODEL_IDS.ordinary : 'Tendo local', marksPlanProposalId: proposal?.id } };
      }
      const marksChangeRequest = changeVerb && !calendarTerms && (marksTerms || page === 'marks' && !plannerTerms);
      if (!toolReadOnly && marksChangeRequest && this.plannerService?.saveGradeCourse) {
        options.onProgress?.('planning', 'Preparing Marks changes');
        const courses = this.database.listGradeCourses(accountId);
        if (courses.length === 0) {
          this.database.addPaMessage(accountId, selectedChatId, 'assistant',
            'Add a course plan in Marks first. I can then prepare changes to its targets and marks.', 'Tendo local');
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
        }
        const intent = await this.interpretMarks(key, text.trim(), courses,
          this.database.listPaMessages(accountId, selectedChatId).slice(-7, -1), actionRequest);
        if (intent.clarification || intent.actions.length > 0) {
          let batch: PaMarksBatch | null = null;
          let answer = intent.clarification.trim();
          if (!answer) {
            try {
              const semesterId = this.database.getCurrentSemester(accountId)?.id;
              if (!semesterId) throw new Error('The active semester is unavailable.');
              batch = buildPaMarksBatch(accountId, selectedChatId, semesterId, text.trim(), intent, courses);
              this.database.savePaMarksBatch(batch);
              answer = `I prepared changes to ${batch.items.length} course plan${batch.items.length === 1 ? '' : 's'}. Review them before anything is saved.`;
            } catch (error) {
              answer = error instanceof Error ? error.message : 'I could not prepare those Marks changes.';
            }
          }
          this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
            batch ? PA_MODEL_IDS.ordinary : 'Tendo local');
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId),
            modelId: batch ? PA_MODEL_IDS.ordinary : 'Tendo local', marksBatchId: batch?.id } };
        }
      }
      const plannerChangeRequest = /^(?:please\s+|can you\s+|could you\s+|i want (?:you )?to\s+)*(?:add|create|make|update|change|edit|move|reschedule|set|mark|pin|unpin|delete|remove|append|turn|enable|disable|mute|unmute)\b/i.test(text.trim())
        && /\b(?:planner|item|deadline|assignment|task|exams?|finals?|note|pin|priority|status|submission|due date|reminders?)\b/i.test(text);
      const mentionsCalendar = calendarTerms;
      if (!toolReadOnly && plannerChangeRequest && /\bplanner\b/i.test(text) && mentionsCalendar) {
        this.database.addPaMessage(accountId, selectedChatId, 'assistant',
          'I can prepare Planner and Google Calendar changes, but not both in one review yet. Which should I prepare first?', 'Tendo local');
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
      }
      if (!toolReadOnly && plannerChangeRequest && !mentionsCalendar && this.plannerService) {
        options.onProgress?.('planning', 'Preparing Planner changes');
        const planner = this.database.listPlannerItems(accountId);
        const intent = await this.interpretPlanner(key, text.trim(), planner,
          this.database.listPaMessages(accountId, selectedChatId).slice(-7, -1), actionRequest);
        if (intent.clarification || intent.actions.length > 0) {
          let batch: PaPlannerBatch | null = null;
          let answer = intent.clarification.trim();
          if (!answer) {
            try {
              const semesterId = this.database.getCurrentSemester(accountId)?.id;
              if (!semesterId) throw new Error('The active semester is unavailable.');
              batch = buildPaPlannerBatch(accountId, selectedChatId, semesterId, text.trim(), intent, planner);
              this.database.savePaPlannerBatch(batch);
              answer = `I prepared ${batch.items.length} Planner change${batch.items.length === 1 ? '' : 's'} for review. Nothing has been saved yet.`;
            } catch (error) {
              answer = error instanceof Error ? error.message : 'I could not prepare those Planner changes.';
            }
          }
          this.database.addPaMessage(accountId, selectedChatId, 'assistant', answer,
            batch ? PA_MODEL_IDS.ordinary : 'Tendo local');
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId),
            modelId: batch ? PA_MODEL_IDS.ordinary : 'Tendo local',
            plannerBatchId: batch?.id } };
        }
      }
      const catchUpRequest = /\bcatch me up\b|\bwhat changed\b|\bsince i last\b/i.test(text);
      const catchupCutoff = new Date().toISOString();
      const fullCatchupRequest = /^(?:catch me up(?: on what changed)?(?: since i last checked)?|what changed since i last checked)(?:,? including personal events)?[.!?]?$/i
        .test(text.trim());
      const eagerCalendar = catchUpRequest || /\bbrief\b|\bwhat(?:'s| is) happening\b|\bwhat do i have\b|\bwhat(?:'s| is) on my schedule\b|\b(?:calendar|event)\b[\s\S]{0,100}\b(?:create|add|schedule|put|move|reschedule)\b|\b(?:create|add|schedule|put|move|reschedule)\b[\s\S]{0,100}\b(?:calendar|event)\b/i.test(text);
      if (eagerCalendar) options.onProgress?.('checking_calendar', 'Checking selected Calendar events');
      const calendarAvailable = eagerCalendar
        ? await this.calendar?.ensureFreshEvents(accountId, 0).catch(() => false) ?? true : true;
      let calendarRefreshedThisTurn = eagerCalendar && calendarAvailable;
      let context = buildPaContext(this.database, accountId, selectedChatId, page, text);
      const summaryRequest = eagerCalendar || /\b(?:upcoming|next\s+\d+\s+days?|this\s+week)\b/i.test(text);
      const explicitDays = /\b(?:next|upcoming|within)\s+(\d{1,3})\s+days?\b/i.exec(text);
      const requestedDays = explicitDays ? Number(explicitDays[1]) : null;
      if (summaryRequest && requestedDays !== null && requestedDays > 90) {
        this.database.addPaMessage(accountId, selectedChatId, 'assistant',
          'I can reliably check up to 90 days of selected Google Calendar events at once. Choose a shorter range for this brief.',
          'Tendo local');
        return { ok: true, data: { chatId: selectedChatId,
          messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
      }
      if (summaryRequest && requestedDays !== null && requestedDays > 0) {
        const requestedWindow = buildPaRequestedWindow(this.database, accountId,
          context, requestedDays, calendarAvailable);
        if (requestedWindow) context = { ...context, requestedWindow };
      }
      const fallbackSample = { planner: context.planner, exams: context.exams, courses: context.courses,
        classes: context.classes, attendance: context.attendance, marks: context.marks,
        archivedSemesters: context.archivedSemesters };
      if (toolReadOnly && !summaryRequest && !routerQuotaReadOnly) context = { ...context,
        planner: [], exams: [], courses: [], classes: [], attendance: [], marks: [],
        archivedSemesters: [] };
      if (!eagerCalendar) context = { ...context, calendarEvents: [], calendarLastSyncedAt: null,
        changes: context.changes.filter((change) => change.entityType !== 'pa_calendar_event') };
      if (!calendarAvailable) context = { ...context, calendarUnavailable: true,
        calendarEvents: [], calendars: [],
        changes: context.changes.filter((change) => change.entityType !== 'pa_calendar_event') };
      const explicitPersonal = /\bincluding personal\b|\bpersonal calendar\b|\ball my events\b|\beverything happening\b/i.test(text);
      let catchupScope: 'academic' | 'all' = catchUpRequest && explicitPersonal ? 'all' : 'academic';
      const allCatchupChanges = () => {
        const lastReadAt = this.database.getPaCatchupPosition(accountId, 'all');
        return { lastReadAt, changes: this.database.listPaActivity(accountId, lastReadAt, 40)
          .map(({ id, entityType, entityId, title, kind, observedAt }) => ({ id, entityType, entityId, title, kind, observedAt })) };
      };
      const academicReadAt = context.catchupLastReadAt;
      const academicChanges = context.changes;
      if (catchUpRequest && text.trim() !== 'Catch me up on what changed since I last checked.') {
        const all = allCatchupChanges();
        context = { ...context, catchupLastReadAt: all.lastReadAt, changes: all.changes };
      }
      const calendarRequest = /\b(?:create|add|schedule|put|move|reschedule)\b[\s\S]{0,100}\b(?:calendar|event|meeting|appointment)\b|\b(?:calendar|event)\b[\s\S]{0,100}\b(?:create|add|schedule|put|move|reschedule)\b/i.test(text);
      if (!toolReadOnly && calendarRequest && this.actions) {
        if (context.calendarUnavailable) {
          this.database.addPaMessage(accountId, selectedChatId, 'assistant',
            'Google Calendar could not be refreshed, so I cannot safely prepare that Calendar change. Try again when it is available.', 'Tendo local');
          return { ok: true, data: { chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
        }
        if (!context.calendars.some((calendar) => calendar.writable)) {
          this.database.addPaMessage(accountId, selectedChatId, 'assistant', 'Connect and select a writable Google Calendar in General settings first.', 'Tendo local');
          return { ok: true, data: { chatId: selectedChatId, messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
        }
        let intent;
        try { intent = await this.parseAction(key, PA_MODEL_IDS.ordinary, text, context, actionRequest); }
        catch (error) {
          if (!(error instanceof PaModelError) || error.reason !== 'daily_limit') throw error;
          intent = await this.parseAction(key, PA_MODEL_IDS.complex, text, context, actionRequest);
        }
        if (intent.needsEscalation && intent.modelId !== PA_MODEL_IDS.complex) intent = await this.parseAction(key, PA_MODEL_IDS.complex, text, context, actionRequest);
        if (intent.kind === 'clarify') {
          this.database.addPaMessage(accountId, selectedChatId, 'assistant', intent.clarification || 'Which event and time would you like me to use?', intent.modelId);
          return { ok: true, data: { chatId: selectedChatId, messages: this.database.listPaMessages(accountId, selectedChatId), modelId: intent.modelId } };
        }
        const calendarId = intent.calendarId || (context.calendars.filter((calendar) => calendar.writable).length === 1
          ? context.calendars.find((calendar) => calendar.writable)!.id : '');
        if (['move', 'delete'].includes(intent.kind) && !context.calendarEvents.some((event) => event.id === intent.eventId && event.calendarId === calendarId)) {
          this.database.addPaMessage(accountId, selectedChatId, 'assistant', 'I could not identify one matching event in your selected Calendar. Refresh it or tell me the event title and date.', 'Tendo local');
          return { ok: true, data: { chatId: selectedChatId, messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
        }
        const proposed = await this.actions.propose(accountId, selectedChatId, {
          kind: intent.kind, calendarId, eventId: intent.eventId || undefined, title: intent.title || undefined,
          startsAt: intent.startsAt, endsAt: intent.endsAt,
          deleteScope: intent.deleteScope, sendUpdates: intent.sendUpdates,
        });
        const reply = proposed.ok && proposed.data.kind === 'time_clarification'
          ? `Before I prepare that Calendar change, does "${proposed.data.event.summary}" take up your time?`
          : proposed.ok ? `I prepared the ${intent.kind === 'create' ? 'new event' : intent.kind === 'delete' ? 'event deletion' : 'event move'} for review. Nothing has changed in Google Calendar yet.`
          : `I could not prepare that Calendar change: ${proposed.message}`;
        this.database.addPaMessage(accountId, selectedChatId, 'assistant', reply, proposed.ok ? intent.modelId : 'Tendo local');
        return { ok: true, data: { chatId: selectedChatId, messages: this.database.listPaMessages(accountId, selectedChatId),
          modelId: proposed.ok ? intent.modelId : 'Tendo local',
          calendarProposalId: proposed.ok && proposed.data.kind !== 'time_clarification' ? proposed.data.id : undefined,
          calendarQuestion: proposed.ok && proposed.data.kind === 'time_clarification' ? proposed.data : undefined } };
      }
      if (model !== PA_MODEL_IDS.fallback && (context.calendarEvents.length > 0
        || context.changes.some((change) => change.entityType === 'pa_calendar_event'))) {
        const judgment = await this.judgeCalendar(key, 'chat', text, context, abortableFetch).catch((error) => {
          if (!(error instanceof PaModelError) || error.reason !== 'daily_limit'
            || !this.database.getPaGemmaFallbackEnabled()) throw error;
          model = PA_MODEL_IDS.fallback;
          return null;
        });
        const obviousCatchUp = catchUpRequest;
        const obviousBrief = /\bbrief\b|\bupcoming\b|\bnext\s+\d+\s+days?\b/i.test(text);
        const summaryKind = obviousCatchUp ? 'catch_up' : obviousBrief ? 'brief' : judgment?.kind;
        if (judgment && (summaryKind === 'catch_up' || summaryKind === 'brief')) {
          const quickAction = text.trim() === 'Brief me on today.'
            || text.trim() === 'Catch me up on what changed since I last checked.';
          const scope = quickAction ? 'academic' : explicitPersonal ? 'all' : judgment.scope;
          if (scope === 'ask') {
            this.database.addPaMessage(accountId, selectedChatId, 'assistant', judgment.clarification
              || 'Should I include personal Calendar events, or only academic ones?', 'Tendo local');
            return { ok: true, data: { chatId: selectedChatId,
              messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
          }
          if (summaryKind === 'catch_up') {
            catchupScope = scope;
            if (scope === 'all') {
              const all = allCatchupChanges();
              context = { ...context, catchupLastReadAt: all.lastReadAt, changes: all.changes };
            }
          }
          context = selectPaCalendarContext(context, judgment, scope);
          if (summaryKind === 'catch_up') {
            if (scope === 'academic') context = { ...context, catchupLastReadAt: academicReadAt,
              changes: context.changes.filter((change) => !academicReadAt || change.observedAt > academicReadAt) };
            const changedCalendarIds = new Set(context.changes.filter((change) => change.entityType === 'pa_calendar_event')
              .map((change) => change.entityId));
            const changedTitles = new Set(context.changes.filter((change) => change.entityType === 'pa_calendar_event')
              .map((change) => change.title));
            context = { ...context, calendarEvents: context.calendarEvents.filter((event) =>
              changedCalendarIds.has(createHash('sha256').update(`${event.calendarId}\0${event.id}`).digest('hex'))
              || changedTitles.has(event.summary)) };
          } else {
            context = { ...context, changes: [] };
          }
        }
      }
      if (catchUpRequest && !context.responseScope) context = catchupScope === 'all'
        ? { ...context, responseScope: 'all' }
        : { ...context, changes: academicChanges, catchupLastReadAt: academicReadAt, responseScope: 'academic' };
      if (fullCatchupRequest) {
        const unread = this.database.listPaActivityPage(accountId,
          this.database.getPaCatchupPosition(accountId, catchupScope), 0,
          { to: catchupCutoff }).total;
        if (unread > 40) {
          context = { ...context, catchupOverflow: { total: unread,
            scope: catchupScope, cutoffAt: catchupCutoff } };
        }
      }
      if (context.calendarUnavailable) context = { ...context,
        calendarEvents: [], calendars: [],
        changes: context.changes.filter((change) => change.entityType !== 'pa_calendar_event') };
      if (context.calendarUnavailable) {
        const status = this.calendar?.status?.(accountId);
        if (status?.ok && status.data.health?.message) context = { ...context, calendarFailureMessage: status.data.health.message };
      }
      if (model === PA_MODEL_IDS.fallback) context = { ...context,
        responseScope: explicitPersonal ? 'all' : 'academic' };
      for (let attempt = 0; attempt < 10; attempt += 1) {
        if (context.calendarUnavailable) {
          const status = this.calendar?.status?.(accountId);
          if (status?.ok && status.data.health?.message) context = { ...context, calendarFailureMessage: status.data.health.message };
        }
        tried.push(model);
        try {
          if (model === PA_MODEL_IDS.fallback
            && Math.ceil(JSON.stringify(context).length / 4) > MAX_GEMMA_INPUT_TOKENS) {
            this.database.addPaMessage(accountId, selectedChatId, 'assistant',
              'The available read-only model cannot check this much context at once. Ask about one course or item, or a shorter date range.',
              'Tendo local');
            return { ok: true, data: { chatId: selectedChatId,
              messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
          }
          options.onProgress?.('writing', 'Writing response', '');
          const generated = await this.generate(key, model, text.trim(), context, undefined,
            options.onProgress ? (delta) => options.onProgress?.('writing', 'Writing response', delta) : undefined,
            options.signal);
          if (generated.readTool) {
            const identity = JSON.stringify(generated.readTool);
            if (readRounds >= 6 || seenReadRequests.has(identity)) {
              this.database.addPaMessage(accountId, selectedChatId, 'assistant',
                'I could not check the whole request reliably. Narrow the date range or name the course or item you need.', 'Tendo local');
              return { ok: true, data: { chatId: selectedChatId, messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
            }
            seenReadRequests.add(identity);
            readRounds += 1;
            options.onProgress?.('reading', `Checking ${generated.readTool.kind.replaceAll('_', ' ')}`, '');
            if (generated.readTool.kind === 'calendar_list' && !context.calendarUnavailable) {
              const refreshed = calendarRefreshedThisTurn
                || (await this.calendar?.ensureFreshEvents(accountId, 0).catch(() => false) ?? true);
              calendarRefreshedThisTurn = refreshed;
              if (!refreshed) context = { ...context, calendarUnavailable: true,
                calendarEvents: [], calendars: [],
                changes: context.changes.filter((change) => change.entityType !== 'pa_calendar_event') };
            }
            const toolResult = runPaReadTool(this.database, accountId, generated.readTool, !context.calendarUnavailable);
            if (generated.readTool.kind === 'calendar_list'
              && /could not be refreshed|not connected/i.test(toolResult.error ?? '')) {
              context = { ...context, calendarUnavailable: true, calendarEvents: [], calendars: [],
                changes: context.changes.filter((change) => change.entityType !== 'pa_calendar_event') };
            }
            context = { ...context, toolResult, toolResults: [...(context.toolResults ?? []), toolResult] };
            continue;
          }
          const escalation = model === PA_MODEL_IDS.ordinary
            ? escalationPaModel(generated.needsEscalation, tried) : null;
          if (escalation) { model = escalation; continue; }
          const coverageResults = context.calendarUnavailable
            ? (context.toolResults ?? []).filter((result) => result.kind !== 'calendar_list')
            : context.toolResults ?? [];
          const requestedWindow = context.requestedWindow && context.calendarUnavailable
            ? { ...context.requestedWindow, requiredKinds: context.requestedWindow.requiredKinds
              .filter((kind) => kind !== 'calendar_list') } : context.requestedWindow;
          if (!paReadCoverageComplete(coverageResults)
            || requestedWindow && !paRequestedWindowCovered(coverageResults, requestedWindow)
            || context.catchupOverflow && !paCatchupReadCovered(coverageResults, context.catchupOverflow)) {
            this.database.addPaMessage(accountId, selectedChatId, 'assistant',
              context.catchupOverflow
                ? `I could not check all ${context.catchupOverflow.total} changes in one catch-up. Ask about a specific week or course. I have not marked them as read.`
                : context.requestedWindow
                ? `I could not check the whole ${context.requestedWindow.days}-day window reliably. Narrow the date range and ask again.`
                : 'I could not check every matching record reliably. Narrow the course or date range and ask again.',
              'Tendo local');
            return { ok: true, data: { chatId: selectedChatId,
              messages: this.database.listPaMessages(accountId, selectedChatId), modelId: 'Tendo local' } };
          }
          const answerText = context.calendarUnavailable
            && !/Google Calendar.*(?:unavailable|could not be checked|not checked)/i.test(generated.answer)
            ? `${generated.answer}\n\n${context.calendarFailureMessage ?? 'Google Calendar could not be checked.'} This answer uses Tendo records only.`
            : generated.answer;
          this.database.addPaMessage(accountId, selectedChatId, 'assistant', answerText, generated.modelId,
            capturePaSourceSnapshots(context, generated.sources ?? []));
          if (fullCatchupRequest && !context.calendarUnavailable && model !== PA_MODEL_IDS.fallback) {
            this.database.advancePaCatchupPosition(accountId, catchupCutoff, catchupScope);
            this.onLocalDataChanged(accountId);
          }
          return { ok: true, data: {
            chatId: selectedChatId,
            messages: this.database.listPaMessages(accountId, selectedChatId),
            modelId: generated.modelId,
          } };
        } catch (error) {
          if (!(error instanceof PaModelError)) throw error;
          const fallback = quotaFallbackPaModel({
            failedModel: model, failure: error.reason === 'daily_limit' ? 'daily_limit'
              : error.reason === 'minute_limit' ? 'minute_limit' : 'other',
            purpose: 'read_only', triedModels: tried,
            gemmaEnabled: this.database.getPaGemmaFallbackEnabled(),
            estimatedInputTokens: Math.ceil(JSON.stringify({ ...context, ...fallbackSample }).length / 4),
          });
          if (!fallback) throw error;
          model = fallback;
          if (fallback === PA_MODEL_IDS.fallback) context = { ...context, ...fallbackSample,
            responseScope: context.responseScope ?? (explicitPersonal ? 'all' : 'academic') };
        }
      }
      return { ok: false, code: 'INTERNAL', message: 'Tendo AI stopped after too many model attempts.' };
    } catch (error) {
      if (error instanceof PaModelError) {
        const message = error.reason === 'daily_limit' ? 'The available free models are out of daily requests.'
          : error.reason === 'minute_limit' ? 'Gemini is temporarily rate-limited. Try again shortly.'
            : error.reason === 'rejected_key' ? 'Google rejected the saved Gemini key.'
              : error.reason === 'network' ? 'Tendo AI could not reach Google.'
                : error.reason === 'stream_interrupted' ? 'Gemini stopped sending this answer before it finished. Retry this message.'
                  : error.reason === 'invalid_response' ? 'Gemini returned an answer Tendo could not verify. Retry this message.'
                    : 'Gemini could not complete this request. Try again later.';
        return { ok: false, code: error.reason === 'rejected_key' ? 'VALIDATION' : 'CONNECTIVITY', message };
      }
      return { ok: false, code: 'INTERNAL', message: 'Tendo AI could not complete this request.' };
    }
  }
}
