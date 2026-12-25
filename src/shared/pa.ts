import type { GradeCoursePlan, GradeSettings, NotificationPreferences, PlannerItem } from './contracts';

export type PaMessageRole = 'user' | 'assistant';

export interface PaSourceRef {
  kind: 'planner' | 'marks' | 'exam' | 'class' | 'calendar' | 'archive';
  id: string;
  label: string;
  calendarId?: string;
  snapshot?: {
    checkedAt: string;
    fields: Array<{ label: string; value: string }>;
    calendarId?: string;
  };
}

export interface PaSourceCheck {
  status: 'current' | 'changed' | 'removed' | 'unavailable' | 'unknown';
  checkedAt: string;
  fields: Array<{ label: string; value: string }>;
}

export interface PaChat {
  id: string;
  accountId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  latestUserPrompt?: string;
  titleRevision?: string;
}

export interface PaMessage {
  id: string;
  accountId: string;
  chatId: string;
  role: PaMessageRole;
  text: string;
  modelId: string | null;
  sources: PaSourceRef[];
  createdAt: string;
  actionRefs?: PaActionRef[];
}

export type PaActionKind = 'revisionBatch' | 'plannerBatch' | 'marksBatch' | 'marksPlanProposal'
  | 'attachmentRequest' | 'followUpProposal' | 'gradeSettingsProposal' | 'resultLabelProposal'
  | 'notificationBatch' | 'semesterProposal' | 'calendarProposal' | 'schedulePlan';

export interface PaScheduleIntent {
  mode: 'flexible' | 'recurring' | 'clarify'; title: string; startDate: string; endDate: string;
  durationMinutes: number; sessionsPerDay: number;
  earliest: string; latest: string; fixedTimes: string[];
  excludedTimes: Array<{ start: string; end: string }>;
  weekdays: number[]; frequency: 'daily' | 'weekly' | 'monthly' | 'yearly'; interval: number;
  planner: boolean; calendar: boolean; calendarId: string; clarification: string;
}
export interface PaScheduleSession {
  id: string; date: string; startsAt: string; endsAt: string; selected: boolean;
  plannerItem: PlannerItem; calendarEventId: string; seriesIndex: number;
  plannerState: 'pending' | 'applied' | 'skipped'; error: string | null;
}
export interface PaScheduleCalendarJob {
  id: string; title: string; startsAt: string; endsAt: string; recurrence: string[];
  sessionIds: string[]; state: 'pending' | 'applied' | 'skipped'; attemptedAt: string | null; error: string | null;
}
export interface PaSchedulePlan {
  id: string; accountId: string; chatId: string; semesterId: string; prompt: string; createdAt: string;
  state: 'pending' | 'queued' | 'running' | 'paused' | 'applied' | 'dismissed';
  intent: PaScheduleIntent; sessions: PaScheduleSession[]; jobs: PaScheduleCalendarJob[];
  approvedAt: string | null; error: string | null; supersededBy?: string;
  calendarChecked: boolean; finishedAt: string | null;
}

export interface PaActionRef {
  kind: PaActionKind;
  id: string;
}

