import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type AppResult,
  type AttendanceReceipt,
  type AttendanceHistoryPage,
  type AttendanceHistoryQuery,
  type BootstrapResult,
  type DashboardData,
  type LoginInput,
  type LocalCourseInput,
  type TendoApi,
  type AccountSummary,
  type AccountUpdateInput,
  type DeviceIdentityCompletionInput,
  type ClassSession,
  type CloudAuthInput,
  type CloudConfigurationInput,
  type CloudProfileRemovalInput,
  type CloudStatus,
  type CloudVerifiedDestructiveInput,
  type SyncConflict,
  type SyncConflictResolution,
  type SyncState,
  type CourseCatalogEntry,
  type GradeCoursePlan,
  type GradeSettings,
  type GradeWorkspace,
  type MonitoringData,
  type NotificationNavigation,
  type NotificationPreferences,
  type ExamTimetable,
  type SemesterArchive,
  type SemesterWorkspace,
  type PlannerItem,
  type ProfileRefreshResult,
  type ResultTermLabelInput,
  type PaTurnProgress,
  type PaSourceRef,
  type PaSourceCheck,
} from '../shared/contracts';

const api: TendoApi = {
  bootstrap: () => ipcRenderer.invoke(IPC_CHANNELS.bootstrap) as Promise<AppResult<BootstrapResult>>,
  login: (input: LoginInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.login, input) as Promise<AppResult<DashboardData>>,
  selectAccount: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.selectAccount, accountId) as Promise<AppResult<DashboardData>>,
  refreshDashboard: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.refreshDashboard, accountId) as Promise<AppResult<DashboardData>>,
  refreshProfile: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.refreshProfile, accountId) as Promise<AppResult<ProfileRefreshResult>>,
  submitAttendance: (accountId: string, code: string) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.submitAttendance,
      accountId,
      code,
    ) as Promise<AppResult<AttendanceReceipt>>,
  listAttendanceHistory: (query: AttendanceHistoryQuery) =>
    ipcRenderer.invoke(IPC_CHANNELS.listAttendanceHistory, query) as Promise<AppResult<AttendanceHistoryPage>>,
  logout: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.logout, accountId) as Promise<AppResult<AccountSummary[]>>,
  updateAccount: (input: AccountUpdateInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.updateAccount, input) as Promise<AppResult<AccountSummary[]>>,
  completeDeviceIdentity: (input: DeviceIdentityCompletionInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.completeDeviceIdentity, input) as Promise<AppResult<DashboardData>>,
  removeAccount: (accountId: string, mode: 'archive' | 'delete') =>
    ipcRenderer.invoke(IPC_CHANNELS.removeAccount, accountId, mode) as Promise<AppResult<AccountSummary[]>>,
  getMonitoring: (accountId: string, refresh?: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.getMonitoring, accountId, refresh) as Promise<AppResult<MonitoringData>>,
  saveManualSession: (session: ClassSession) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveManualSession, session) as Promise<AppResult<MonitoringData>>,
  listCourses: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.listCourses, accountId) as Promise<AppResult<CourseCatalogEntry[]>>,
  saveLocalCourse: (course: LocalCourseInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveLocalCourse, course) as Promise<AppResult<CourseCatalogEntry[]>>,
  setCoursePinned: (accountId: string, courseCode: string, pinned: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.setCoursePinned, accountId, courseCode, pinned) as Promise<AppResult<CourseCatalogEntry[]>>,
  listPlannerItems: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.listPlannerItems, accountId) as Promise<AppResult<PlannerItem[]>>,
  savePlannerItem: (item: PlannerItem) =>
    ipcRenderer.invoke(IPC_CHANNELS.savePlannerItem, item) as Promise<AppResult<PlannerItem[]>>,
  trackExamInPlanner: (accountId: string, examId: string, plannerItemId?: string | null) =>
    ipcRenderer.invoke(IPC_CHANNELS.trackExamInPlanner, accountId, examId, plannerItemId) as Promise<AppResult<PlannerItem[]>>,
  removePlannerItem: (accountId: string, itemId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.removePlannerItem, accountId, itemId) as Promise<AppResult<PlannerItem[]>>,
  getCampusDetection: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.getCampusDetection, accountId),
  setCampusDetection: (accountId: string, enabled: boolean) => ipcRenderer.invoke(IPC_CHANNELS.setCampusDetection, accountId, enabled),
  getNotificationPreferences: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.getNotificationPreferences, accountId) as Promise<AppResult<NotificationPreferences>>,
  saveNotificationPreferences: (accountId: string, preferences: NotificationPreferences) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveNotificationPreferences, accountId, preferences) as Promise<AppResult<NotificationPreferences>>,
  getExamTimetable: (accountId: string, refresh?: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.getExamTimetable, accountId, refresh) as Promise<AppResult<ExamTimetable>>,
  listSemesters: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.listSemesters, accountId) as Promise<AppResult<SemesterWorkspace[]>>,
  setSemesterIdentifier: (accountId: string, semesterId: string, identifier: string, confirmation: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.setSemesterIdentifier, accountId, semesterId, identifier, confirmation),
  getSemesterArchive: (accountId: string, semesterId: string) => ipcRenderer.invoke(IPC_CHANNELS.getSemesterArchive, accountId, semesterId) as Promise<AppResult<SemesterArchive>>,
  closeSemester: (accountId: string, nextLabel: string) => ipcRenderer.invoke(IPC_CHANNELS.closeSemester, accountId, nextLabel) as Promise<AppResult<SemesterWorkspace[]>>,
  selectPlannerAttachments: () =>
    ipcRenderer.invoke(IPC_CHANNELS.selectPlannerAttachments) as Promise<AppResult<string[]>>,
  openPlannerAttachment: (path: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.openPlannerAttachment, path) as Promise<AppResult<null>>,
  openExternalUrl: (url: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.openExternalUrl, url) as Promise<AppResult<null>>,
  getGradeWorkspace: (accountId: string, refreshOfficial?: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.getGradeWorkspace, accountId, refreshOfficial) as Promise<AppResult<GradeWorkspace>>,
  saveGradeCourse: (course: GradeCoursePlan) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveGradeCourse, course) as Promise<AppResult<GradeWorkspace>>,
  removeGradeCourse: (accountId: string, courseId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.removeGradeCourse, accountId, courseId) as Promise<AppResult<GradeWorkspace>>,
  saveGradeSettings: (accountId: string, settings: GradeSettings) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveGradeSettings, accountId, settings) as Promise<AppResult<GradeWorkspace>>,
  saveResultTermLabel: (input: ResultTermLabelInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveResultTermLabel, input) as Promise<AppResult<GradeWorkspace>>,
  getPaStatus: () => ipcRenderer.invoke(IPC_CHANNELS.getPaStatus),
  savePaApiKey: (value: string) => ipcRenderer.invoke(IPC_CHANNELS.savePaApiKey, value),
  clearPaApiKey: () => ipcRenderer.invoke(IPC_CHANNELS.clearPaApiKey),
  checkPaApiKey: () => ipcRenderer.invoke(IPC_CHANNELS.checkPaApiKey),
  setPaGemmaFallback: (enabled: boolean) => ipcRenderer.invoke(IPC_CHANNELS.setPaGemmaFallback, enabled),
  listPaChats: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaChats, accountId),
  createPaChat: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.createPaChat, accountId),
  renamePaChat: (accountId: string, chatId: string, title: string, expectedRevision: string) => ipcRenderer.invoke(IPC_CHANNELS.renamePaChat, accountId, chatId, title, expectedRevision),
  suggestPaChatTitle: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.suggestPaChatTitle, accountId, chatId),
  renamePaAssistant: (accountId: string, name: string) => ipcRenderer.invoke(IPC_CHANNELS.renamePaAssistant, accountId, name),
  onPaChatsChanged: (listener: (accountId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, accountId: string) => listener(accountId);
    ipcRenderer.on(IPC_CHANNELS.paChatsChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.paChatsChanged, handler);
  },
  selectPaChat: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.selectPaChat, accountId, chatId),
  deletePaChat: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.deletePaChat, accountId, chatId),
  listPaMessages: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaMessages, accountId, chatId),
  getPaPreferences: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.getPaPreferences, accountId),
  savePaPreferences: (accountId: string, input: { assistantName: string; dailyBriefEnabled: boolean; dailyBriefTime: string; importantChangesEnabled?: boolean }) =>
    ipcRenderer.invoke(IPC_CHANNELS.savePaPreferences, accountId, input),
  listPaBriefs: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaBriefs, accountId),
  markPaBriefRead: (accountId: string, date: string) => ipcRenderer.invoke(IPC_CHANNELS.markPaBriefRead, accountId, date),
  markAllPaInboxRead: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.markAllPaInboxRead, accountId),
  sendPaMessage: (accountId: string, chatId: string | null, text: string, page: 'courses' | 'planner' | 'marks', requestId?: string, retryLast?: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.sendPaMessage, accountId, chatId, text, page, requestId, retryLast),
  reportPaAppliedAction: (accountId: string, chatId: string, sourceMessageId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.reportPaAppliedAction, accountId, chatId, sourceMessageId),
  onPaTurnProgress: (listener: (progress: PaTurnProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: PaTurnProgress) => listener(progress);
    ipcRenderer.on(IPC_CHANNELS.paTurnProgress, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.paTurnProgress, handler);
  },
  listPaResultLabelProposals: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaResultLabelProposals, accountId, chatId),
  applyPaResultLabelProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.applyPaResultLabelProposal, accountId, proposalId),
  dismissPaResultLabelProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaResultLabelProposal, accountId, proposalId),
  listPaGradeSettingsProposals: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaGradeSettingsProposals, accountId, chatId),
  applyPaGradeSettingsProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.applyPaGradeSettingsProposal, accountId, proposalId),
  dismissPaGradeSettingsProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaGradeSettingsProposal, accountId, proposalId),
  onPaInboxChanged: (listener: (accountId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, accountId: string) => listener(accountId);
    ipcRenderer.on(IPC_CHANNELS.paInboxChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.paInboxChanged, handler);
  },
  listPaFollowUps: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaFollowUps, accountId),
  markPaFollowUpRead: (accountId: string, id: string) => ipcRenderer.invoke(IPC_CHANNELS.markPaFollowUpRead, accountId, id),
  dismissPaFollowUp: (accountId: string, id: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaFollowUp, accountId, id),
  listPaFollowUpProposals: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaFollowUpProposals, accountId, chatId),
  applyPaFollowUpProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.applyPaFollowUpProposal, accountId, proposalId),
  dismissPaFollowUpProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaFollowUpProposal, accountId, proposalId),
  processPaIncomingText: (accountId: string, chatId: string | null, text: string, requestId?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.processPaIncomingText, accountId, chatId, text, requestId),
  processPaIncomingFile: (accountId: string, chatId: string | null, requestId?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.processPaIncomingFile, accountId, chatId, requestId),
  listPaAttachmentRequests: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaAttachmentRequests, accountId, chatId),
  choosePaAttachment: (accountId: string, requestId: string) => ipcRenderer.invoke(IPC_CHANNELS.choosePaAttachment, accountId, requestId),
  listPaMarksPlanProposals: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaMarksPlanProposals, accountId, chatId),
  applyPaMarksPlanProposal: (accountId: string, proposalId: string, confirmation: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.applyPaMarksPlanProposal, accountId, proposalId, confirmation),
  dismissPaMarksPlanProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaMarksPlanProposal, accountId, proposalId),
  listPaSemesterProposals: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaSemesterProposals, accountId, chatId),
  applyPaSemesterProposal: (accountId: string, proposalId: string, confirmation: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.applyPaSemesterProposal, accountId, proposalId, confirmation),
  dismissPaSemesterProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaSemesterProposal, accountId, proposalId),
  listPaNotificationBatches: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaNotificationBatches, accountId, chatId),
  applyPaNotificationBatch: (accountId: string, batchId: string) => ipcRenderer.invoke(IPC_CHANNELS.applyPaNotificationBatch, accountId, batchId),
  dismissPaNotificationBatch: (accountId: string, batchId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaNotificationBatch, accountId, batchId),
  listPaMarksBatches: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaMarksBatches, accountId, chatId),
  selectPaMarksBatchItem: (accountId: string, batchId: string, itemId: string, selected: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.selectPaMarksBatchItem, accountId, batchId, itemId, selected),
  applyPaMarksBatch: (accountId: string, batchId: string) => ipcRenderer.invoke(IPC_CHANNELS.applyPaMarksBatch, accountId, batchId),
  dismissPaMarksBatch: (accountId: string, batchId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaMarksBatch, accountId, batchId),
  listPaPlannerBatches: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaPlannerBatches, accountId, chatId),
  selectPaPlannerBatchItem: (accountId: string, batchId: string, itemId: string, selected: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.selectPaPlannerBatchItem, accountId, batchId, itemId, selected),
  applyPaPlannerBatch: (accountId: string, batchId: string, confirmation: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.applyPaPlannerBatch, accountId, batchId, confirmation),
  dismissPaPlannerBatch: (accountId: string, batchId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaPlannerBatch, accountId, batchId),
  listPaRevisionBatches: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaRevisionBatches, accountId, chatId),
  listPaSchedulePlans: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaSchedulePlans, accountId, chatId),
  applyPaSchedulePlan: (accountId: string, id: string) => ipcRenderer.invoke(IPC_CHANNELS.applyPaSchedulePlan, accountId, id),
  pausePaSchedulePlan: (accountId: string, id: string) => ipcRenderer.invoke(IPC_CHANNELS.pausePaSchedulePlan, accountId, id),
  dismissPaSchedulePlan: (accountId: string, id: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaSchedulePlan, accountId, id),
  selectPaScheduleSession: (accountId: string, id: string, sessionId: string, selected: boolean) => ipcRenderer.invoke(IPC_CHANNELS.selectPaScheduleSession, accountId, id, sessionId, selected),
  updatePaRevisionBatch: (accountId: string, batchId: string, itemId: string, input: {
    selected: boolean; copyToCalendar: boolean; calendarId: string | null;
    title: string; dueDate: string; dueTime: string; studyDurationMinutes: number;
  }) => ipcRenderer.invoke(IPC_CHANNELS.updatePaRevisionBatch, accountId, batchId, itemId, input),
  applyPaRevisionBatch: (accountId: string, batchId: string) => ipcRenderer.invoke(IPC_CHANNELS.applyPaRevisionBatch, accountId, batchId),
  dismissPaRevisionBatch: (accountId: string, batchId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaRevisionBatch, accountId, batchId),
  planPaStudy: (accountId: string, chatId: string, plannerItemId: string, durationMinutes: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.planPaStudy, accountId, chatId, plannerItemId, durationMinutes),
  answerPaCalendarTime: (accountId: string, question: { calendarId: string; eventId: string; summary: string; startsAt: string; endsAt: string }, decision: 'busy' | 'reminder') =>
    ipcRenderer.invoke(IPC_CHANNELS.answerPaCalendarTime, accountId, question, decision),
  listPaCalendarProposals: (accountId: string, chatId: string) => ipcRenderer.invoke(IPC_CHANNELS.listPaCalendarProposals, accountId, chatId),
  proposePaCalendarAction: (accountId: string, chatId: string, draft: { kind: 'create' | 'move'; calendarId: string; eventId?: string; title?: string; startsAt: string; endsAt: string; sourcePlannerItemId?: string | null }) =>
    ipcRenderer.invoke(IPC_CHANNELS.proposePaCalendarAction, accountId, chatId, draft),
  applyPaCalendarProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.applyPaCalendarProposal, accountId, proposalId),
  dismissPaCalendarProposal: (accountId: string, proposalId: string) => ipcRenderer.invoke(IPC_CHANNELS.dismissPaCalendarProposal, accountId, proposalId),
  getPaGoogleStatus: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.getPaGoogleStatus, accountId),
  checkPaGoogleHealth: (accountId: string, retry?: boolean) => ipcRenderer.invoke(IPC_CHANNELS.checkPaGoogleHealth, accountId, retry),
  reconnectPaGoogle: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.reconnectPaGoogle, accountId),
  cancelPaGoogleReconnect: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.cancelPaGoogleReconnect, accountId),
  onPaGoogleHealthChanged: (listener: (accountId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, accountId: string) => listener(accountId);
    ipcRenderer.on(IPC_CHANNELS.paGoogleHealthChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.paGoogleHealthChanged, handler);
  },
  connectPaGoogle: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.connectPaGoogle, accountId),
  refreshPaGoogleCalendars: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.refreshPaGoogleCalendars, accountId),
  selectPaGoogleCalendars: (accountId: string, calendarIds: string[]) => ipcRenderer.invoke(IPC_CHANNELS.selectPaGoogleCalendars, accountId, calendarIds),
  refreshPaGoogleEvents: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.refreshPaGoogleEvents, accountId),
  getPaGoogleEventLink: (accountId: string, calendarId: string, eventId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.getPaGoogleEventLink, accountId, calendarId, eventId),
  checkPaSource: (accountId: string, source: PaSourceRef) =>
    ipcRenderer.invoke(IPC_CHANNELS.checkPaSource, accountId, source) as Promise<AppResult<PaSourceCheck>>,
  stopPaMessage: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.stopPaMessage, accountId),
  disconnectPaGoogle: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.disconnectPaGoogle, accountId),
  getCloudStatus: () =>
    ipcRenderer.invoke(IPC_CHANNELS.getCloudStatus) as Promise<AppResult<CloudStatus>>,
  configureCloud: (input: CloudConfigurationInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.configureCloud, input) as Promise<AppResult<CloudStatus>>,
  clearCloudConfiguration: () =>
    ipcRenderer.invoke(IPC_CHANNELS.clearCloudConfiguration) as Promise<AppResult<CloudStatus>>,
  signUpCloud: (input: CloudAuthInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.signUpCloud, input) as Promise<AppResult<CloudStatus>>,
  signInCloud: (input: CloudAuthInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.signInCloud, input) as Promise<AppResult<CloudStatus>>,
  signOutCloud: () =>
    ipcRenderer.invoke(IPC_CHANNELS.signOutCloud) as Promise<AppResult<CloudStatus>>,
  linkCloudTarumtProfile: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.linkCloudTarumtProfile, accountId) as Promise<AppResult<CloudStatus>>,
  removeCloudTarumtProfile: (input: CloudProfileRemovalInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.removeCloudTarumtProfile, input) as Promise<AppResult<CloudStatus>>,
  syncCloudNow: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncCloudNow, accountId) as Promise<AppResult<SyncState>>,
  listCloudConflicts: (accountId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.listCloudConflicts, accountId) as Promise<AppResult<SyncConflict[]>>,
  resolveCloudConflict: (accountId: string, conflictId: string, resolution: SyncConflictResolution) =>
    ipcRenderer.invoke(IPC_CHANNELS.resolveCloudConflict, accountId, conflictId, resolution) as Promise<AppResult<SyncConflict[]>>,
  pauseCloudSync: () =>
    ipcRenderer.invoke(IPC_CHANNELS.pauseCloudSync) as Promise<AppResult<CloudStatus>>,
  resumeCloudSync: () =>
    ipcRenderer.invoke(IPC_CHANNELS.resumeCloudSync) as Promise<AppResult<CloudStatus>>,
  onCloudDataChanged: (listener: (accountId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, accountId: string) => listener(accountId);
    ipcRenderer.on(IPC_CHANNELS.cloudDataChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.cloudDataChanged, handler);
  },
  useCloudOnDevice: (confirmation: string) => ipcRenderer.invoke(IPC_CHANNELS.useCloudOnDevice, confirmation) as Promise<AppResult<CloudStatus>>,
  replaceCloudWithDevice: (input: CloudVerifiedDestructiveInput) => ipcRenderer.invoke(IPC_CHANNELS.replaceCloudWithDevice, input) as Promise<AppResult<CloudStatus>>,
  resetThisDevice: (confirmation: string) => ipcRenderer.invoke(IPC_CHANNELS.resetThisDevice, confirmation) as Promise<AppResult<null>>,
  eraseCloudWorkspace: (input: CloudVerifiedDestructiveInput) => ipcRenderer.invoke(IPC_CHANNELS.eraseCloudWorkspace, input) as Promise<AppResult<null>>,
  onCloudReset: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on(IPC_CHANNELS.cloudReset, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.cloudReset, handler);
  },
  copyCloudSetupSql: () =>
    ipcRenderer.invoke(IPC_CHANNELS.copyCloudSetupSql) as Promise<AppResult<null>>,
  openCloudSqlEditor: () =>
    ipcRenderer.invoke(IPC_CHANNELS.openCloudSqlEditor) as Promise<AppResult<null>>,
  consumeNotificationNavigation: () =>
    ipcRenderer.invoke(IPC_CHANNELS.consumeNotificationNavigation) as Promise<NotificationNavigation | null>,
  onNotificationNavigation: (listener: (navigation: NotificationNavigation) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, navigation: NotificationNavigation) => {
      listener(navigation);
      void ipcRenderer.invoke(IPC_CHANNELS.consumeNotificationNavigation);
    };
    ipcRenderer.on(IPC_CHANNELS.notificationNavigation, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.notificationNavigation, handler);
  },
};

contextBridge.exposeInMainWorld('tendo', api);
