import { randomUUID } from 'node:crypto';
import type {
  AccountSummary,
  AccountUpdateInput,
  DeviceIdentityCompletionInput,
  AppResult,
  AttendanceReceipt,
  AttendanceHistoryPage,
  AttendanceHistoryQuery,
  BootstrapResult,
  CourseAttendance,
  CourseCatalogEntry,
  DashboardData,
  ExamRecord,
  ExamTimetable,
  SemesterArchive,
  SemesterWorkspace,
  GradeCoursePlan,
  GradeSettings,
  GradeWorkspace,
  LocalCourseInput,
  LoginInput,
  MonitoringData,
  NotificationPreferences,
  PlannerItem,
  ProfileRefreshResult,
  ResultTermLabelInput,
  ClassSession,
  TodayAttendance,
} from '../../shared/contracts';
import {
  accountIdSchema,
  accountUpdateSchema,
  attendanceCodeSchema,
  attendanceHistoryQuerySchema,
  classSessionSchema,
  deviceIdentityCompletionSchema,
  gradeCourseSchema,
  gradeSettingsSchema,
  loginInputSchema,
  localCourseInputSchema,
  plannerItemSchema,
  resultTermLabelSchema,
  type AttendanceSummaryResponse,
  type TodayAttendanceResponse,
} from '../../shared/validation';
import { TarumtClient } from '../integrations/tarumt/client';
import { TarumtError, toAppFailure } from '../integrations/tarumt/errors';
import type { CredentialCipher } from '../persistence/credential-cipher';
import { DatabaseService, type PrivateAccount } from '../persistence/database';
import { applyAttendanceDetails, buildMonitoringData, correlateSessions, normalizeAttendanceDetails, normalizeTimetable } from './attendance-monitor';
import { normalizeOfficialResults } from './academic-results';
import { normalizeReceiptTimestamp } from '../attendance-receipt-time';
import { normalizeExamTimetable } from './exam-timetable';
import type { SyncMutation } from '../../shared/sync';
import { changedPlannerFields, plannerSyncPayload } from '../../shared/planner-sync';
import { NEW_PLANNER_REMINDERS } from '../../shared/reminder-preferences';
import { applyOfficialExamToPlannerItem, preserveLinkedExamSchedule } from '../../shared/exam-link';

function classType(value?: string): TodayAttendance['classType'] {
  if (value === 'L') return 'lecture';
  if (value === 'P') return 'practical';
  if (value === 'T') return 'tutorial';
  return 'other';
}

function normalizeToday(response: TodayAttendanceResponse, anchor = new Date().toISOString()): TodayAttendance[] {
  return response.list.map((item) => ({
    courseCode: String(item.funits ?? ''),
    courseName: item.fdesc ?? 'Unnamed course',
    classType: classType(item.fclass_type),
    startsAt: normalizeReceiptTimestamp(item.fstartdt, anchor) ?? '',
    endsAt: normalizeReceiptTimestamp(item.fenddt, anchor) ?? '',
    venue: item.fvenue_label ?? 'Venue unavailable',
    lecturer: item.fstaffnm ?? 'Lecturer unavailable',
    takenAt: normalizeReceiptTimestamp(item.fupddt, anchor) ?? '',
  }));
}

function attendanceRecordDateKey(value: string): string | null {
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const local = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return local ? `${local[3]}-${local[2].padStart(2, '0')}-${local[1].padStart(2, '0')}` : null;
}

function normalizeCourses(response: AttendanceSummaryResponse): CourseAttendance[] {
  return response.list.map((item) => ({
    courseCode: String(item.funits ?? ''),
    courseName: item.fdesc ?? 'Unnamed course',
    rate: Number.parseFloat(String(item.frate ?? 0)) || 0,
    passesUpstream: item.fpass === 'Y',
  }));
}

function tokenExpired(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;

  try {
    const payload = parts[1];
    if (!payload) return false;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(Buffer.from(normalized, 'base64').toString('utf8')) as { exp?: number };
    return typeof parsed.exp === 'number' && parsed.exp <= Math.floor(Date.now() / 1000) + 30;
  } catch {
    return false;
  }
}

function defaultDeviceModel(): string {
  if (process.platform === 'darwin') return 'MacBook Air';
  if (process.platform === 'win32') return 'Windows PC';
  return 'Desktop';
}

function toPublicAccount(account: PrivateAccount): AccountSummary {
  const { encryptedPassword: _password, encryptedToken: _token, ...summary } = account;
  return summary;
}

