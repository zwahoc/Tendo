import type { CloudAuthInput, CloudConfigurationInput, CloudProfileRemovalInput, CloudStatus, CloudVerifiedDestructiveInput, SyncConflict, SyncConflictResolution, SyncState } from './sync';
export type { CloudAuthInput, CloudConfiguration, CloudConfigurationInput, CloudProfileRemovalInput, CloudProfileRemovalScope, CloudStatus, CloudVerifiedDestructiveInput, SyncConflict, SyncConflictResolution, SyncState } from './sync';
import type { PaAttachmentRequest, PaBrief, PaCalendarDraftInput, PaCalendarDraftQuestion, PaCalendarProposal, PaCalendarTimeQuestion, PaChatState, PaFollowUp, PaFollowUpProposal, PaGoogleEvent, PaGoogleStatus, PaGradeSettingsProposal, PaMarksBatch, PaMarksPlanProposal, PaMessage, PaNotificationBatch, PaPlannerBatch, PaPreferences, PaResultLabelProposal, PaRevisionBatch, PaSemesterProposal, PaSendResult, PaSourceCheck, PaSourceRef, PaStatus, PaStudyPlan, PaTurnProgress } from './pa';
import type { PaSchedulePlan } from './pa';
export type { PaAttachmentRequest, PaBrief, PaCalendarDraftInput, PaCalendarDraftQuestion, PaCalendarProposal, PaCalendarTimeQuestion, PaChat, PaChatState, PaFollowUp, PaFollowUpProposal, PaGoogleCalendar, PaGoogleEvent, PaGoogleStatus, PaGradeSettingsProposal, PaMarksBatch, PaMarksBatchItem, PaMarksPlanProposal, PaMemory, PaMessage, PaNotificationBatch, PaPlannerBatch, PaPlannerBatchItem, PaPreferences, PaResultLabelProposal, PaRevisionBatch, PaRevisionBatchItem, PaSemesterProposal, PaSendResult, PaSourceCheck, PaSourceRef, PaStatus, PaStudyPlan, PaTurnProgress } from './pa';

export type ConnectionState = 'online' | 'offline' | 'unknown';
export type WifiState = 'connected' | 'disconnected' | 'unknown';

export interface AccountSummary {
  id: string;
  label: string;
  studentId: string;
  fullName: string | null;
  email: string | null;
  campusCode: string | null;
  deviceId: string;
  deviceModel: string;
  deviceIdentitySetupPending?: boolean;
  sessionState: 'active' | 'expired' | 'logged_out' | 'reauth_required' | 'cloud_locked';
  lastUsedAt: string | null;
}

export interface LoginInput {
  label?: string;
  studentId: string;
  password: string;
  deviceId?: string;
  deviceModel?: string;
}

export interface TodayAttendance {
  courseCode: string;
  courseName: string;
  classType: 'lecture' | 'tutorial' | 'practical' | 'other';
  startsAt: string;
  endsAt: string;
  venue: string;
  lecturer: string;
  takenAt: string;
}

export interface CourseAttendance {
  courseCode: string;
  courseName: string;
  rate: number;
  passesUpstream: boolean;
}

export interface AttendanceTypeTotal {
  classType: TodayAttendance['classType'];
  present: number;
  absent: number;
  onLeave: number;
}

export interface AttendanceDetailRecord {
  courseCode: string;
  date: string;
  time: string;
  classType: TodayAttendance['classType'];
  status: 'attended' | 'missed' | 'on_leave' | 'unknown';
  name: string;
  remark: string;
}

export interface CourseAttendanceDetails {
  courseCode: string;
  totals: AttendanceTypeTotal[];
  records: AttendanceDetailRecord[];
  updatedAt: string;
}

export type SessionStatus =
  | 'scheduled'
  | 'attended'
  | 'missed'
  | 'on_leave'
  | 'cancelled'
  | 'replacement';

export interface ClassSession {
  id: string;
  accountId: string;
  courseCode: string;
  courseName: string;
  classType: TodayAttendance['classType'];
  startsAt: string;
  endsAt: string;
  venue: string;
  lecturer: string;
  status: SessionStatus;
  statusSource: 'upstream' | 'derived' | 'manual';
  durationMinutes: number;
  replacement: boolean;
  takenAt: string | null;
  attendanceDetail?: AttendanceDetailRecord | null;
}

export interface CourseCatalogEntry {
  courseCode: string;
  courseName: string | null;
  classTypes: TodayAttendance['classType'][];
  taskCount: number;
  pinned: boolean;
  source: 'tarumt' | 'manual' | 'mixed';
  updatedAt: string;
}

export interface LocalCourseInput {
  accountId: string;
  courseCode: string;
  courseName: string;
  classTypes: Array<'lecture' | 'tutorial' | 'practical'>;
  pinned?: boolean;
}

export interface ClassAbsenceAllowance {
  classType: TodayAttendance['classType'];
  typicalDurationMinutes: number;
  classesLeft: number;
}

