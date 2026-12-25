import { clipboard, dialog, ipcMain, shell } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { IPC_CHANNELS, type AccountUpdateInput, type AttendanceHistoryQuery, type ClassSession, type CloudAuthInput, type CloudConfigurationInput, type CloudProfileRemovalInput, type CloudVerifiedDestructiveInput, type DeviceIdentityCompletionInput, type GradeCoursePlan, type GradeSettings, type LocalCourseInput, type LoginInput, type NotificationNavigation, type NotificationPreferences, type PaCalendarTimeQuestion, type PaSourceRef, type PlannerItem, type ResultTermLabelInput, type SyncConflictResolution } from '../shared/contracts';
import { notificationPreferencesSchema } from '../shared/validation';
import type { TendoService } from './services/tendo-service';
import type { CloudService } from './services/cloud-service';
import type { PaService } from './services/pa-service';
import type { PaGoogleCalendarService } from './services/pa-google-calendar';
import type { PaCalendarActions } from './services/pa-calendar-actions';
import { loadPaIncomingFile } from './services/pa-incoming-file';

export function registerIpcHandlers(service: TendoService, cloud: CloudService, pa: PaService, calendar: PaGoogleCalendarService, actions: PaCalendarActions, consumeNotificationNavigation: () => NotificationNavigation | null): void {
  ipcMain.handle(IPC_CHANNELS.bootstrap, () => service.bootstrap());
  ipcMain.handle(IPC_CHANNELS.login, async (_event, input: LoginInput) => {
    const result = await service.login(input);
    if (result.ok && cloud.getConfiguration()) {
      const linked = await cloud.linkTarumtProfile(result.data.account.id);
      if (linked.ok) await cloud.syncAccount(result.data.account.id);
    }
    return result;
  });
  ipcMain.handle(IPC_CHANNELS.selectAccount, async (_event, accountId: string) => {
    const result = await service.selectAccount(accountId);
    if (result.ok && cloud.getConfiguration()) {
      const linked = await cloud.linkTarumtProfile(accountId);
      if (linked.ok) await cloud.syncAccount(accountId);
    }
    return result;
  });
  ipcMain.handle(IPC_CHANNELS.refreshDashboard, (_event, accountId: string) =>
    service.refreshDashboard(accountId),
  );
  ipcMain.handle(IPC_CHANNELS.refreshProfile, (_event, accountId: string) =>
    service.refreshProfile(accountId),
  );
  ipcMain.handle(
    IPC_CHANNELS.submitAttendance,
    (_event, accountId: string, code: string) => service.submitAttendance(accountId, code),
  );
  ipcMain.handle(IPC_CHANNELS.listAttendanceHistory, (_event, query: AttendanceHistoryQuery) => service.listAttendanceHistory(query));
  ipcMain.handle(IPC_CHANNELS.logout, (_event, accountId: string) => service.logout(accountId));
  ipcMain.handle(IPC_CHANNELS.updateAccount, (_event, input: AccountUpdateInput) => service.updateAccount(input));
  ipcMain.handle(IPC_CHANNELS.completeDeviceIdentity, (_event, input: DeviceIdentityCompletionInput) => service.completeDeviceIdentity(input));
  ipcMain.handle(IPC_CHANNELS.removeAccount, (_event, accountId: string, mode: 'archive' | 'delete') => service.removeAccount(accountId, mode));
  ipcMain.handle(IPC_CHANNELS.getMonitoring, (_event, accountId: string, refresh?: boolean) => service.getMonitoring(accountId, refresh));
  ipcMain.handle(IPC_CHANNELS.saveManualSession, (_event, session: ClassSession) => service.saveManualSession(session));
  ipcMain.handle(IPC_CHANNELS.listCourses, (_event, accountId: string) => service.listCourses(accountId));
  ipcMain.handle(IPC_CHANNELS.saveLocalCourse, (_event, course: LocalCourseInput) => service.saveLocalCourse(course));
  ipcMain.handle(IPC_CHANNELS.setCoursePinned, (_event, accountId: string, courseCode: string, pinned: boolean) => service.setCoursePinned(accountId, courseCode, pinned));
  ipcMain.handle(IPC_CHANNELS.listPlannerItems, (_event, accountId: string) => service.listPlannerItems(accountId));
  ipcMain.handle(IPC_CHANNELS.savePlannerItem, (_event, item: PlannerItem) => service.savePlannerItem(item));
  ipcMain.handle(IPC_CHANNELS.trackExamInPlanner, (_event, accountId: string, examId: string, plannerItemId?: string | null) => service.trackExamInPlanner(accountId, examId, plannerItemId));
  ipcMain.handle(IPC_CHANNELS.removePlannerItem, (_event, accountId: string, itemId: string) => service.removePlannerItem(accountId, itemId));
  ipcMain.handle(IPC_CHANNELS.getCampusDetection, (_event, accountId: string) => service.getCampusDetection(accountId));
  ipcMain.handle(IPC_CHANNELS.setCampusDetection, (_event, accountId: string, enabled: boolean) => service.setCampusDetection(accountId, enabled));
  ipcMain.handle(IPC_CHANNELS.getNotificationPreferences, (_event, accountId: string) => service.getNotificationPreferences(accountId));
  ipcMain.handle(IPC_CHANNELS.saveNotificationPreferences, (_event, accountId: string, preferences: NotificationPreferences) => {
    const parsed = notificationPreferencesSchema.safeParse(preferences);
    if (!parsed.success) return { ok: false as const, code: 'VALIDATION' as const, message: 'Check the notification settings and try again.' };
    return service.saveNotificationPreferences(accountId, parsed.data);
  });
  ipcMain.handle(IPC_CHANNELS.getExamTimetable, (_event, accountId: string, refresh?: boolean) => service.getExamTimetable(accountId, refresh));
  ipcMain.handle(IPC_CHANNELS.listSemesters, (_event, accountId: string) => service.listSemesters(accountId));
  ipcMain.handle(IPC_CHANNELS.setSemesterIdentifier, (_event, accountId: string, semesterId: string, identifier: string, confirmation: string) =>
    service.setSemesterIdentifier(accountId, semesterId, identifier, confirmation));
  ipcMain.handle(IPC_CHANNELS.getSemesterArchive, (_event, accountId: string, semesterId: string) => service.getSemesterArchive(accountId, semesterId));
  ipcMain.handle(IPC_CHANNELS.closeSemester, async (_event, accountId: string, nextLabel: string) => {
    const result = await service.closeSemester(accountId, nextLabel);
    if (result.ok && cloud.getConfiguration()) void cloud.syncAccount(accountId);
    return result;
  });
  ipcMain.handle(IPC_CHANNELS.selectPlannerAttachments, async () => {
    const result = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] });
    return { ok: true as const, data: result.canceled ? [] : result.filePaths };
  });
  ipcMain.handle(IPC_CHANNELS.openPlannerAttachment, async (_event, attachmentPath: string) => {
    if (typeof attachmentPath !== 'string' || !attachmentPath.trim()) return { ok: false as const, code: 'VALIDATION' as const, message: 'This attachment has no saved file path.' };
    const error = await shell.openPath(attachmentPath);
    if (error) return { ok: false as const, code: 'INTERNAL' as const, message: 'The attachment was moved, deleted, or could not be opened.', details: error };
    return { ok: true as const, data: null };
  });
  ipcMain.handle(IPC_CHANNELS.openExternalUrl, async (_event, value: string) => {
    if (typeof value !== 'string' || !value.trim()) return { ok: false as const, code: 'VALIDATION' as const, message: 'This link has no saved web address.' };
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return { ok: false as const, code: 'VALIDATION' as const, message: 'Only HTTP and HTTPS links can be opened.' };
      }
      await shell.openExternal(url.toString());
      return { ok: true as const, data: null };
    } catch (error) {
      return { ok: false as const, code: 'VALIDATION' as const, message: 'This saved link is not a valid web address.', details: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle(IPC_CHANNELS.getGradeWorkspace, (_event, accountId: string, refreshOfficial?: boolean) => service.getGradeWorkspace(accountId, refreshOfficial));
  ipcMain.handle(IPC_CHANNELS.saveGradeCourse, (_event, course: GradeCoursePlan) => service.saveGradeCourse(course));
  ipcMain.handle(IPC_CHANNELS.removeGradeCourse, (_event, accountId: string, courseId: string) => service.removeGradeCourse(accountId, courseId));
  ipcMain.handle(IPC_CHANNELS.saveGradeSettings, (_event, accountId: string, settings: GradeSettings) => service.saveGradeSettings(accountId, settings));
  ipcMain.handle(IPC_CHANNELS.saveResultTermLabel, (_event, input: ResultTermLabelInput) => service.saveResultTermLabel(input));
  ipcMain.handle(IPC_CHANNELS.getPaStatus, () => pa.status());
  ipcMain.handle(IPC_CHANNELS.savePaApiKey, (_event, value: string) => pa.saveApiKey(value));
  ipcMain.handle(IPC_CHANNELS.clearPaApiKey, () => pa.clearApiKey());
  ipcMain.handle(IPC_CHANNELS.checkPaApiKey, () => pa.checkApiKey());
  ipcMain.handle(IPC_CHANNELS.setPaGemmaFallback, (_event, enabled: boolean) => pa.setGemmaFallback(enabled));
  ipcMain.handle(IPC_CHANNELS.listPaChats, (_event, accountId: string) => pa.listChats(accountId));
  ipcMain.handle(IPC_CHANNELS.createPaChat, (_event, accountId: string) => pa.createChat(accountId));
  ipcMain.handle(IPC_CHANNELS.renamePaChat, (_event, accountId: string, chatId: string, title: string, expectedRevision: string) => pa.renameChat(accountId, chatId, title, expectedRevision));
  ipcMain.handle(IPC_CHANNELS.suggestPaChatTitle, (_event, accountId: string, chatId: string) => pa.suggestChatTitle(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.renamePaAssistant, (_event, accountId: string, name: string) => pa.renameAssistant(accountId, name));
  ipcMain.handle(IPC_CHANNELS.selectPaChat, (_event, accountId: string, chatId: string) => pa.selectChat(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.deletePaChat, (_event, accountId: string, chatId: string) => pa.deleteChat(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.listPaMessages, (_event, accountId: string, chatId: string) => pa.listMessages(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.getPaPreferences, (_event, accountId: string) => pa.getPreferences(accountId));
  ipcMain.handle(IPC_CHANNELS.savePaPreferences, (_event, accountId: string, input: { assistantName: string; dailyBriefEnabled: boolean; dailyBriefTime: string; importantChangesEnabled?: boolean }) => pa.savePreferences(accountId, input));
  ipcMain.handle(IPC_CHANNELS.listPaBriefs, (_event, accountId: string) => pa.listBriefs(accountId));
  ipcMain.handle(IPC_CHANNELS.markPaBriefRead, (_event, accountId: string, date: string) => pa.markBriefRead(accountId, date));
  ipcMain.handle(IPC_CHANNELS.markAllPaInboxRead, (_event, accountId: string) => pa.markAllInboxRead(accountId));
  ipcMain.handle(IPC_CHANNELS.sendPaMessage, (event, accountId: string, chatId: string | null, text: string,
    page: 'courses' | 'planner' | 'marks', requestId?: string, retryLast?: boolean) =>
    pa.sendMessage(accountId, chatId, text, page, { retryLast,
      onProgress: typeof requestId === 'string' && requestId.length < 100
        ? (phase, message, delta) => event.sender.send(IPC_CHANNELS.paTurnProgress,
          { requestId, phase, text: message, delta }) : undefined }));
  ipcMain.handle(IPC_CHANNELS.stopPaMessage, (_event, accountId: string) => pa.stopMessage(accountId));
  ipcMain.handle(IPC_CHANNELS.reportPaAppliedAction, (_event, accountId: string, chatId: string, sourceMessageId: string) =>
    pa.reportAppliedAction(accountId, chatId, sourceMessageId));
  ipcMain.handle(IPC_CHANNELS.listPaResultLabelProposals, (_event, accountId: string, chatId: string) => pa.listResultLabelProposals(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.applyPaResultLabelProposal, (_event, accountId: string, proposalId: string) => pa.applyResultLabelProposal(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.dismissPaResultLabelProposal, (_event, accountId: string, proposalId: string) => pa.dismissResultLabelProposal(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.listPaGradeSettingsProposals, (_event, accountId: string, chatId: string) => pa.listGradeSettingsProposals(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.applyPaGradeSettingsProposal, (_event, accountId: string, proposalId: string) => pa.applyGradeSettingsProposal(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.dismissPaGradeSettingsProposal, (_event, accountId: string, proposalId: string) => pa.dismissGradeSettingsProposal(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.listPaFollowUps, (_event, accountId: string) => pa.listFollowUps(accountId));
  ipcMain.handle(IPC_CHANNELS.markPaFollowUpRead, (_event, accountId: string, id: string) => pa.markFollowUpRead(accountId, id));
  ipcMain.handle(IPC_CHANNELS.dismissPaFollowUp, (_event, accountId: string, id: string) => pa.dismissFollowUp(accountId, id));
  ipcMain.handle(IPC_CHANNELS.listPaFollowUpProposals, (_event, accountId: string, chatId: string) => pa.listFollowUpProposals(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.applyPaFollowUpProposal, (_event, accountId: string, proposalId: string) => pa.applyFollowUpProposal(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.dismissPaFollowUpProposal, (_event, accountId: string, proposalId: string) => pa.dismissFollowUpProposal(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.processPaIncomingText, (event, accountId: string, chatId: string | null,
    text: string, requestId?: string) => pa.handleIncoming(accountId, chatId, { kind: 'text', text },
    typeof requestId === 'string' && requestId.length < 100
      ? (phase, message) => event.sender.send(IPC_CHANNELS.paTurnProgress, { requestId, phase, text: message }) : undefined));
  ipcMain.handle(IPC_CHANNELS.processPaIncomingFile, async (event, accountId: string, chatId: string | null, requestId?: string) => {
    const selected = await dialog.showOpenDialog({ properties: ['openFile'], filters: [
      { name: 'PDF or screenshot', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp'] },
    ] });
    if (selected.canceled || !selected.filePaths[0]) return { ok: true as const, data: null };
    try {
      const file = await loadPaIncomingFile(selected.filePaths[0]);
      return pa.handleIncoming(accountId, chatId, { kind: 'file', ...file },
        typeof requestId === 'string' && requestId.length < 100
          ? (phase, message) => event.sender.send(IPC_CHANNELS.paTurnProgress, { requestId, phase, text: message }) : undefined);
    } catch (error) {
      return { ok: false as const, code: 'VALIDATION' as const,
        message: error instanceof Error ? error.message : 'Could not read the selected file.' };
    }
  });
  ipcMain.handle(IPC_CHANNELS.listPaAttachmentRequests, (_event, accountId: string, chatId: string) => pa.listAttachmentRequests(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.choosePaAttachment, async (_event, accountId: string, requestId: string) => {
    const valid = pa.attachmentRequestForPicker(accountId, requestId);
    if (!valid.ok) return valid;
    const chosen = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] });
    return chosen.canceled || chosen.filePaths.length === 0
      ? { ok: true as const, data: null }
      : pa.prepareAttachmentRequest(accountId, requestId, chosen.filePaths);
  });
  ipcMain.handle(IPC_CHANNELS.listPaMarksPlanProposals, (_event, accountId: string, chatId: string) => pa.listMarksPlanProposals(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.applyPaMarksPlanProposal, (_event, accountId: string, proposalId: string, confirmation: string) =>
    pa.applyMarksPlanProposal(accountId, proposalId, confirmation));
  ipcMain.handle(IPC_CHANNELS.dismissPaMarksPlanProposal, (_event, accountId: string, proposalId: string) => pa.dismissMarksPlanProposal(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.listPaSemesterProposals, (_event, accountId: string, chatId: string) => pa.listSemesterProposals(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.applyPaSemesterProposal, (_event, accountId: string, proposalId: string, confirmation: string) =>
    pa.applySemesterProposal(accountId, proposalId, confirmation));
  ipcMain.handle(IPC_CHANNELS.dismissPaSemesterProposal, (_event, accountId: string, proposalId: string) => pa.dismissSemesterProposal(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.listPaNotificationBatches, (_event, accountId: string, chatId: string) => pa.listNotificationBatches(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.applyPaNotificationBatch, (_event, accountId: string, batchId: string) => pa.applyNotificationBatch(accountId, batchId));
  ipcMain.handle(IPC_CHANNELS.dismissPaNotificationBatch, (_event, accountId: string, batchId: string) => pa.dismissNotificationBatch(accountId, batchId));
  ipcMain.handle(IPC_CHANNELS.listPaMarksBatches, (_event, accountId: string, chatId: string) => pa.listMarksBatches(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.selectPaMarksBatchItem, (_event, accountId: string, batchId: string, itemId: string, selected: boolean) =>
    pa.setMarksBatchItemSelected(accountId, batchId, itemId, selected));
  ipcMain.handle(IPC_CHANNELS.applyPaMarksBatch, (_event, accountId: string, batchId: string) => pa.applyMarksBatch(accountId, batchId));
  ipcMain.handle(IPC_CHANNELS.dismissPaMarksBatch, (_event, accountId: string, batchId: string) => pa.dismissMarksBatch(accountId, batchId));
  ipcMain.handle(IPC_CHANNELS.listPaPlannerBatches, (_event, accountId: string, chatId: string) => pa.listPlannerBatches(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.selectPaPlannerBatchItem, (_event, accountId: string, batchId: string, itemId: string, selected: boolean) =>
    pa.setPlannerBatchItemSelected(accountId, batchId, itemId, selected));
  ipcMain.handle(IPC_CHANNELS.applyPaPlannerBatch, (_event, accountId: string, batchId: string, confirmation: string) =>
    pa.applyPlannerBatch(accountId, batchId, confirmation));
  ipcMain.handle(IPC_CHANNELS.dismissPaPlannerBatch, (_event, accountId: string, batchId: string) => pa.dismissPlannerBatch(accountId, batchId));
  ipcMain.handle(IPC_CHANNELS.listPaRevisionBatches, (_event, accountId: string, chatId: string) => pa.listRevisionBatches(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.listPaSchedulePlans, (_event, accountId: string, chatId: string) => pa.listSchedulePlans(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.applyPaSchedulePlan, (_event, accountId: string, id: string) => pa.scheduleOperation(accountId, id, 'apply'));
  ipcMain.handle(IPC_CHANNELS.pausePaSchedulePlan, (_event, accountId: string, id: string) => pa.scheduleOperation(accountId, id, 'pause'));
  ipcMain.handle(IPC_CHANNELS.dismissPaSchedulePlan, (_event, accountId: string, id: string) => pa.scheduleOperation(accountId, id, 'dismiss'));
  ipcMain.handle(IPC_CHANNELS.selectPaScheduleSession, (_event, accountId: string, id: string, sessionId: string, selected: boolean) =>
    pa.scheduleOperation(accountId, id, 'apply', sessionId, selected));
  ipcMain.handle(IPC_CHANNELS.updatePaRevisionBatch, (_event, accountId: string, batchId: string, itemId: string,
    input: Parameters<PaService['updateRevisionBatch']>[3]) => pa.updateRevisionBatch(accountId, batchId, itemId, input));
  ipcMain.handle(IPC_CHANNELS.applyPaRevisionBatch, (_event, accountId: string, batchId: string) => pa.applyRevisionBatch(accountId, batchId));
  ipcMain.handle(IPC_CHANNELS.dismissPaRevisionBatch, (_event, accountId: string, batchId: string) => pa.dismissRevisionBatch(accountId, batchId));
  ipcMain.handle(IPC_CHANNELS.planPaStudy, (_event, accountId: string, chatId: string, plannerItemId: string, durationMinutes: number) =>
    pa.planStudy(accountId, chatId, plannerItemId, durationMinutes));
  ipcMain.handle(IPC_CHANNELS.answerPaCalendarTime, (_event, accountId: string, question: PaCalendarTimeQuestion, decision: 'busy' | 'reminder') =>
    pa.answerCalendarTime(accountId, question, decision));
  ipcMain.handle(IPC_CHANNELS.listPaCalendarProposals, (_event, accountId: string, chatId: string) => actions.list(accountId, chatId));
  ipcMain.handle(IPC_CHANNELS.proposePaCalendarAction, (_event, accountId: string, chatId: string, draft: Parameters<PaCalendarActions['propose']>[2]) =>
    pa.proposeCalendarAction(accountId, chatId, draft));
  ipcMain.handle(IPC_CHANNELS.applyPaCalendarProposal, (_event, accountId: string, proposalId: string) => actions.apply(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.dismissPaCalendarProposal, (_event, accountId: string, proposalId: string) => actions.dismiss(accountId, proposalId));
  ipcMain.handle(IPC_CHANNELS.getPaGoogleStatus, (_event, accountId: string) => calendar.status(accountId));
  ipcMain.handle(IPC_CHANNELS.checkPaGoogleHealth, (_event, accountId: string, retry?: boolean) => calendar.checkHealth(accountId, retry === true));
  ipcMain.handle(IPC_CHANNELS.reconnectPaGoogle, (_event, accountId: string) => calendar.reconnect(accountId));
  ipcMain.handle(IPC_CHANNELS.cancelPaGoogleReconnect, (_event, accountId: string) => calendar.cancelReconnect(accountId));
  ipcMain.handle(IPC_CHANNELS.connectPaGoogle, async (_event, accountId: string) => {
    const chosen = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Google Desktop OAuth client', extensions: ['json'] }] });
    if (chosen.canceled || !chosen.filePaths[0]) return { ok: false as const, code: 'VALIDATION' as const, message: 'No OAuth client file was selected.' };
    try {
      const file = chosen.filePaths[0];
      if ((await stat(file)).size > 32_000) return { ok: false as const, code: 'VALIDATION' as const, message: 'This OAuth client file is too large.' };
      return calendar.connect(accountId, await readFile(file, 'utf8'));
    } catch {
      return { ok: false as const, code: 'VALIDATION' as const, message: 'Tendo could not read the selected OAuth client file.' };
    }
  });
  ipcMain.handle(IPC_CHANNELS.refreshPaGoogleCalendars, (_event, accountId: string) => calendar.refreshCalendars(accountId));
  ipcMain.handle(IPC_CHANNELS.selectPaGoogleCalendars, (_event, accountId: string, calendarIds: string[]) => calendar.selectCalendars(accountId, calendarIds));
  ipcMain.handle(IPC_CHANNELS.refreshPaGoogleEvents, (_event, accountId: string) => calendar.refreshEvents(accountId));
  ipcMain.handle(IPC_CHANNELS.getPaGoogleEventLink, (_event, accountId: string, calendarId: string, eventId: string) =>
    calendar.getEventLink(accountId, calendarId, eventId));
  ipcMain.handle(IPC_CHANNELS.checkPaSource, (_event, accountId: string, source: PaSourceRef) =>
    pa.checkSource(accountId, source, calendar));
  ipcMain.handle(IPC_CHANNELS.disconnectPaGoogle, (_event, accountId: string) => calendar.disconnect(accountId));
  ipcMain.handle(IPC_CHANNELS.getCloudStatus, () => cloud.status().then((data) => ({ ok: true as const, data })));
  ipcMain.handle(IPC_CHANNELS.configureCloud, (_event, input: CloudConfigurationInput) => cloud.configure(input));
  ipcMain.handle(IPC_CHANNELS.clearCloudConfiguration, () => cloud.clearConfiguration());
  ipcMain.handle(IPC_CHANNELS.signUpCloud, (_event, input: CloudAuthInput) => cloud.signUp(input));
  ipcMain.handle(IPC_CHANNELS.signInCloud, (_event, input: CloudAuthInput) => cloud.signIn(input));
  ipcMain.handle(IPC_CHANNELS.signOutCloud, () => cloud.signOut());
  ipcMain.handle(IPC_CHANNELS.linkCloudTarumtProfile, (_event, accountId: string) => cloud.linkTarumtProfile(accountId));
  ipcMain.handle(IPC_CHANNELS.removeCloudTarumtProfile, (_event, input: CloudProfileRemovalInput) => cloud.removeTarumtProfile(input));
  ipcMain.handle(IPC_CHANNELS.syncCloudNow, (_event, accountId: string) => cloud.syncAccount(accountId));
  ipcMain.handle(IPC_CHANNELS.listCloudConflicts, (_event, accountId: string) => cloud.listConflicts(accountId));
  ipcMain.handle(IPC_CHANNELS.resolveCloudConflict, (_event, accountId: string, conflictId: string, resolution: SyncConflictResolution) => cloud.resolveConflict(accountId, conflictId, resolution));
  ipcMain.handle(IPC_CHANNELS.pauseCloudSync, () => cloud.pauseSync());
  ipcMain.handle(IPC_CHANNELS.resumeCloudSync, () => cloud.resumeSync());
  ipcMain.handle(IPC_CHANNELS.useCloudOnDevice, (_event, confirmation: string) => cloud.useCloudOnDevice(confirmation));
  ipcMain.handle(IPC_CHANNELS.replaceCloudWithDevice, (_event, input: CloudVerifiedDestructiveInput) => cloud.replaceCloudWithDevice(input));
  ipcMain.handle(IPC_CHANNELS.resetThisDevice, (_event, confirmation: string) => cloud.resetThisDevice(confirmation));
  ipcMain.handle(IPC_CHANNELS.eraseCloudWorkspace, (_event, input: CloudVerifiedDestructiveInput) => cloud.eraseCloudWorkspace(input));
  ipcMain.handle(IPC_CHANNELS.copyCloudSetupSql, () => {
    const result = cloud.getSetupSql();
    if (!result.ok) return result;
    clipboard.writeText(result.data);
    return { ok: true as const, data: null };
  });
  ipcMain.handle(IPC_CHANNELS.openCloudSqlEditor, async () => {
    const projectRef = cloud.getConfiguration()?.projectRef;
    if (!projectRef) return { ok: false as const, code: 'VALIDATION' as const, message: 'Tendo could not derive the Supabase project reference from this URL.' };
    await shell.openExternal(`https://supabase.com/dashboard/project/${encodeURIComponent(projectRef)}/sql/new`);
    return { ok: true as const, data: null };
  });
  ipcMain.handle(IPC_CHANNELS.consumeNotificationNavigation, consumeNotificationNavigation);
}

export function removeIpcHandlers(): void {
  Object.values(IPC_CHANNELS).forEach((channel) => ipcMain.removeHandler(channel));
}