export class TendoService {
  private readonly timetableRefreshAttempted = new Set<string>();
  private readonly attendanceDetailsRefreshAttempted = new Set<string>();
  private selectedAccountChanged: (() => void) | null = null;
  private localDataChanged: ((accountId: string) => void) | null = null;
  private examChange: ((accountId: string, kind: 'published' | 'details' | 'changed', observedAt: string, examId: string | null) => void) | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly cipher: CredentialCipher,
    private readonly client: TarumtClient,
  ) {}

  onSelectedAccountChanged(listener: () => void): void {
    this.selectedAccountChanged = listener;
  }

  onLocalDataChanged(listener: (accountId: string) => void): void {
    this.localDataChanged = listener;
  }

  onExamChange(listener: (accountId: string, kind: 'published' | 'details' | 'changed', observedAt: string, examId: string | null) => void): void {
    this.examChange = listener;
  }

  async bootstrap(): Promise<AppResult<BootstrapResult>> {
    try {
      const accounts = this.database.listAccounts();
      const selectedAccountId = this.database.getSelectedAccountId();
      const dashboard = selectedAccountId ? this.database.getDashboard(selectedAccountId) : null;
      // Cached connectivity never establishes the current network, including on upgrades.
      if (dashboard) dashboard.wifi = 'unknown';
      return { ok: true, data: { accounts, selectedAccountId, dashboard } };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async login(input: LoginInput): Promise<AppResult<DashboardData>> {
    try {
      const validated = loginInputSchema.parse(input);
      const existing = this.database.findAccountByStudentId(validated.studentId);
      const suppliedDeviceId = validated.deviceId || '';
      const suppliedDeviceModel = validated.deviceModel || '';
      const deviceIdentitySetupPending = !suppliedDeviceId
        && !suppliedDeviceModel
        && (!existing || existing.deviceIdentitySetupPending || (!existing.deviceId && !existing.deviceModel));
      const loginDeviceId = suppliedDeviceId || existing?.deviceId || randomUUID().toUpperCase();
      const loginDeviceModel = suppliedDeviceModel || existing?.deviceModel || defaultDeviceModel();
      const response = await this.client.login({
        username: validated.studentId,
        password: validated.password,
        deviceId: loginDeviceId,
        deviceModel: loginDeviceModel,
      });

      const now = new Date().toISOString();
      const account: PrivateAccount = {
        id: existing?.id ?? randomUUID(),
        label: validated.label || existing?.label || response.fullname || validated.studentId,
        studentId: String(response.userid ?? validated.studentId),
        fullName: response.fullname ?? null,
        email: response.email ?? null,
        campusCode: response.brncd ?? null,
        deviceId: loginDeviceId,
        deviceModel: loginDeviceModel,
        deviceIdentitySetupPending,
        encryptedPassword: this.cipher.encrypt(validated.password),
        encryptedToken: this.cipher.encrypt(response.token!),
        sessionState: 'active',
        lastUsedAt: now,
      };
      this.database.upsertAccount(account);
      this.database.setSelectedAccount(account.id);
      this.selectedAccountChanged?.();
      return this.refreshDashboard(account.id);
    } catch (error) {
      if (error instanceof Error && error.name === 'ZodError') {
        return { ok: false, code: 'VALIDATION', message: 'Check the account details and try again.' };
      }
      return toAppFailure(error);
    }
  }

  async completeDeviceIdentity(input: DeviceIdentityCompletionInput): Promise<AppResult<DashboardData>> {
    try {
      const parsed = deviceIdentityCompletionSchema.safeParse(input);
      if (!parsed.success) {
        throw new TarumtError(
          'VALIDATION',
          parsed.error.issues[0]?.message || 'Check the device identity and try again.',
        );
      }

      const account = this.database.getPrivateAccount(parsed.data.accountId);
      if (!account) throw new TarumtError('VALIDATION', 'That saved account no longer exists.');
      if (!account.deviceIdentitySetupPending) {
        throw new TarumtError('VALIDATION', 'Device identity has already been completed for this account.');
      }

      if (parsed.data.keepGenerated && account.deviceId && account.deviceModel) {
        this.database.completeDeviceIdentitySetup(account.id);
        return this.refreshDashboard(account.id);
      }

      const deviceId = parsed.data.keepGenerated ? randomUUID().toUpperCase() : parsed.data.deviceId!;
      const deviceModel = parsed.data.keepGenerated ? defaultDeviceModel() : parsed.data.deviceModel!;
      const password = this.cipher.decrypt(account.encryptedPassword);
      const response = await this.client.login({
        username: account.studentId,
        password,
        deviceId,
        deviceModel,
      });

      this.database.upsertAccount({
        ...account,
        fullName: response.fullname ?? account.fullName,
        email: response.email ?? account.email,
        campusCode: response.brncd ?? account.campusCode,
        deviceId,
        deviceModel,
        deviceIdentitySetupPending: false,
        encryptedToken: this.cipher.encrypt(response.token!),
        sessionState: 'active',
        lastUsedAt: new Date().toISOString(),
      });
      this.database.setSelectedAccount(account.id);
      this.selectedAccountChanged?.();
      return this.refreshDashboard(account.id);
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async selectAccount(accountId: string): Promise<AppResult<DashboardData>> {
    try {
      accountIdSchema.parse(accountId);
      const result = await this.refreshDashboard(accountId);
      if (result.ok) {
        this.database.setSelectedAccount(accountId);
        this.selectedAccountChanged?.();
      }
      return result;
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async refreshDashboard(accountId: string): Promise<AppResult<DashboardData>> {
    try {
      accountIdSchema.parse(accountId);
      let { account, token } = await this.ensureSession(accountId);

      try {
        const canProbe = () => this.database.campusDetectionEnabled(accountId);
        const loadDashboard = (sessionToken: string) =>
          Promise.all([
            this.client.getTodayAttendance(sessionToken),
            this.client.getAttendanceSummary(sessionToken),
            canProbe() ? this.client.isOnCampusWifi(sessionToken, canProbe).catch(() => null) : null,
            this.client.getTodayAttendanceTotal(sessionToken).then((response) => response.total, () => null),
          ]);

        let liveResponses;
        try {
          liveResponses = await loadDashboard(token);
        } catch (error) {
          if (!(error instanceof TarumtError) || error.code !== 'AUTHENTICATION') throw error;
          const refreshed = await this.reauthenticate(account);
          account = refreshed.account;
          token = refreshed.token;
          liveResponses = await loadDashboard(token);
        }
        const [todayResponse, summaryResponse, wifi, todayPunchCount] = liveResponses;
        const closedSemestersExist = this.database.listSemesters(accountId).some((semester) => semester.status === 'closed');
        const waitingForSession = this.database.isWaitingForNewSemesterSession(accountId);
        const allowedCourseCodes = closedSemestersExist ? this.database.currentSessionCourseCodes(accountId) : null;
        const currentSemester = this.database.getCurrentSemester(accountId);
        const currentStart = currentSemester ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(currentSemester.createdAt)) : null;
        const freshDetails = new Map(this.database.listAttendanceDetails(accountId).map((details) => [details.courseCode, details]));
        const verifiedRate = (courseCode: string) => !this.database.wasCourseInClosedSemester(accountId, courseCode)
          || Boolean(currentStart && freshDetails.get(courseCode)?.records.some((record) => {
            const date = attendanceRecordDateKey(record.date);
            return date !== null && date >= currentStart;
          }));
        const today = waitingForSession ? [] : normalizeToday(todayResponse).filter((item) => !allowedCourseCodes || allowedCourseCodes.has(item.courseCode));
        const courses = waitingForSession ? [] : normalizeCourses(summaryResponse).filter((item) => (!allowedCourseCodes || allowedCourseCodes.has(item.courseCode)) && verifiedRate(item.courseCode));

        const freshAccount = this.database.getPrivateAccount(accountId) ?? account;
        const data: DashboardData = {
          account: toPublicAccount(freshAccount),
          connection: 'online',
          wifi: wifi === null || !canProbe() ? 'unknown' : wifi ? 'connected' : 'disconnected',
          today,
          todayPunchCount: waitingForSession ? null : todayPunchCount,
          courses,
          recentReceipts: this.database.listReceipts(accountId),
          updatedAt: new Date().toISOString(),
          stale: false,
        };
        this.database.saveDashboard(data);
        this.localDataChanged?.(accountId);
        return { ok: true, data };
      } catch (error) {
        const cached = this.database.getDashboard(accountId);
        if (cached) {
          return {
            ok: true,
            data: {
              ...cached,
              account: toPublicAccount(account),
              connection: 'offline',
              wifi: 'unknown',
              recentReceipts: this.database.listReceipts(accountId),
              stale: true,
              message: error instanceof Error ? error.message : 'Live refresh failed.',
            },
          };
        }
        throw error;
      }
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async refreshProfile(accountId: string): Promise<AppResult<ProfileRefreshResult>> {
    const dashboard = await this.refreshDashboard(accountId);
    if (!dashboard.ok) return dashboard;

    this.timetableRefreshAttempted.delete(accountId);
    this.attendanceDetailsRefreshAttempted.delete(accountId);
    const [monitoring, exams, grades] = await Promise.all([
      this.getMonitoring(accountId, true),
      this.getExamTimetable(accountId, true),
      this.getGradeWorkspace(accountId, true),
    ]);
    const issues: string[] = [];
    if (dashboard.data.stale && dashboard.data.message) issues.push(`Dashboard: ${dashboard.data.message}`);
    if (!monitoring.ok) issues.push(`Timetable and attendance: ${monitoring.message}`);
    if (!exams.ok) issues.push(`Official exams: ${exams.message}`);
    if (!grades.ok) issues.push(`Official results: ${grades.message}`);
    return { ok: true, data: { dashboard: dashboard.data, issues } };
  }

  async submitAttendance(accountId: string, code: string): Promise<AppResult<AttendanceReceipt>> {
    try {
      accountIdSchema.parse(accountId);
      if (this.database.isWaitingForNewSemesterSession(accountId)) throw new TarumtError('VALIDATION', 'The new semester is waiting for TARUMT to publish its timetable. Attendance for the closed semester remains in the archive.');
      const validatedCode = attendanceCodeSchema.parse(code);
      const { account, token } = await this.ensureSession(accountId);
      const response = await this.client.takeAttendance({
        token,
        code: validatedCode,
        deviceId: account.deviceId,
        deviceModel: account.deviceModel,
      });
      const recordedAt = new Date().toISOString();

      const courseCode = response.class?.courseCode ?? 'Unknown course';
      const [todayResult, summaryResult, totalResult] = await Promise.allSettled([
        this.client.getTodayAttendance(token),
        this.client.getAttendanceSummary(token),
        this.client.getTodayAttendanceTotal(token),
      ]);
      const today = todayResult.status === 'fulfilled' ? normalizeToday(todayResult.value) : [];
      const courses = summaryResult.status === 'fulfilled' ? normalizeCourses(summaryResult.value) : [];
      const matchedToday = today.find((item) => item.courseCode === courseCode);
      const matchedCourse = courses.find((item) => item.courseCode === courseCode);

      const receipt: AttendanceReceipt = {
        id: randomUUID(),
        accountId,
        code: validatedCode,
        courseCode,
        courseName: response.class?.courseDesc ?? matchedToday?.courseName ?? 'Attendance recorded',
        classDetails: response.class?.classDetails ?? 'Class details unavailable',
        lecturer: response.class?.lectureBy ?? matchedToday?.lecturer ?? 'Lecturer unavailable',
        venue: matchedToday?.venue ?? null,
        classTime: matchedToday
          ? [matchedToday.startsAt, matchedToday.endsAt].filter(Boolean).join(' – ')
          : null,
        classType: matchedToday?.classType ?? classType(response.class?.classDetails?.trim().charAt(0).toUpperCase()),
        classStartsAt: normalizeReceiptTimestamp(matchedToday?.startsAt, recordedAt),
        classEndsAt: normalizeReceiptTimestamp(matchedToday?.endsAt, recordedAt),
        takenAt: normalizeReceiptTimestamp(matchedToday?.takenAt, recordedAt) ?? recordedAt,
        percentageAfter: matchedCourse?.rate ?? null,
        source: 'app_submission',
      };
      this.database.saveReceipt(receipt);

      if (todayResult.status === 'fulfilled' && summaryResult.status === 'fulfilled') {
        const data: DashboardData = {
          account: toPublicAccount(account),
          connection: 'online',
          wifi: 'unknown',
          today,
          todayPunchCount: totalResult.status === 'fulfilled' ? totalResult.value.total : null,
          courses,
          recentReceipts: this.database.listReceipts(accountId),
          updatedAt: new Date().toISOString(),
          stale: false,
        };
        this.database.saveDashboard(data);
      }

      // Persist the receipt's attended state for every session-based consumer before success returns.
      await this.getMonitoring(accountId, false);
      this.localDataChanged?.(accountId);

      return { ok: true, data: receipt };
    } catch (error) {
      if (error instanceof Error && error.name === 'ZodError') {
        return {
          ok: false,
          code: 'VALIDATION',
          message: 'Enter the complete six-digit attendance code.',
        };
      }
      return toAppFailure(error);
    }
  }

  async listAttendanceHistory(query: AttendanceHistoryQuery): Promise<AppResult<AttendanceHistoryPage>> {
    try {
      const value = attendanceHistoryQuerySchema.parse(query);
      return { ok: true, data: this.database.listAttendanceHistory(value) };
    } catch (error) {
      if (error instanceof Error && error.name === 'ZodError') {
        return { ok: false, code: 'VALIDATION', message: 'Check the attendance-history filters and try again.' };
      }
      return toAppFailure(error);
    }
  }

  async logout(accountId: string): Promise<AppResult<AccountSummary[]>> {
    try {
      accountIdSchema.parse(accountId);
      const account = this.database.getPrivateAccount(accountId);
      if (!account) throw new TarumtError('VALIDATION', 'That saved account no longer exists.');

      if (account.encryptedToken) {
        await this.client.logout(this.cipher.decrypt(account.encryptedToken), account.deviceId);
      }
      this.database.updateSession(accountId, null, 'logged_out');
      this.database.setSelectedAccount(null);
      this.selectedAccountChanged?.();
      return { ok: true, data: this.database.listAccounts() };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async updateAccount(input: AccountUpdateInput): Promise<AppResult<AccountSummary[]>> {
    try {
      const value = accountUpdateSchema.parse(input);
      const existing = this.database.getPrivateAccount(value.accountId);
      if (!existing) {
        throw new TarumtError('VALIDATION', 'That saved account no longer exists.');
      }
      this.database.updateAccountIdentity(value.accountId, value.label, value.deviceId, value.deviceModel);
      if (existing.deviceId !== value.deviceId || existing.deviceModel !== value.deviceModel) {
        this.database.updateSession(value.accountId, null, 'reauth_required');
      }
      return { ok: true, data: this.database.listAccounts() };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async removeAccount(accountId: string, mode: 'archive' | 'delete'): Promise<AppResult<AccountSummary[]>> {
    try {
      accountIdSchema.parse(accountId);
      if (mode !== 'archive' && mode !== 'delete') throw new TarumtError('VALIDATION', 'Choose how local data should be handled.');
      this.database.removeAccount(accountId, mode);
      this.selectedAccountChanged?.();
      return { ok: true, data: this.database.listAccounts() };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async getMonitoring(accountId: string, refresh = false): Promise<AppResult<MonitoringData>> {
    try {
      accountIdSchema.parse(accountId);
      const dashboard = this.database.getDashboard(accountId);
      let sessions = this.database.listSessions(accountId);
      let details = this.database.listAttendanceDetails(accountId);
      let source: MonitoringData['source'] = sessions.length > 0 ? 'cached' : 'manual';
      let message: string | undefined;
      let allowAttendanceDetails = true;

      if (refresh && !this.timetableRefreshAttempted.has(accountId)) {
        try {
          const { token } = await this.ensureSession(accountId);
          const initial = await this.client.getTimetable(token);
          const sessionDecision = this.database.observeTimetableSession(accountId, initial.session ?? null);
          if (sessionDecision !== 'accepted') {
            allowAttendanceDetails = false;
            message = sessionDecision === 'old_session' ? 'TARUMT still serves the closed semester. The new workspace is waiting for its own timetable.'
              : sessionDecision === 'new_session_pending' ? 'TARUMT has a new semester. Close the current semester before importing its classes.'
                : sessionDecision === 'identity_required' ? 'Confirm this workspace’s semester identifier in Manage semesters before importing the timetable. Existing work was kept unchanged.'
                : 'The timetable has no recognizable semester identity. Official classes are on hold.';
          } else {
            const weeks = [...new Set(initial.weeks.map(String).filter((week) => week && week.toLowerCase() !== 'all'))];
            const weekResults = await Promise.allSettled(weeks.map((week) => this.client.getTimetable(token, week)));
            const responses = weekResults.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
            if (responses.length === 0) responses.push(initial);
            const normalized = normalizeTimetable(accountId, responses);
            if (normalized.length > 0) {
              this.database.replaceUpstreamSessions(accountId, normalized);
              this.timetableRefreshAttempted.add(accountId);
              sessions = this.database.listSessions(accountId);
              source = 'live';
            } else {
              message = 'TARUMT returned no usable timetable sessions. Manual sessions remain available.';
            }
          }
        } catch (error) {
          if (sessions.length === 0) throw error;
          message = error instanceof Error ? `Using the saved timetable: ${error.message}` : 'Using the saved timetable.';
        }
      }

      if (refresh && allowAttendanceDetails && !this.database.isWaitingForNewSemesterSession(accountId) && !this.attendanceDetailsRefreshAttempted.has(accountId)) {
        try {
          const { token } = await this.ensureSession(accountId);
          const courseCodes = [...new Set([...(dashboard?.courses.map((item) => item.courseCode) ?? []), ...sessions.map((item) => item.courseCode)])].filter(Boolean);
          const responses = await Promise.allSettled(courseCodes.map(async (courseCode) => normalizeAttendanceDetails(courseCode, await this.client.getAttendanceDetails(token, courseCode))));
          const fresh = responses.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
          if (fresh.length > 0) {
            this.database.saveAttendanceDetails(accountId, fresh);
            details = this.database.listAttendanceDetails(accountId);
            this.attendanceDetailsRefreshAttempted.add(accountId);
            source = 'live';
          } else if (courseCodes.length > 0 && details.length > 0) {
            message = message ?? 'Using saved attendance details because TARUMT did not return a fresh record.';
          }
        } catch (error) {
          if (sessions.length === 0 && details.length === 0) throw error;
          message = message ?? (error instanceof Error ? `Using saved attendance data: ${error.message}` : 'Using saved attendance data.');
        }
      }

      const correlated = correlateSessions(
        applyAttendanceDetails(sessions, details),
        dashboard?.today ?? [],
        this.database.listReceipts(accountId, 500),
      );
      correlated.forEach((session) => this.database.saveSession(session));
      this.localDataChanged?.(accountId);
      return {
        ok: true,
        data: buildMonitoringData(
          accountId,
          correlated,
          dashboard?.courses ?? [],
          source,
          dashboard?.updatedAt ?? null,
          message,
          details,
        ),
      };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async refreshNotificationDataInBackground(accountId: string): Promise<void> {
    await this.refreshDashboard(accountId);
    this.timetableRefreshAttempted.delete(accountId);
    this.attendanceDetailsRefreshAttempted.delete(accountId);
    await this.getMonitoring(accountId, true);
    await this.getExamTimetable(accountId, true, true);
  }

  async getExamTimetable(accountId: string, refresh = false, background = false): Promise<AppResult<ExamTimetable>> {
    try {
      accountIdSchema.parse(accountId);
      if (!this.database.getPrivateAccount(accountId)) throw new Error('That TARUMT Profile is unavailable.');
      if (!refresh) return { ok: true, data: this.database.getExamTimetable(accountId) };
      let { account, token } = await this.ensureSession(accountId);
      let response;
      try {
        response = await this.client.getExamTimetable(token);
      } catch (error) {
        if (!(error instanceof TarumtError) || error.code !== 'AUTHENTICATION') throw error;
        ({ account, token } = await this.reauthenticate(account));
        response = await this.client.getExamTimetable(token);
      }
      const previous = this.database.getExamTimetable(accountId);
      const plannerItemsBeforeRefresh = this.database.listPlannerItems(accountId);
      const previousAllRecords = [...previous.records, ...this.database.listUpcomingArchivedExams(accountId)];
      const now = new Date().toISOString();
      const available = response.msg === 'success';
      const allRecords = available ? normalizeExamTimetable(accountId, response, now, account.studentId) : previous.records;
      const archivedRecords = new Map<string, typeof allRecords>();
      const currentCodes = new Set(this.database.listCourses(accountId).map((course) => course.courseCode));
      const hasArchives = this.database.listSemesters(accountId).some((semester) => semester.status === 'closed');
      const currentRecords = allRecords.filter((record) => {
        if (!hasArchives) return true;
        const archived = this.database.archivedSemesterForCourse(accountId, record.courseCode);
        if (archived && !currentCodes.has(record.courseCode)) {
          archivedRecords.set(archived.id, [...(archivedRecords.get(archived.id) ?? []), record]);
          return false;
        }
        return currentCodes.has(record.courseCode) && !archived;
      });
      const records = !available || currentRecords.length === 0 && hasArchives ? previous.records : currentRecords;
      const activeAvailability = available && currentRecords.length === 0 && hasArchives ? 'pending' : available ? 'available' : 'pending';
      const next: ExamTimetable = {
        accountId, availability: activeAvailability,
        sessionDescription: available ? response.sessionDesc?.trim() || null : previous.sessionDescription,
        candidateIndex: available ? response.findexno?.trim() && response.findexno.trim() !== '-' ? response.findexno.trim() : null : previous.candidateIndex,
        records, lastAttemptedAt: now, lastSuccessfulAt: available ? now : previous.lastSuccessfulAt,
        message: available && activeAvailability === 'pending' ? 'TARUMT is still showing exams for the closed semester.' : available ? null : response.msgdesc?.trim() || 'The official exam timetable is not available yet.',
      };
      this.database.saveExamTimetable(accountId, next);
      if (available) {
        this.refreshLinkedPlannerItems(accountId, plannerItemsBeforeRefresh, records, now);
        for (const [semesterId, archiveRecords] of archivedRecords) this.database.updateArchivedExams(accountId, semesterId, archiveRecords, { ...next, records: archiveRecords });
        this.localDataChanged?.(accountId);
        if (background) {
          const byId = new Map(previousAllRecords.map((record) => [record.id, record]));
          const changed = allRecords.find((record) => {
            const prior = byId.get(record.id);
            return prior && (prior.examDate !== record.examDate || prior.startTime !== record.startTime
              || (prior.venue && record.venue && prior.venue !== record.venue)
              || (prior.seatingRange && record.seatingRange && prior.seatingRange !== record.seatingRange)
              || (prior.candidateIndex && record.candidateIndex && prior.candidateIndex !== record.candidateIndex));
          });
          const details = allRecords.find((record) => {
            const prior = byId.get(record.id);
            return prior && ((!prior.venue && Boolean(record.venue)) || (!prior.seatingRange && Boolean(record.seatingRange)) || (!prior.candidateIndex && Boolean(record.candidateIndex)));
          });
          const kind = changed ? 'changed' : details ? 'details' : previousAllRecords.length === 0 && allRecords.length > 0 ? 'published' : null;
          if (kind) this.examChange?.(accountId, kind, now, (changed || details || allRecords[0])?.id ?? null);
        }
      }
      return { ok: true, data: next };
    } catch (error) {
      const cached = this.database.getExamTimetable(accountId);
      if (cached.records.length > 0) return { ok: true, data: { ...cached, message: error instanceof Error ? `Using saved exam timetable: ${error.message}` : 'Using saved exam timetable.' } };
      return toAppFailure(error);
    }
  }

  async listSemesters(accountId: string): Promise<AppResult<SemesterWorkspace[]>> {
    try {
      accountIdSchema.parse(accountId);
      if (!this.database.getPrivateAccount(accountId)) throw new Error('That TARUMT Profile is unavailable.');
      return { ok: true, data: this.database.listSemesters(accountId) };
    } catch (error) { return toAppFailure(error); }
  }

  async getSemesterArchive(accountId: string, semesterId: string): Promise<AppResult<SemesterArchive>> {
    try {
      accountIdSchema.parse(accountId);
      const archive = this.database.getSemesterArchive(accountId, semesterId);
      if (!archive) throw new Error('That semester archive is unavailable.');
      return { ok: true, data: archive };
    } catch (error) { return toAppFailure(error); }
  }

  async closeSemester(accountId: string, nextLabel: string): Promise<AppResult<SemesterWorkspace[]>> {
    try {
      accountIdSchema.parse(accountId);
      const semesters = this.database.closeSemester(accountId, nextLabel);
      this.timetableRefreshAttempted.delete(accountId);
      this.attendanceDetailsRefreshAttempted.delete(accountId);
      this.localDataChanged?.(accountId);
      this.selectedAccountChanged?.();
      return { ok: true, data: semesters };
    } catch (error) { return toAppFailure(error); }
  }

  async setSemesterIdentifier(accountId: string, semesterId: string, identifier: string, confirmation: string): Promise<AppResult<SemesterWorkspace[]>> {
    try {
      accountIdSchema.parse(accountId);
      if (this.database.getSelectedAccountId() !== accountId) throw new Error('Select this Profile before editing its semester identifier.');
      const semesters = this.database.setSemesterIdentifier(accountId, semesterId, identifier, confirmation);
      this.timetableRefreshAttempted.delete(accountId); this.attendanceDetailsRefreshAttempted.delete(accountId);
      this.localDataChanged?.(accountId); return { ok: true, data: semesters };
    } catch (error) { return toAppFailure(error); }
  }

  async saveManualSession(input: ClassSession): Promise<AppResult<MonitoringData>> {
    try {
      const session = classSessionSchema.parse({ ...input, statusSource: 'manual' });
      if (!this.database.getPrivateAccount(session.accountId)) throw new TarumtError('VALIDATION', 'That saved account no longer exists.');
      this.database.saveSession({ ...session, statusSource: 'manual' });
      return this.getMonitoring(session.accountId, false);
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async listCourses(accountId: string): Promise<AppResult<CourseCatalogEntry[]>> {
    try {
      accountIdSchema.parse(accountId);
      return { ok: true, data: this.database.listCourses(accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async saveLocalCourse(input: LocalCourseInput): Promise<AppResult<CourseCatalogEntry[]>> {
    try {
      const course = localCourseInputSchema.parse(input);
      if (!this.database.getPrivateAccount(course.accountId)) throw new TarumtError('VALIDATION', 'That saved account no longer exists.');
      this.database.saveLocalCourse(course);
      this.localDataChanged?.(course.accountId);
      return { ok: true, data: this.database.listCourses(course.accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async setCoursePinned(accountId: string, courseCode: string, pinned: boolean): Promise<AppResult<CourseCatalogEntry[]>> {
    try {
      accountIdSchema.parse(accountId);
      const normalizedCode = localCourseInputSchema.shape.courseCode.parse(courseCode);
      this.database.setCoursePinned(accountId, normalizedCode, pinned);
      this.localDataChanged?.(accountId);
      return { ok: true, data: this.database.listCourses(accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async listPlannerItems(accountId: string): Promise<AppResult<PlannerItem[]>> {
    try {
      accountIdSchema.parse(accountId);
      return { ok: true, data: this.database.listPlannerItems(accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  getCampusDetection(accountId: string): AppResult<boolean> {
    try {
      accountIdSchema.parse(accountId);
      if (!this.database.getPrivateAccount(accountId)) throw new Error('That TARUMT Profile is unavailable.');
      return { ok: true, data: this.database.campusDetectionEnabled(accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  setCampusDetection(accountId: string, enabled: boolean): AppResult<boolean> {
    const current = this.getCampusDetection(accountId);
    if (!current.ok) return current;
    if (typeof enabled !== 'boolean') return { ok: false, code: 'VALIDATION', message: 'Choose on or off.' };
    try {
      this.database.setCampusDetection(accountId, enabled);
      return { ok: true, data: enabled };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async getNotificationPreferences(accountId: string): Promise<AppResult<NotificationPreferences>> {
    try {
      accountIdSchema.parse(accountId);
      if (!this.database.getPrivateAccount(accountId)) throw new Error('That TARUMT Profile is unavailable.');
      return { ok: true, data: this.database.getNotificationPreferences(accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async saveNotificationPreferences(accountId: string, preferences: NotificationPreferences): Promise<AppResult<NotificationPreferences>> {
    try {
      accountIdSchema.parse(accountId);
      this.database.saveNotificationPreferences(accountId, preferences);
      return { ok: true, data: this.database.getNotificationPreferences(accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async savePlannerItem(input: PlannerItem): Promise<AppResult<PlannerItem[]>> {
    try {
      let item = plannerItemSchema.parse(input);
      const previous = this.database.getPlannerItem(item.accountId, item.id);
      const currentSemester = this.database.getCurrentSemester(item.accountId);
      if (!currentSemester) throw new Error('The current semester is unavailable.');
      if (item.semesterId && item.semesterId !== currentSemester.id) throw new Error('A closed-semester Planner item cannot be edited.');
      if (previous?.revisionForPlannerItemId && item.revisionForPlannerItemId !== previous.revisionForPlannerItemId) {
        throw new Error('A Revision Session cannot be moved to another Final Exam.');
      }
      if (item.scheduleLink && (item.scheduleLink.sessionId !== item.id
        || Date.parse(item.scheduleLink.endsAt) <= Date.parse(item.scheduleLink.startsAt))) {
        throw new Error('The Schedule Plan link must identify this session and a positive time range.');
      }
      if (item.type === 'study_session') {
        if ((!item.revisionForPlannerItemId && !item.scheduleLink) || !item.studyDurationMinutes || !item.dueTime) {
          throw new Error('A Revision Session needs a linked Final Exam, start time, and duration.');
        }
        if (item.status === 'graded') throw new Error('A Revision Session can be planned, started, or done, but not graded.');
        const parent = item.revisionForPlannerItemId ? this.database.getPlannerItem(item.accountId, item.revisionForPlannerItemId) : null;
        if (item.revisionForPlannerItemId && !parent && !previous) throw new Error('The linked Final Exam is unavailable.');
        if (parent && (parent.type !== 'final_exam' || parent.id === item.id
          || (parent.semesterId && parent.semesterId !== currentSemester.id))) {
          throw new Error('A Revision Session must link to a Final Exam in the current semester.');
        }
        const sessionStart = Date.parse(`${item.dueDate}T${item.dueTime}:00+08:00`);
        const examStart = parent ? Date.parse(`${parent.dueDate}T${parent.dueTime ?? '23:59'}:00+08:00`) : NaN;
        if (parent && (!Number.isFinite(sessionStart) || !Number.isFinite(examStart)
          || sessionStart + item.studyDurationMinutes * 60_000 > examStart)) {
          throw new Error('Schedule the Revision Session before its Final Exam.');
        }
      } else if (item.revisionForPlannerItemId || item.studyDurationMinutes || item.scheduleLink) {
        throw new Error('Only a Revision Session can carry a revision link and duration.');
      }
      if (!previous?.officialExamLink && item.officialExamLink) throw new Error('Track an official exam from the official timetable.');
      if (previous?.officialExamLink) {
        const officialRecord = this.database.getExamTimetable(item.accountId).records
          .find((record) => record.id === previous.officialExamLink?.examId);
        item = officialRecord
          ? applyOfficialExamToPlannerItem({ ...item, officialExamLink: previous.officialExamLink }, officialRecord, previous.officialExamLink.linkedAt, item.updatedAt)
          : preserveLinkedExamSchedule({ ...item, officialExamLink: previous.officialExamLink });
      }
      const scopedItem = { ...item, semesterId: currentSemester.id, notificationText: item.notificationText?.trim() || null };
      const savedItem = scopedItem.status === 'submitted' || scopedItem.status === 'graded'
        ? { ...scopedItem, pinnedAt: null }
        : scopedItem;
      this.persistPlannerItem(previous, savedItem);
      return { ok: true, data: this.database.listPlannerItems(savedItem.accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async trackExamInPlanner(accountId: string, examId: string, plannerItemId?: string | null): Promise<AppResult<PlannerItem[]>> {
    try {
      accountIdSchema.parse(accountId);
      if (!examId) throw new Error('Choose an official exam to track.');
      const exam = this.database.getExamTimetable(accountId).records.find((record) => record.id === examId);
      if (!exam) throw new Error('That official exam is no longer available in the current timetable.');
      const currentSemester = this.database.getCurrentSemester(accountId);
      if (!currentSemester) throw new Error('The current semester is unavailable.');
      const items = this.database.listPlannerItems(accountId);
      const alreadyLinked = items.find((item) => item.officialExamLink?.examId === examId);
      const candidates = items.filter((item) => item.id !== alreadyLinked?.id && item.type === 'final_exam' && !item.officialExamLink
        && (!item.semesterId || item.semesterId === currentSemester.id)
        && (item.courseCode ?? '').trim().toUpperCase() === exam.courseCode.trim().toUpperCase());
      const resolvedPlannerItemId = plannerItemId === undefined && candidates.length === 1 ? candidates[0].id : plannerItemId;
      if (alreadyLinked && !resolvedPlannerItemId) return { ok: true, data: items };
      const now = new Date().toISOString();
      const previous = typeof resolvedPlannerItemId === 'string' ? this.database.getPlannerItem(accountId, resolvedPlannerItemId) : null;
      if (typeof resolvedPlannerItemId === 'string' && !previous) throw new Error('That Planner item is unavailable.');
      if (previous) {
        if (previous.semesterId && previous.semesterId !== currentSemester.id) throw new Error('A closed-semester Planner item cannot be linked.');
        if (previous.type !== 'final_exam') throw new Error('Only a Final exam Planner item can track an official exam.');
        if ((previous.courseCode ?? '').trim().toUpperCase() !== exam.courseCode.trim().toUpperCase()) throw new Error('The Planner item and official exam must use the same course code.');
        if (previous.officialExamLink) throw new Error('That Planner item already tracks an official exam.');
      }
      const mergeNotes = (primary: string, secondary?: string) => !secondary?.trim() || primary.includes(secondary.trim())
        ? primary : primary.trim() ? `${primary.trim()}\n\n${secondary.trim()}` : secondary.trim();
      const base: PlannerItem = previous ? {
        ...previous,
        notes: mergeNotes(previous.notes, alreadyLinked?.notes),
        link: previous.link ?? alreadyLinked?.link ?? null,
        submissionUrl: previous.submissionUrl ?? alreadyLinked?.submissionUrl ?? null,
        attachmentPaths: [...new Set([...previous.attachmentPaths, ...(alreadyLinked?.attachmentPaths ?? [])])],
        attachmentReferences: [...new Map([...(previous.attachmentReferences ?? []), ...(alreadyLinked?.attachmentReferences ?? [])].map((reference) => [reference.id, reference])).values()],
        remindersEnabled: previous.remindersEnabled ?? alreadyLinked?.remindersEnabled,
        reminders: previous.reminders ?? alreadyLinked?.reminders,
        notificationText: previous.notificationText ?? alreadyLinked?.notificationText ?? null,
      } : {
        id: randomUUID(), accountId, semesterId: currentSemester.id, type: 'final_exam',
        title: `${exam.courseName} final exam`, courseCode: exam.courseCode,
        dueDate: exam.examDate, dueTime: exam.startTime, priority: 'none', status: 'planned',
        notes: '', link: null, submissionUrl: null, attachmentPaths: [], pinnedAt: null,
        remindersEnabled: true, reminders: structuredClone(NEW_PLANNER_REMINDERS), notificationText: null,
        createdAt: now, updatedAt: now,
      };
      const linked = plannerItemSchema.parse(applyOfficialExamToPlannerItem({ ...base, semesterId: currentSemester.id }, exam, now, now));
      this.persistPlannerItem(previous, linked);
      if (alreadyLinked && alreadyLinked.id !== linked.id) {
        this.database.removePlannerItemWithSync(accountId, alreadyLinked.id, this.plannerDeleteMutation(alreadyLinked));
        this.localDataChanged?.(accountId);
      }
      return { ok: true, data: this.database.listPlannerItems(accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  private persistPlannerItem(previous: PlannerItem | null, item: PlannerItem): void {
    if (item.pinnedAt) {
      const otherPinnedItems = this.database.listPlannerItems(item.accountId)
        .filter((candidate) => candidate.id !== item.id && (candidate.status === 'planned' || candidate.status === 'started') && Boolean(candidate.pinnedAt))
        .sort((left, right) => (left.pinnedAt ?? '').localeCompare(right.pinnedAt ?? ''));
      if (otherPinnedItems.length >= 3) this.database.savePlannerItem({ ...otherPinnedItems[0], pinnedAt: null, updatedAt: item.updatedAt });
    }
    this.database.savePlannerItemWithSync(item, this.plannerSyncMutation(previous, item));
    this.localDataChanged?.(item.accountId);
  }

  private refreshLinkedPlannerItems(accountId: string, previousItems: PlannerItem[], records: ExamRecord[], updatedAt: string): void {
    const byId = new Map(records.map((record) => [record.id, record]));
    for (const previous of previousItems) {
      const record = previous.officialExamLink ? byId.get(previous.officialExamLink.examId) : null;
      if (!record) continue;
      const candidate = applyOfficialExamToPlannerItem(previous, record, previous.officialExamLink!.linkedAt, previous.updatedAt);
      if (changedPlannerFields(previous, candidate).length === 0) continue;
      const next = { ...candidate, updatedAt };
      this.database.savePlannerItemWithSync(next, this.plannerSyncMutation(previous, next));
    }
  }

  async removePlannerItem(accountId: string, itemId: string): Promise<AppResult<PlannerItem[]>> {
    try {
      accountIdSchema.parse(accountId);
      const existing = this.database.getPlannerItem(accountId, itemId);
      this.database.removePlannerItemWithSync(accountId, itemId, existing ? this.plannerDeleteMutation(existing) : null);
      this.localDataChanged?.(accountId);
      return { ok: true, data: this.database.listPlannerItems(accountId) };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  private plannerDeleteMutation(item: PlannerItem): SyncMutation | null {
    const version = this.database.getSyncRecordVersion(item.accountId, 'planner_item', item.id);
    const hasPending = this.database.hasPendingSyncMutation(item.accountId, 'planner_item', item.id);
    if (!this.database.getCloudLink(item.accountId) || (!version && !hasPending)) return null;
    const deletedAt = new Date().toISOString();
    return {
      mutationId: randomUUID(), accountId: item.accountId, entityType: 'planner_item', entityId: item.id,
      operation: 'delete', baseRevision: version?.revision ?? null, changedFields: ['deletedAt'],
      payload: { id: item.id, deletedAt }, createdAt: deletedAt, attemptCount: 0, lastError: null,
    };
  }

  private plannerSyncMutation(previous: PlannerItem | null, next: PlannerItem): SyncMutation | null {
    if (!this.database.getCloudLink(next.accountId)) return null;
    const changedFields = changedPlannerFields(previous, next);
    if (changedFields.length === 0) return null;
    const version = this.database.getSyncRecordVersion(next.accountId, 'planner_item', next.id);
    return {
      mutationId: randomUUID(),
      accountId: next.accountId,
      entityType: 'planner_item',
      entityId: next.id,
      operation: version ? 'update' : 'create',
      baseRevision: version?.revision ?? null,
      changedFields,
      payload: plannerSyncPayload(next),
      createdAt: new Date().toISOString(),
      attemptCount: 0,
      lastError: null,
    };
  }

  async getGradeWorkspace(accountId: string, refreshOfficial = false): Promise<AppResult<GradeWorkspace>> {
    try {
      accountIdSchema.parse(accountId);
      let officialResults = this.database.getOfficialResults(accountId);
      if (refreshOfficial) {
        try {
          const { token } = await this.ensureSession(accountId);
          const [current, overall] = await Promise.allSettled([this.client.getCurrentResults(token), this.client.getOverallResults(token)]);
          if (current.status === 'fulfilled' || overall.status === 'fulfilled') {
            officialResults = normalizeOfficialResults(current.status === 'fulfilled' ? current.value : null, overall.status === 'fulfilled' ? overall.value : null,
              this.database.getOfficialResults(accountId, true));
            this.database.saveOfficialResults(accountId, officialResults);
            this.localDataChanged?.(accountId);
            officialResults = this.database.getOfficialResults(accountId) ?? officialResults;
          } else if (officialResults) officialResults = { ...officialResults, source: 'cached', message: 'Official results could not be refreshed.' };
        } catch (error) {
          if (!officialResults) throw error;
          officialResults = { ...officialResults, source: 'cached', message: error instanceof Error ? error.message : 'Official results could not be refreshed.' };
        }
      }
      return { ok: true, data: { courses: this.database.listGradeCourses(accountId), settings: this.database.getGradeSettings(accountId), officialResults } };
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async saveGradeCourse(input: GradeCoursePlan): Promise<AppResult<GradeWorkspace>> {
    try {
      const course = gradeCourseSchema.parse(input);
      const componentWeight = course.components.reduce((sum, item) => sum + item.weight, 0);
      if (course.componentWeightMode === 'coursework' && 100 - course.finalExamWeight > 0 && Math.abs(componentWeight - 100) > 0.01) {
        throw new TarumtError('VALIDATION', 'Coursework component weights must add up to 100%.');
      }
      if (course.componentWeightMode !== 'coursework' && componentWeight + course.finalExamWeight > 100.01) {
        throw new TarumtError('VALIDATION', 'Coursework and final-exam weights cannot exceed 100%.');
      }
      if (course.components.some((item) => item.score !== null && item.maximum === null)) {
        throw new TarumtError('VALIDATION', 'Enter the maximum mark when a component score is present.');
      }
      if (course.components.some((item) => item.expectedScore != null && item.maximum === null)) {
        throw new TarumtError('VALIDATION', 'Enter the maximum mark when an expected component score is present.');
      }
      if (course.components.some((item) => item.score !== null && item.maximum !== null && item.score > item.maximum)) {
        throw new TarumtError('VALIDATION', 'A component score cannot be higher than its maximum mark.');
      }
      if (course.components.some((item) => item.expectedScore != null && item.maximum !== null && item.expectedScore > item.maximum)) {
        throw new TarumtError('VALIDATION', 'An expected component score cannot be higher than its maximum mark.');
      }
      this.database.saveGradeCourse(course);
      this.localDataChanged?.(course.accountId);
      return this.getGradeWorkspace(course.accountId);
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async removeGradeCourse(accountId: string, courseId: string): Promise<AppResult<GradeWorkspace>> {
    try {
      accountIdSchema.parse(accountId);
      this.database.removeGradeCourse(accountId, courseId);
      this.localDataChanged?.(accountId);
      return this.getGradeWorkspace(accountId);
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async saveGradeSettings(accountId: string, input: GradeSettings): Promise<AppResult<GradeWorkspace>> {
    try {
      accountIdSchema.parse(accountId);
      const settings = gradeSettingsSchema.parse(input);
      this.database.saveGradeSettings(accountId, settings);
      this.localDataChanged?.(accountId);
      return this.getGradeWorkspace(accountId);
    } catch (error) {
      return toAppFailure(error);
    }
  }

  async saveResultTermLabel(input: ResultTermLabelInput): Promise<AppResult<GradeWorkspace>> {
    try {
      const value = resultTermLabelSchema.parse(input);
      if (!this.database.getPrivateAccount(value.accountId)) throw new TarumtError('VALIDATION', 'That saved account no longer exists.');
      this.database.saveResultTermLabel(value.accountId, value.session, value.label);
      this.localDataChanged?.(value.accountId);
      return this.getGradeWorkspace(value.accountId, false);
    } catch (error) {
      return toAppFailure(error);
    }
  }

  private async ensureSession(accountId: string): Promise<{ account: PrivateAccount; token: string }> {
    const account = this.database.getPrivateAccount(accountId);
    if (!account) throw new TarumtError('VALIDATION', 'That saved account no longer exists.');
    if (account.sessionState === 'cloud_locked' || !account.encryptedPassword) {
      throw new TarumtError('AUTHENTICATION', 'Enter this TARUMT Profile password once to unlock it on this device.');
    }

    const existingToken = account.encryptedToken ? this.cipher.decrypt(account.encryptedToken) : null;
    if (existingToken && !tokenExpired(existingToken)) {
      return { account, token: existingToken };
    }

    return this.reauthenticate(account);
  }

  private async reauthenticate(account: PrivateAccount): Promise<{ account: PrivateAccount; token: string }> {
    const password = this.cipher.decrypt(account.encryptedPassword);
    try {
      const response = await this.client.login({
        username: account.studentId,
        password,
        deviceId: account.deviceId,
        deviceModel: account.deviceModel,
      });
      const encryptedToken = this.cipher.encrypt(response.token!);
      this.database.updateSession(account.id, encryptedToken, 'active');
      return {
        account: {
          ...account,
          encryptedToken,
          sessionState: 'active',
        },
        token: response.token!,
      };
    } catch (error) {
      this.database.updateSession(account.id, null, 'reauth_required');
      throw new TarumtError(
        'AUTHENTICATION',
        error instanceof Error ? error.message : 'Sign in again to continue.',
      );
    }
  }
}