export interface CourseMonitor extends CourseAttendance {
  ratePending?: boolean;
  scheduledHours: number;
  attendedHours: number;
  missedHours: number;
  remainingHours: number;
  absenceHoursLeft: number;
  absenceClassesLeft: ClassAbsenceAllowance[];
  upstreamTotals: AttendanceTypeTotal[];
  sessions: ClassSession[];
}

export interface MonitoringData {
  accountId: string;
  courses: CourseMonitor[];
  sessions: ClassSession[];
  updatedAt: string | null;
  source: 'live' | 'cached' | 'manual' | 'demo';
  message?: string;
}

export type PlannerType =
  | 'assignment'
  | 'midterm'
  | 'practical_test'
  | 'presentation'
  | 'fyp'
  | 'final_exam'
  | 'study_session'
  | 'special';
export type PlannerStatus = 'planned' | 'started' | 'submitted' | 'graded';
export type PlannerPriority = 'none' | 'low' | 'medium' | 'high';

export interface ReminderRule {
  id: string;
  amount: number;
  unit: 'minutes' | 'hours' | 'days' | 'weeks';
  atTime: string | null;
}

export interface NotificationPreferences {
  attendanceEnabled: boolean;
  attendanceMinutesBeforeEnd: number[];
  warningEnabled: boolean;
  criticalEnabled: boolean;
  customRate: { mode: 'below'; threshold: number } | { mode: 'between'; minimum: number; maximum: number } | null;
  healthyEnabled: boolean;
  examEnabled: boolean;
  examReminders: ReminderRule[];
  examPublishedEnabled: boolean;
  examDetailsEnabled: boolean;
  examChangedEnabled: boolean;
}

export interface ExamRecord {
  id: string;
  accountId: string;
  sessionDescription: string;
  candidateIndex: string | null;
  courseCode: string;
  courseName: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  summary: string;
  examCode: string;
  paperCode: string;
  venue: string | null;
  seatingRange: string | null;
  observedAt: string;
}

export interface ExamTimetable {
  accountId: string;
  availability: 'available' | 'pending' | 'unavailable';
  sessionDescription: string | null;
  candidateIndex: string | null;
  records: ExamRecord[];
  lastAttemptedAt: string | null;
  lastSuccessfulAt: string | null;
  message: string | null;
}

export type OfficialExamSnapshot = Omit<ExamRecord, 'id' | 'accountId'>;

export interface PlannerExamLink {
  examId: string;
  linkedAt: string;
  lastKnownDetails: OfficialExamSnapshot;
}

export interface SemesterWorkspace {
  id: string;
  accountId: string;
  label: string;
  sessionKey: string | null;
  identifierRevision?: string;
  status: 'current' | 'closed';
  createdAt: string;
  closedAt: string | null;
  updatedAt: string;
}

export interface SemesterArchive {
  semester: SemesterWorkspace;
  dashboard: DashboardData | null;
  courses: CourseCatalogEntry[];
  sessions: ClassSession[];
  receipts: AttendanceReceipt[];
  attendanceDetails: CourseAttendanceDetails[];
  plannerItems: PlannerItem[];
  gradeCourses: GradeCoursePlan[];
  gradeSettings: GradeSettings;
  officialResults: OfficialResults | null;
  exams: ExamTimetable;
}

export interface PlannerAttachmentReference {
  id: string;
  path: string;
  filename: string;
  sourceDeviceId: string;
  sourceDeviceLabel: string;
  accessible: boolean;
}

export interface PlannerItem {
  id: string;
  accountId: string;
  semesterId?: string;
  type: PlannerType;
  title: string;
  courseCode: string | null;
  dueDate: string;
  dueTime: string | null;
  priority: PlannerPriority;
  status: PlannerStatus;
  notes: string;
  link: string | null;
  submissionUrl: string | null;
  attachmentPaths: string[];
  attachmentReferences?: PlannerAttachmentReference[];
  pinnedAt?: string | null;
  remindersEnabled?: boolean;
  reminders?: ReminderRule[];
  notificationText?: string | null;
  officialExamLink?: PlannerExamLink;
  revisionForPlannerItemId?: string | null;
  studyDurationMinutes?: number | null;
  scheduleLink?: { planId: string; sessionId: string; mode: 'flexible' | 'recurring';
    calendarId: string | null; eventId: string | null; startsAt: string; endsAt: string } | null;
  createdAt: string;
  updatedAt: string;
}

export type NotificationNavigation =
  | { screen: 'pa'; action: 'pa_inbox'; accountId: string }
  | {
      screen: 'courses';
      action: 'attendance_entry';
      accountId: string;
      sessionId: string;
      courseCode: string;
      courseName: string;
      classType: ClassSession['classType'];
      startsAt: string;
      endsAt: string;
    }
  | { screen: 'courses'; action: 'session_details'; accountId: string; sessionId: string }
  | { screen: 'courses'; action: 'course_details'; accountId: string; courseCode: string }
  | { screen: 'planner'; action: 'planner_details'; accountId: string; itemId: string }
  | { screen: 'planner'; action: 'exam_details'; accountId: string; examId: string | null };