export interface PaMemory {
  id: string;
  accountId: string;
  sourceChatId: string | null;
  text: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaActivity {
  id: string;
  accountId: string;
  entityType: string;
  entityId: string;
  title: string;
  kind: 'created' | 'updated' | 'removed';
  observedAt: string;
}

export interface PaStatus {
  hasApiKey: boolean;
  gemmaFallbackEnabled: boolean;
}

export interface PaPreferences {
  assistantName: string;
  dailyBriefEnabled: boolean;
  dailyBriefTime: string;
  importantChangesEnabled?: boolean;
  timeZone: string;
  updatedAt: string;
}

export interface PaBrief {
  accountId: string;
  date: string;
  text: string;
  modelId: string;
  generatedAt: string;
  readAt: string | null;
}

export interface PaCalendarProposal {
  id: string;
  accountId: string;
  chatId: string;
  kind: 'create' | 'move' | 'delete';
  calendarId: string;
  eventId: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
  previousStartsAt: string | null;
  previousEndsAt: string | null;
  expectedEtag: string | null;
  sourcePlannerItemId: string | null;
  sourcePlannerUpdatedAt: string | null;
  createdAt: string;
  expiresAt: string;
  state: 'pending' | 'applied' | 'dismissed';
  supersededBy?: string;
  lastApplyError?: string | null;
  appliedEventId: string | null;
  deletion?: PaCalendarDeletion;
}

export type PaCalendarDeleteScope = 'single' | 'occurrence' | 'following' | 'series';
export const PA_CALENDAR_DELETE_SCOPE_LABELS: Record<PaCalendarDeleteScope, string> = {
  single: 'This event only', occurrence: 'This occurrence only',
  following: 'This occurrence and all following occurrences',
  series: 'The entire recurring series, including past occurrences',
};
export interface PaCalendarDeletion {
  scope: PaCalendarDeleteScope;
  targetId: string;
  selectedEtag: string;
  originalStartsAt: string;
  calendarName: string;
  sendUpdates: 'all' | 'none';
  guestCount: number;
  organizerIsSelf: boolean;
  seriesId?: string;
  seriesEtag?: string;
  inspectedExceptions?: Array<{ id: string; etag: string }>;
  beforeRecurrence: string[];
  afterRecurrence: string[] | null;
  exceptions: Array<{ id: string; etag: string; originalStartsAt: string; title: string; applied: boolean }>;
  attemptedAt?: string;
  parentApplied?: boolean;
  outcome?: 'deleted' | 'already_absent' | 'verified_after_attempt';
}

export interface PaStudyPlan {
  plannerItemId: string;
  title: string;
  explanation: string;
  modelId: string;
  slots: Array<{ startsAt: string; endsAt: string }>;
  clarification?: PaCalendarTimeQuestion;
}

export interface PaCalendarTimeQuestion {
  calendarId: string;
  eventId: string;
  summary: string;
  startsAt: string;
  endsAt: string;
}

export interface PaCalendarDraftInput {
  kind: 'create' | 'move' | 'delete';
  calendarId: string;
  eventId?: string;
  title?: string;
  startsAt: string;
  endsAt: string;
  sourcePlannerItemId?: string | null;
  deleteScope?: PaCalendarDeleteScope;
  sendUpdates?: 'all' | 'none';
}

export interface PaCalendarDraftQuestion {
  kind: 'time_clarification';
  event: PaCalendarTimeQuestion;
  draft: PaCalendarDraftInput;
}

export interface PaChatState {
  chats: PaChat[];
  selectedChatId: string | null;
}

export interface PaSendResult {
  chatId: string;
  messages: PaMessage[];
  modelId: string;
  followUpsChanged?: boolean;
  calendarProposalId?: string;
  calendarQuestion?: PaCalendarDraftQuestion;
  revisionBatchId?: string;
  revisionTimeQuestion?: PaCalendarTimeQuestion;
  plannerBatchId?: string;
  marksBatchId?: string;
  marksPlanProposalId?: string;
  attachmentRequestId?: string;
  followUpProposalId?: string;
  gradeSettingsProposalId?: string;
  resultLabelProposalId?: string;
  notificationBatchId?: string;
  semesterProposalId?: string;
  schedulePlanId?: string;
}

export type PaFollowUpCondition = 'time' | 'exam_venue' | 'exam_seating' | 'exam_index';

export interface PaFollowUp {
  id: string;
  accountId: string;
  text: string;
  condition: PaFollowUpCondition;
  dueAt: string | null;
  courseCode: string | null;
  state: 'pending' | 'delivered' | 'dismissed';
  createdAt: string;
  updatedAt: string;
  deliveredAt: string | null;
  readAt: string | null;
}

export interface PaFollowUpProposal {
  id: string;
  accountId: string;
  chatId: string;
  createdAt: string;
  state: 'pending' | 'applied' | 'dismissed';
  followUp: PaFollowUp;
}

export interface PaGradeSettingsProposal {
  id: string;
  accountId: string;
  chatId: string;
  semesterId: string;
  createdAt: string;
  state: 'pending' | 'applied' | 'failed' | 'dismissed';
  supersededBy?: string;
  before: GradeSettings;
  after: GradeSettings;
  error: string | null;
}

export interface PaResultLabelProposal {
  id: string;
  accountId: string;
  chatId: string;
  semesterId: string;
  session: string;
  before: string;
  after: string;
  createdAt: string;
  state: 'pending' | 'applied' | 'failed' | 'dismissed';
  supersededBy?: string;
  error: string | null;
}

export interface PaSemesterProposal {
  id: string;
  accountId: string;
  chatId: string;
  prompt: string;
  createdAt: string;
  state: 'pending' | 'applying' | 'applied' | 'failed' | 'dismissed';
  supersededBy?: string;
  currentSemesterId: string;
  currentLabel: string;
  nextLabel: string;
  snapshotHash: string;
  counts: { courses: number; classes: number; plannerItems: number; gradePlans: number; attendanceRecords: number; exams: number };
  applyStartedAt: string | null;
  error: string | null;
}

export interface PaNotificationBatch {
  id: string;
  accountId: string;
  chatId: string;
  prompt: string;
  createdAt: string;
  state: 'pending' | 'applying' | 'applied' | 'failed' | 'dismissed';
  supersededBy?: string;
  before: NotificationPreferences;
  after: NotificationPreferences;
  error: string | null;
}

export interface PaMarksBatchItem {
  id: string;
  before: GradeCoursePlan;
  after: GradeCoursePlan;
  selected: boolean;
  state: 'pending' | 'applied' | 'failed';
  error: string | null;
}

export interface PaMarksBatch {
  id: string;
  accountId: string;
  chatId: string;
  semesterId: string;
  prompt: string;
  createdAt: string;
  state: 'pending' | 'applying' | 'partial' | 'applied' | 'dismissed';
  supersededBy?: string;
  items: PaMarksBatchItem[];
}

export interface PaMarksPlanProposal {
  id: string;
  accountId: string;
  chatId: string;
  prompt: string;
  createdAt: string;
  semesterId: string;
  kind: 'create' | 'delete';
  before: GradeCoursePlan | null;
  after: GradeCoursePlan | null;
  state: 'pending' | 'applying' | 'applied' | 'failed' | 'dismissed';
  supersededBy?: string;
  applyStartedAt: string | null;
  error: string | null;
}

export interface PaAttachmentRequest {
  id: string;
  accountId: string;
  chatId: string;
  plannerItemId: string;
  plannerItemTitle: string;
  plannerUpdatedAt: string;
  createdAt: string;
  state: 'awaiting_file' | 'prepared' | 'dismissed';
  supersededBy?: string;
  plannerBatchId: string | null;
}

export interface PaPlannerBatchItem {
  id: string;
  kind: 'save' | 'remove';
  before: PlannerItem | null;
  after: PlannerItem | null;
  evictedPin: { id: string; title: string; updatedAt: string } | null;
  selected: boolean;
  state: 'pending' | 'applied' | 'failed';
  error: string | null;
}

export interface PaPlannerBatch {
  id: string;
  accountId: string;
  chatId: string;
  semesterId: string;
  prompt: string;
  createdAt: string;
  state: 'pending' | 'applying' | 'partial' | 'applied' | 'dismissed';
  supersededBy?: string;
  items: PaPlannerBatchItem[];
}

export interface PaRevisionBatchItem {
  id: string;
  examPlannerItemId: string;
  examTitle: string;
  examUpdatedAt: string;
  plannerItem: PlannerItem;
  selected: boolean;
  copyToCalendar: boolean;
  calendarId: string | null;
  plannerState: 'pending' | 'applied' | 'failed';
  calendarState: 'pending' | 'applied' | 'failed' | 'skipped';
  calendarProposalId: string | null;
  error: string | null;
}

export interface PaRevisionBatch {
  id: string;
  accountId: string;
  chatId: string;
  prompt: string;
  createdAt: string;
  state: 'pending' | 'applying' | 'applied' | 'partial' | 'dismissed';
  supersededBy?: string;
  items: PaRevisionBatchItem[];
}

export interface PaTurnProgress {
  requestId: string;
  phase: 'reading' | 'checking_calendar' | 'planning' | 'writing';
  text: string;
  delta?: string;
}

export interface PaGoogleCalendar {
  id: string;
  name: string;
  accessRole: string;
  selected: boolean;
}

export interface PaGoogleEvent {
  id: string;
  calendarId: string;
  summary: string;
  description: string | null;
  location: string | null;
  transparency?: 'opaque' | 'transparent' | null;
  startsAt: string;
  endsAt: string;
  etag: string | null;
  status: string;
  recurringEventId: string | null;
  updatedAt: string;
}

export interface PaGoogleStatus {
  connected: boolean;
  calendars: PaGoogleCalendar[];
  lastSyncedAt: string | null;
  health?: PaGoogleHealth;
}

export interface PaGoogleHealth {
  state: 'disconnected' | 'checking' | 'healthy' | 'reconnect_required' | 'temporarily_unavailable' | 'setup_problem';
  checkedAt: string | null;
  reason: string | null;
  message: string | null;
  selectionRequired?: boolean;
}