export interface GradeComponent {
  id: string;
  name: string;
  weight: number;
  score: number | null;
  expectedScore?: number | null;
  maximum: number | null;
  confirmed: boolean;
}

export interface GradeCoursePlan {
  id: string;
  accountId: string;
  courseCode: string;
  courseName: string;
  creditHours: number;
  targetPercent: number;
  finalExamWeight: number;
  projectedFinalPercent: number | null;
  manualGradePoint: number | null;
  componentWeightMode?: 'coursework';
  components: GradeComponent[];
  createdAt: string;
  updatedAt: string;
}

export interface GradeCourseResult {
  courseworkContribution: number;
  projectedCourseworkContribution: number;
  projectedCourseworkPercent: number | null;
  courseworkThresholdStatus: 'pending' | 'met' | 'failed' | 'not_applicable';
  finalThresholdStatus: 'pending' | 'met' | 'failed' | 'not_applicable';
  thresholdFailed: boolean;
  requiredFinalPercent: number | null;
  bestPossiblePercent: number;
  projectedOverallPercent: number | null;
  projectedLetter: string;
  projectedGradePoint: number | null;
  targetReachable: boolean;
}

export interface GradeSettings {
  priorCgpa: number;
  totalEarnedCredits: number;
  transferredCredits: number;
  otherUngradedCredits: number;
}

export interface GradeWorkspace {
  courses: GradeCoursePlan[];
  settings: GradeSettings;
  officialResults: OfficialResults | null;
}

export interface OfficialCourseResult {
  courseCode: string;
  courseName: string;
  grade: string;
  previousGrade: string;
  paperType: string;
  sitting: string;
  failed: boolean;
}

export interface OfficialTermResult {
  id: string;
  session: string;
  semesterCredits: string;
  totalEarnedCredits: string;
  examTypeCode: string;
  upstreamTermCode: string;
  customLabel?: string | null;
  gpa: string;
  cgpa: string;
  releaseDate: string;
  deanList: string;
  courses: OfficialCourseResult[];
}

export interface ResultTermLabelInput {
  accountId: string;
  session: string;
  label: string;
}

export interface OfficialResults {
  current: OfficialTermResult[];
  history: OfficialTermResult[];
  updatedAt: string;
  source: 'live' | 'cached' | 'demo';
  message?: string;
}

export interface AccountUpdateInput {
  accountId: string;
  label: string;
  deviceId: string;
  deviceModel: string;
}

export interface DeviceIdentityCompletionInput {
  accountId: string;
  keepGenerated: boolean;
  deviceId?: string;
  deviceModel?: string;
}

export interface AttendanceReceipt {
  id: string;
  accountId: string;
  code: string | null;
  courseCode: string;
  courseName: string;
  classDetails: string;
  lecturer: string;
  venue: string | null;
  classTime: string | null;
  classType?: TodayAttendance['classType'] | null;
  classStartsAt?: string | null;
  classEndsAt?: string | null;
  takenAt: string;
  percentageAfter: number | null;
  source: 'app_submission' | 'upstream_observed';
}

export type AttendanceHistoryClassType = 'lecture' | 'tutorial' | 'practical';

export interface AttendanceHistoryCursor {
  sortAt: string;
  id: string;
}

export interface AttendanceHistoryQuery {
  accountId: string;
  limit?: number;
  cursor?: AttendanceHistoryCursor | null;
  classType?: AttendanceHistoryClassType | null;
  from?: string | null;
  to?: string | null;
}

export interface AttendanceHistoryPage {
  items: AttendanceReceipt[];
  nextCursor: AttendanceHistoryCursor | null;
  hasMore: boolean;
}

export interface DashboardData {
  account: AccountSummary;
  connection: ConnectionState;
  wifi: WifiState;
  today: TodayAttendance[];
  todayPunchCount?: number | null;
  courses: CourseAttendance[];
  recentReceipts: AttendanceReceipt[];
  updatedAt: string | null;
  stale: boolean;
  message?: string;
  isDemo?: boolean;
}

export interface BootstrapResult {
  accounts: AccountSummary[];
  selectedAccountId: string | null;
  dashboard: DashboardData | null;
}

export interface ProfileRefreshResult {
  dashboard: DashboardData;
  issues: string[];
}

export type AppErrorCode =
  | 'AUTHENTICATION'
  | 'VALIDATION'
  | 'CONNECTIVITY'
  | 'TIMEOUT'
  | 'UPSTREAM_REJECTION'
  | 'PARSING'
  | 'INTERNAL';

export interface AppFailure {
  ok: false;
  code: AppErrorCode;
  message: string;
  details?: string;
}

export interface AppSuccess<T> {
  ok: true;
  data: T;
}

export type AppResult<T> = AppSuccess<T> | AppFailure;

export interface TendoApi {
  bootstrap(): Promise<AppResult<BootstrapResult>>;
  login(input: LoginInput): Promise<AppResult<DashboardData>>;
  selectAccount(accountId: string): Promise<AppResult<DashboardData>>;
  refreshDashboard(accountId: string): Promise<AppResult<DashboardData>>;
  refreshProfile(accountId: string): Promise<AppResult<ProfileRefreshResult>>;
  submitAttendance(accountId: string, code: string): Promise<AppResult<AttendanceReceipt>>;
  listAttendanceHistory(query: AttendanceHistoryQuery): Promise<AppResult<AttendanceHistoryPage>>;
  logout(accountId: string): Promise<AppResult<AccountSummary[]>>;
  updateAccount(input: AccountUpdateInput): Promise<AppResult<AccountSummary[]>>;
  completeDeviceIdentity(input: DeviceIdentityCompletionInput): Promise<AppResult<DashboardData>>;
  removeAccount(accountId: string, mode: 'archive' | 'delete'): Promise<AppResult<AccountSummary[]>>;
  getMonitoring(accountId: string, refresh?: boolean): Promise<AppResult<MonitoringData>>;
  saveManualSession(session: ClassSession): Promise<AppResult<MonitoringData>>;
  listCourses(accountId: string): Promise<AppResult<CourseCatalogEntry[]>>;
  saveLocalCourse(course: LocalCourseInput): Promise<AppResult<CourseCatalogEntry[]>>;
  setCoursePinned(accountId: string, courseCode: string, pinned: boolean): Promise<AppResult<CourseCatalogEntry[]>>;
  listPlannerItems(accountId: string): Promise<AppResult<PlannerItem[]>>;
  savePlannerItem(item: PlannerItem): Promise<AppResult<PlannerItem[]>>;
  trackExamInPlanner(accountId: string, examId: string, plannerItemId?: string | null): Promise<AppResult<PlannerItem[]>>;
  removePlannerItem(accountId: string, itemId: string): Promise<AppResult<PlannerItem[]>>;
  getCampusDetection(accountId: string): Promise<AppResult<boolean>>;
  setCampusDetection(accountId: string, enabled: boolean): Promise<AppResult<boolean>>;
  getNotificationPreferences(accountId: string): Promise<AppResult<NotificationPreferences>>;
  saveNotificationPreferences(accountId: string, preferences: NotificationPreferences): Promise<AppResult<NotificationPreferences>>;
  getExamTimetable(accountId: string, refresh?: boolean): Promise<AppResult<ExamTimetable>>;
  listSemesters(accountId: string): Promise<AppResult<SemesterWorkspace[]>>;
  setSemesterIdentifier(accountId: string, semesterId: string, identifier: string, confirmation: string): Promise<AppResult<SemesterWorkspace[]>>;
  getSemesterArchive(accountId: string, semesterId: string): Promise<AppResult<SemesterArchive>>;
  closeSemester(accountId: string, nextLabel: string): Promise<AppResult<SemesterWorkspace[]>>;
  selectPlannerAttachments(): Promise<AppResult<string[]>>;
  openPlannerAttachment(path: string): Promise<AppResult<null>>;
  openExternalUrl(url: string): Promise<AppResult<null>>;
  getGradeWorkspace(accountId: string, refreshOfficial?: boolean): Promise<AppResult<GradeWorkspace>>;
  saveGradeCourse(course: GradeCoursePlan): Promise<AppResult<GradeWorkspace>>;
  removeGradeCourse(accountId: string, courseId: string): Promise<AppResult<GradeWorkspace>>;
  saveGradeSettings(accountId: string, settings: GradeSettings): Promise<AppResult<GradeWorkspace>>;
  saveResultTermLabel(input: ResultTermLabelInput): Promise<AppResult<GradeWorkspace>>;
  getPaStatus(): Promise<AppResult<PaStatus>>;
  savePaApiKey(value: string): Promise<AppResult<PaStatus>>;
  clearPaApiKey(): Promise<AppResult<PaStatus>>;
  checkPaApiKey(): Promise<AppResult<{ modelId: string }>>;
  setPaGemmaFallback(enabled: boolean): Promise<AppResult<PaStatus>>;
  listPaChats(accountId: string): Promise<AppResult<PaChatState>>;
  createPaChat(accountId: string): Promise<AppResult<PaChatState>>;
  renamePaChat(accountId: string, chatId: string, title: string, expectedRevision: string): Promise<AppResult<PaChatState>>;
  suggestPaChatTitle(accountId: string, chatId: string): Promise<AppResult<{ title: string }>>;
  renamePaAssistant(accountId: string, name: string): Promise<AppResult<PaPreferences>>;
  onPaChatsChanged(listener: (accountId: string) => void): () => void;
  selectPaChat(accountId: string, chatId: string): Promise<AppResult<PaChatState>>;
  deletePaChat(accountId: string, chatId: string): Promise<AppResult<PaChatState>>;
  listPaMessages(accountId: string, chatId: string): Promise<AppResult<PaMessage[]>>;
  getPaPreferences(accountId: string): Promise<AppResult<PaPreferences>>;
  savePaPreferences(accountId: string, input: Pick<PaPreferences, 'assistantName' | 'dailyBriefEnabled' | 'dailyBriefTime'>
    & { importantChangesEnabled?: boolean }): Promise<AppResult<PaPreferences>>;
  listPaBriefs(accountId: string): Promise<AppResult<PaBrief[]>>;
  markPaBriefRead(accountId: string, date: string): Promise<AppResult<PaBrief[]>>;
  markAllPaInboxRead(accountId: string): Promise<AppResult<{ briefs: PaBrief[]; followUps: PaFollowUp[] }>>;
  sendPaMessage(accountId: string, chatId: string | null, text: string, page: 'courses' | 'planner' | 'marks', requestId?: string, retryLast?: boolean): Promise<AppResult<PaSendResult>>;
  reportPaAppliedAction(accountId: string, chatId: string, sourceMessageId: string): Promise<AppResult<{ ready: boolean; messages: PaMessage[] }>>;
  onPaTurnProgress(listener: (progress: PaTurnProgress) => void): () => void;
  listPaResultLabelProposals(accountId: string, chatId: string): Promise<AppResult<PaResultLabelProposal[]>>;
  applyPaResultLabelProposal(accountId: string, proposalId: string): Promise<AppResult<PaResultLabelProposal>>;
  dismissPaResultLabelProposal(accountId: string, proposalId: string): Promise<AppResult<PaResultLabelProposal>>;
  listPaGradeSettingsProposals(accountId: string, chatId: string): Promise<AppResult<PaGradeSettingsProposal[]>>;
  applyPaGradeSettingsProposal(accountId: string, proposalId: string): Promise<AppResult<PaGradeSettingsProposal>>;
  dismissPaGradeSettingsProposal(accountId: string, proposalId: string): Promise<AppResult<PaGradeSettingsProposal>>;
  onPaInboxChanged(listener: (accountId: string) => void): () => void;
  listPaFollowUps(accountId: string): Promise<AppResult<PaFollowUp[]>>;
  markPaFollowUpRead(accountId: string, id: string): Promise<AppResult<PaFollowUp[]>>;
  dismissPaFollowUp(accountId: string, id: string): Promise<AppResult<PaFollowUp[]>>;
  listPaFollowUpProposals(accountId: string, chatId: string): Promise<AppResult<PaFollowUpProposal[]>>;
  applyPaFollowUpProposal(accountId: string, proposalId: string): Promise<AppResult<PaFollowUpProposal>>;
  dismissPaFollowUpProposal(accountId: string, proposalId: string): Promise<AppResult<PaFollowUpProposal>>;
  processPaIncomingText(accountId: string, chatId: string | null, text: string, requestId?: string): Promise<AppResult<PaSendResult>>;
  processPaIncomingFile(accountId: string, chatId: string | null, requestId?: string): Promise<AppResult<PaSendResult | null>>;
  listPaAttachmentRequests(accountId: string, chatId: string): Promise<AppResult<PaAttachmentRequest[]>>;
  choosePaAttachment(accountId: string, requestId: string): Promise<AppResult<{ request: PaAttachmentRequest; batch: PaPlannerBatch } | null>>;
  listPaMarksPlanProposals(accountId: string, chatId: string): Promise<AppResult<PaMarksPlanProposal[]>>;
  applyPaMarksPlanProposal(accountId: string, proposalId: string, confirmation: string): Promise<AppResult<PaMarksPlanProposal>>;
  dismissPaMarksPlanProposal(accountId: string, proposalId: string): Promise<AppResult<PaMarksPlanProposal>>;
  listPaSemesterProposals(accountId: string, chatId: string): Promise<AppResult<PaSemesterProposal[]>>;
  applyPaSemesterProposal(accountId: string, proposalId: string, confirmation: string): Promise<AppResult<PaSemesterProposal>>;
  dismissPaSemesterProposal(accountId: string, proposalId: string): Promise<AppResult<PaSemesterProposal>>;
  listPaNotificationBatches(accountId: string, chatId: string): Promise<AppResult<PaNotificationBatch[]>>;
  applyPaNotificationBatch(accountId: string, batchId: string): Promise<AppResult<PaNotificationBatch>>;
  dismissPaNotificationBatch(accountId: string, batchId: string): Promise<AppResult<PaNotificationBatch>>;
  listPaMarksBatches(accountId: string, chatId: string): Promise<AppResult<PaMarksBatch[]>>;
  selectPaMarksBatchItem(accountId: string, batchId: string, itemId: string, selected: boolean): Promise<AppResult<PaMarksBatch>>;
  applyPaMarksBatch(accountId: string, batchId: string): Promise<AppResult<PaMarksBatch>>;
  dismissPaMarksBatch(accountId: string, batchId: string): Promise<AppResult<PaMarksBatch>>;
  listPaPlannerBatches(accountId: string, chatId: string): Promise<AppResult<PaPlannerBatch[]>>;
  selectPaPlannerBatchItem(accountId: string, batchId: string, itemId: string, selected: boolean): Promise<AppResult<PaPlannerBatch>>;
  applyPaPlannerBatch(accountId: string, batchId: string, confirmation: string): Promise<AppResult<PaPlannerBatch>>;
  dismissPaPlannerBatch(accountId: string, batchId: string): Promise<AppResult<PaPlannerBatch>>;
  listPaRevisionBatches(accountId: string, chatId: string): Promise<AppResult<PaRevisionBatch[]>>;
  listPaSchedulePlans(accountId: string, chatId: string): Promise<AppResult<PaSchedulePlan[]>>;
  applyPaSchedulePlan(accountId: string, planId: string): Promise<AppResult<PaSchedulePlan>>;
  pausePaSchedulePlan(accountId: string, planId: string): Promise<AppResult<PaSchedulePlan>>;
  dismissPaSchedulePlan(accountId: string, planId: string): Promise<AppResult<PaSchedulePlan>>;
  selectPaScheduleSession(accountId: string, planId: string, sessionId: string, selected: boolean): Promise<AppResult<PaSchedulePlan>>;
  updatePaRevisionBatch(accountId: string, batchId: string, itemId: string, input: {
    selected: boolean; copyToCalendar: boolean; calendarId: string | null;
    title: string; dueDate: string; dueTime: string; studyDurationMinutes: number;
  }): Promise<AppResult<PaRevisionBatch>>;
  applyPaRevisionBatch(accountId: string, batchId: string): Promise<AppResult<PaRevisionBatch>>;
  dismissPaRevisionBatch(accountId: string, batchId: string): Promise<AppResult<PaRevisionBatch>>;
  planPaStudy(accountId: string, chatId: string, plannerItemId: string, durationMinutes: number): Promise<AppResult<PaStudyPlan>>;
  answerPaCalendarTime(accountId: string, question: PaCalendarTimeQuestion, decision: 'busy' | 'reminder'): Promise<AppResult<null>>;
  listPaCalendarProposals(accountId: string, chatId: string): Promise<AppResult<PaCalendarProposal[]>>;
  proposePaCalendarAction(accountId: string, chatId: string, draft: PaCalendarDraftInput): Promise<AppResult<PaCalendarProposal | PaCalendarDraftQuestion>>;
  applyPaCalendarProposal(accountId: string, proposalId: string): Promise<AppResult<PaCalendarProposal>>;
  dismissPaCalendarProposal(accountId: string, proposalId: string): Promise<AppResult<PaCalendarProposal>>;
  getPaGoogleStatus(accountId: string): Promise<AppResult<PaGoogleStatus>>;
  checkPaGoogleHealth(accountId: string, retry?: boolean): Promise<AppResult<PaGoogleStatus>>;
  reconnectPaGoogle(accountId: string): Promise<AppResult<PaGoogleStatus>>;
  cancelPaGoogleReconnect(accountId: string): Promise<AppResult<null>>;
  onPaGoogleHealthChanged(listener: (accountId: string) => void): () => void;
  connectPaGoogle(accountId: string): Promise<AppResult<PaGoogleStatus>>;
  refreshPaGoogleCalendars(accountId: string): Promise<AppResult<PaGoogleStatus>>;
  selectPaGoogleCalendars(accountId: string, calendarIds: string[]): Promise<AppResult<PaGoogleStatus>>;
  refreshPaGoogleEvents(accountId: string): Promise<AppResult<PaGoogleEvent[]>>;
  getPaGoogleEventLink(accountId: string, calendarId: string, eventId: string): Promise<AppResult<string>>;
  checkPaSource(accountId: string, source: PaSourceRef): Promise<AppResult<PaSourceCheck>>;
  stopPaMessage(accountId: string): Promise<AppResult<null>>;
  disconnectPaGoogle(accountId: string): Promise<AppResult<PaGoogleStatus>>;
  getCloudStatus(): Promise<AppResult<CloudStatus>>;
  configureCloud(input: CloudConfigurationInput): Promise<AppResult<CloudStatus>>;
  clearCloudConfiguration(): Promise<AppResult<CloudStatus>>;
  signUpCloud(input: CloudAuthInput): Promise<AppResult<CloudStatus>>;
  signInCloud(input: CloudAuthInput): Promise<AppResult<CloudStatus>>;
  signOutCloud(): Promise<AppResult<CloudStatus>>;
  linkCloudTarumtProfile(accountId: string): Promise<AppResult<CloudStatus>>;
  removeCloudTarumtProfile(input: CloudProfileRemovalInput): Promise<AppResult<CloudStatus>>;
  syncCloudNow(accountId: string): Promise<AppResult<SyncState>>;
  listCloudConflicts(accountId: string): Promise<AppResult<SyncConflict[]>>;
  resolveCloudConflict(accountId: string, conflictId: string, resolution: SyncConflictResolution): Promise<AppResult<SyncConflict[]>>;
  pauseCloudSync(): Promise<AppResult<CloudStatus>>;
  resumeCloudSync(): Promise<AppResult<CloudStatus>>;
  onCloudDataChanged(listener: (accountId: string) => void): () => void;
  useCloudOnDevice(confirmation: string): Promise<AppResult<CloudStatus>>;
  replaceCloudWithDevice(input: CloudVerifiedDestructiveInput): Promise<AppResult<CloudStatus>>;
  resetThisDevice(confirmation: string): Promise<AppResult<null>>;
  eraseCloudWorkspace(input: CloudVerifiedDestructiveInput): Promise<AppResult<null>>;
  onCloudReset(listener: () => void): () => void;
  copyCloudSetupSql(): Promise<AppResult<null>>;
  openCloudSqlEditor(): Promise<AppResult<null>>;
  consumeNotificationNavigation(): Promise<NotificationNavigation | null>;
  onNotificationNavigation(listener: (navigation: NotificationNavigation) => void): () => void;
}

export const IPC_CHANNELS = {
  bootstrap: 'app:bootstrap',
  login: 'accounts:login',
  selectAccount: 'accounts:select',
  refreshDashboard: 'dashboard:refresh',
  refreshProfile: 'profile:refresh',
  submitAttendance: 'attendance:submit',
  listAttendanceHistory: 'attendance:list-history',
  logout: 'accounts:logout',
  updateAccount: 'accounts:update',
  completeDeviceIdentity: 'accounts:complete-device-identity',
  removeAccount: 'accounts:remove',
  getMonitoring: 'monitoring:get',
  saveManualSession: 'monitoring:save-manual-session',
  listCourses: 'courses:list',
  saveLocalCourse: 'courses:save-local',
  setCoursePinned: 'courses:set-pinned',
  listPlannerItems: 'planner:list',
  savePlannerItem: 'planner:save',
  trackExamInPlanner: 'planner:track-exam',
  removePlannerItem: 'planner:remove',
  getCampusDetection: 'campus:get-detection',
  setCampusDetection: 'campus:set-detection',
  getNotificationPreferences: 'notifications:get-preferences',
  saveNotificationPreferences: 'notifications:save-preferences',
  getExamTimetable: 'exams:get-timetable',
  listSemesters: 'semesters:list',
  setSemesterIdentifier: 'semesters:set-identifier',
  getSemesterArchive: 'semesters:get-archive',
  closeSemester: 'semesters:close',
  selectPlannerAttachments: 'planner:select-attachments',
  openPlannerAttachment: 'planner:open-attachment',
  openExternalUrl: 'app:open-external-url',
  getGradeWorkspace: 'grades:get',
  saveGradeCourse: 'grades:save-course',
  removeGradeCourse: 'grades:remove-course',
  saveGradeSettings: 'grades:save-settings',
  saveResultTermLabel: 'grades:save-result-term-label',
  getPaStatus: 'pa:get-status',
  savePaApiKey: 'pa:save-api-key',
  clearPaApiKey: 'pa:clear-api-key',
  checkPaApiKey: 'pa:check-api-key',
  setPaGemmaFallback: 'pa:set-gemma-fallback',
  listPaChats: 'pa:list-chats',
  createPaChat: 'pa:create-chat',
  renamePaChat: 'pa:rename-chat',
  suggestPaChatTitle: 'pa:suggest-chat-title',
  renamePaAssistant: 'pa:rename-assistant',
  paChatsChanged: 'pa:chats-changed',
  selectPaChat: 'pa:select-chat',
  deletePaChat: 'pa:delete-chat',
  listPaMessages: 'pa:list-messages',
  getPaPreferences: 'pa:get-preferences',
  savePaPreferences: 'pa:save-preferences',
  listPaBriefs: 'pa:list-briefs',
  markPaBriefRead: 'pa:mark-brief-read',
  markAllPaInboxRead: 'pa:mark-all-inbox-read',
  sendPaMessage: 'pa:send-message',
  reportPaAppliedAction: 'pa:report-applied-action',
  paTurnProgress: 'pa:turn-progress',
  listPaResultLabelProposals: 'pa:list-result-label-proposals',
  applyPaResultLabelProposal: 'pa:apply-result-label-proposal',
  dismissPaResultLabelProposal: 'pa:dismiss-result-label-proposal',
  listPaGradeSettingsProposals: 'pa:list-grade-settings-proposals',
  applyPaGradeSettingsProposal: 'pa:apply-grade-settings-proposal',
  dismissPaGradeSettingsProposal: 'pa:dismiss-grade-settings-proposal',
  paInboxChanged: 'pa:inbox-changed',
  listPaFollowUps: 'pa:list-follow-ups',
  markPaFollowUpRead: 'pa:mark-follow-up-read',
  dismissPaFollowUp: 'pa:dismiss-follow-up',
  listPaFollowUpProposals: 'pa:list-follow-up-proposals',
  applyPaFollowUpProposal: 'pa:apply-follow-up-proposal',
  dismissPaFollowUpProposal: 'pa:dismiss-follow-up-proposal',
  processPaIncomingText: 'pa:process-incoming-text',
  processPaIncomingFile: 'pa:process-incoming-file',
  listPaAttachmentRequests: 'pa:list-attachment-requests',
  choosePaAttachment: 'pa:choose-attachment',
  listPaMarksPlanProposals: 'pa:list-marks-plan-proposals',
  applyPaMarksPlanProposal: 'pa:apply-marks-plan-proposal',
  dismissPaMarksPlanProposal: 'pa:dismiss-marks-plan-proposal',
  listPaSemesterProposals: 'pa:list-semester-proposals',
  applyPaSemesterProposal: 'pa:apply-semester-proposal',
  dismissPaSemesterProposal: 'pa:dismiss-semester-proposal',
  listPaNotificationBatches: 'pa:list-notification-batches',
  applyPaNotificationBatch: 'pa:apply-notification-batch',
  dismissPaNotificationBatch: 'pa:dismiss-notification-batch',
  listPaMarksBatches: 'pa:list-marks-batches',
  selectPaMarksBatchItem: 'pa:select-marks-batch-item',
  applyPaMarksBatch: 'pa:apply-marks-batch',
  dismissPaMarksBatch: 'pa:dismiss-marks-batch',
  listPaPlannerBatches: 'pa:list-planner-batches',
  selectPaPlannerBatchItem: 'pa:select-planner-batch-item',
  applyPaPlannerBatch: 'pa:apply-planner-batch',
  dismissPaPlannerBatch: 'pa:dismiss-planner-batch',
  listPaRevisionBatches: 'pa:list-revision-batches',
  listPaSchedulePlans: 'pa:list-schedule-plans',
  applyPaSchedulePlan: 'pa:apply-schedule-plan',
  pausePaSchedulePlan: 'pa:pause-schedule-plan',
  dismissPaSchedulePlan: 'pa:dismiss-schedule-plan',
  selectPaScheduleSession: 'pa:select-schedule-session',
  updatePaRevisionBatch: 'pa:update-revision-batch',
  applyPaRevisionBatch: 'pa:apply-revision-batch',
  dismissPaRevisionBatch: 'pa:dismiss-revision-batch',
  planPaStudy: 'pa:plan-study',
  answerPaCalendarTime: 'pa:answer-calendar-time',
  listPaCalendarProposals: 'pa:list-calendar-proposals',
  proposePaCalendarAction: 'pa:propose-calendar-action',
  applyPaCalendarProposal: 'pa:apply-calendar-proposal',
  dismissPaCalendarProposal: 'pa:dismiss-calendar-proposal',
  getPaGoogleStatus: 'pa-google:get-status',
  checkPaGoogleHealth: 'pa-google:check-health',
  reconnectPaGoogle: 'pa-google:reconnect',
  cancelPaGoogleReconnect: 'pa-google:cancel-reconnect',
  paGoogleHealthChanged: 'pa-google:health-changed',
  connectPaGoogle: 'pa-google:connect',
  refreshPaGoogleCalendars: 'pa-google:refresh-calendars',
  selectPaGoogleCalendars: 'pa-google:select-calendars',
  refreshPaGoogleEvents: 'pa-google:refresh-events',
  getPaGoogleEventLink: 'pa-google:get-event-link',
  checkPaSource: 'pa:check-source',
  stopPaMessage: 'pa:stop-message',
  disconnectPaGoogle: 'pa-google:disconnect',
  getCloudStatus: 'cloud:get-status',
  configureCloud: 'cloud:configure',
  clearCloudConfiguration: 'cloud:clear-configuration',
  signUpCloud: 'cloud:sign-up',
  signInCloud: 'cloud:sign-in',
  signOutCloud: 'cloud:sign-out',
  linkCloudTarumtProfile: 'cloud:link-tarumt-profile',
  removeCloudTarumtProfile: 'cloud:remove-tarumt-profile',
  syncCloudNow: 'cloud:sync-now',
  listCloudConflicts: 'cloud:list-conflicts',
  resolveCloudConflict: 'cloud:resolve-conflict',
  pauseCloudSync: 'cloud:pause-sync',
  resumeCloudSync: 'cloud:resume-sync',
  cloudDataChanged: 'cloud:data-changed',
  useCloudOnDevice: 'cloud:use-cloud-on-device',
  replaceCloudWithDevice: 'cloud:replace-with-device',
  resetThisDevice: 'cloud:reset-device',
  eraseCloudWorkspace: 'cloud:erase-workspace',
  cloudReset: 'cloud:reset',
  copyCloudSetupSql: 'cloud:copy-setup-sql',
  openCloudSqlEditor: 'cloud:open-sql-editor',
  consumeNotificationNavigation: 'notifications:consume-navigation',
  notificationNavigation: 'notifications:navigate',
} as const;
