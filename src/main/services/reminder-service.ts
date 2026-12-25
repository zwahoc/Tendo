import { Notification } from 'electron';
import type { ClassSession, ExamRecord, NotificationNavigation, PlannerItem, ReminderRule } from '../../shared/contracts';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../../shared/reminder-preferences';
import type { DatabaseService } from '../persistence/database';

export type AttendanceReminderKind = 'attendance_five_minutes' | 'attendance_class_ended' | `attendance_before_${number}`;
export type DeadlineReminderKind = 'deadline_week' | 'deadline_three_days' | 'deadline_day' | 'deadline_hour' | `deadline_custom_${string}`;
export type ReminderScanMode = 'regular' | 'recovery';

export interface ReminderOccurrence<Kind extends string = string> {
  kind: Kind;
  scheduledFor: string;
}

interface NotificationContent {
  title: string;
  body: string;
}

interface NotificationHandlers {
  onClick: () => void;
  onShow: () => void;
  onFailed: (error: string) => void;
}

interface DeliveryRecord {
  targetId: string;
  kind: string;
  scheduledFor: string;
}

interface ScheduledAcademicReminder extends DeliveryRecord {
  source: 'planner' | 'exam';
  item?: PlannerItem;
  exam?: ExamRecord;
}

export interface ReminderServiceOptions {
  notify?: (content: NotificationContent, handlers: NotificationHandlers) => void;
  supported?: () => boolean;
  navigate?: (target: NotificationNavigation) => void;
  refreshSelectedAccount?: (accountId: string) => Promise<void>;
  scanIntervalMs?: number;
  refreshIntervalMs?: number;
  now?: () => Date;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DEADLINE_OFFSETS: Array<[DeadlineReminderKind, number]> = [
  ['deadline_week', 7 * DAY],
  ['deadline_three_days', 3 * DAY],
  ['deadline_day', DAY],
  ['deadline_hour', HOUR],
];

function validTime(value: string): number | null {
  const parsed = new Date(value).valueOf();
  return Number.isFinite(parsed) ? parsed : null;
}

function plannerDueAt(item: PlannerItem): number | null {
  return validTime(`${item.dueDate}T${item.dueTime ?? '23:59'}:00+08:00`);
}

export function dueAttendanceReminders(
  session: ClassSession,
  now = new Date(),
  mode: ReminderScanMode = 'regular',
  minutesBeforeEnd: number[] = DEFAULT_NOTIFICATION_PREFERENCES.attendanceMinutesBeforeEnd,
): Array<ReminderOccurrence<AttendanceReminderKind>> {
  if (session.takenAt || session.status === 'attended' || session.status === 'cancelled' || session.status === 'on_leave') return [];
  const endsAt = validTime(session.endsAt);
  if (endsAt === null) return [];
  const nowAt = now.valueOf();
  const reminders: Array<ReminderOccurrence<AttendanceReminderKind>> = [];
  const positiveMinutes = [...new Set(minutesBeforeEnd.filter((minutes) => minutes > 0))];
  const newestRecoverable = mode === 'recovery'
    ? positiveMinutes.filter((minutes) => nowAt >= endsAt - minutes * MINUTE && nowAt < endsAt).sort((left, right) => left - right)[0]
    : null;
  for (const minutes of new Set(minutesBeforeEnd)) {
    const scheduledAt = endsAt - minutes * MINUTE;
    if (minutes === 0) {
      if (mode === 'regular' && nowAt >= endsAt && nowAt - endsAt <= 2 * MINUTE) {
        reminders.push({ kind: 'attendance_class_ended', scheduledFor: new Date(endsAt).toISOString() });
      }
    } else if (mode === 'recovery' ? minutes === newestRecoverable : nowAt >= scheduledAt && nowAt - scheduledAt < 2 * MINUTE && nowAt < endsAt) {
      reminders.push({ kind: minutes === 5 ? 'attendance_five_minutes' : `attendance_before_${minutes}`, scheduledFor: new Date(scheduledAt).toISOString() });
    }
  }
  return reminders;
}

export function reminderTime(dueDate: string, dueTime: string | null, rule: ReminderRule): number | null {
  if (rule.unit === 'minutes' || rule.unit === 'hours') {
    const due = validTime(`${dueDate}T${dueTime ?? '23:59'}:00+08:00`);
    return due === null ? null : due - rule.amount * (rule.unit === 'hours' ? HOUR : MINUTE);
  }
  const date = new Date(`${dueDate}T12:00:00+08:00`);
  if (Number.isNaN(date.valueOf())) return null;
  date.setUTCDate(date.getUTCDate() - rule.amount * (rule.unit === 'weeks' ? 7 : 1));
  const targetDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return validTime(`${targetDay}T${rule.atTime ?? dueTime ?? '23:59'}:00+08:00`);
}

export function dueDeadlineReminders(
  item: PlannerItem,
  now = new Date(),
): Array<ReminderOccurrence<DeadlineReminderKind>> {
  if (item.status === 'submitted' || item.status === 'graded') return [];
  const dueAt = plannerDueAt(item);
  if (dueAt === null) return [];
  const nowAt = now.valueOf();
  if (item.remindersEnabled === false) return [];
  if (item.reminders) {
    return item.reminders.flatMap((rule) => {
      const scheduledAt = reminderTime(item.dueDate, item.dueTime, rule);
      if (scheduledAt === null || scheduledAt > dueAt) return [];
      const lateness = nowAt - scheduledAt;
      return lateness >= 0 && lateness < HOUR
        ? [{ kind: `deadline_custom_${rule.id}` as DeadlineReminderKind, scheduledFor: new Date(scheduledAt).toISOString() }]
        : [];
    });
  }
  return DEADLINE_OFFSETS.flatMap(([kind, offset]) => {
    const scheduledAt = dueAt - offset;
    const lateness = nowAt - scheduledAt;
    return lateness >= 0 && lateness < HOUR
      ? [{ kind, scheduledFor: new Date(scheduledAt).toISOString() }]
      : [];
  });
}

function thresholdBand(rate: number): 'safe' | 'warning' | 'critical' {
  if (rate > 85) return 'safe';
  if (rate >= 80) return 'warning';
  return 'critical';
}

function deadlineTitle(kind: DeadlineReminderKind): string {
  if (kind.startsWith('deadline_custom_')) return 'Upcoming deadline';
  if (kind === 'deadline_week') return 'Due in one week';
  if (kind === 'deadline_three_days') return 'Due in three days';
  if (kind === 'deadline_day') return 'Due tomorrow';
  return 'Due in one hour';
}

function withNotificationText(body: string, text?: string | null): string {
  const extra = text?.trim();
  return extra ? `${body}\n${extra}` : body;
}

function officialExamBody(exam: ExamRecord): string {
  const date = new Intl.DateTimeFormat('en-MY', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    .format(new Date(`${exam.examDate}T${exam.startTime}:00+08:00`));
  return [exam.courseCode, date, exam.venue, exam.seatingRange ? `Seat ${exam.seatingRange}` : null].filter(Boolean).join(' · ');
}

export class ReminderService {
  private scanTimer: ReturnType<typeof setInterval> | null = null;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private scanning = false;
  private refreshing = false;
  private readonly attemptedNotifications = new Set<string>();
  private readonly attendanceRefreshes = new Map<string, number>();
  private readonly activeNotifications = new Set<Notification>();
  private readonly now: () => Date;
  private readonly notify: NonNullable<ReminderServiceOptions['notify']>;
  private readonly supported: NonNullable<ReminderServiceOptions['supported']>;

  constructor(
    private readonly database: DatabaseService,
    private readonly options: ReminderServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.supported = options.supported ?? (() => Notification.isSupported());
    this.notify = options.notify ?? ((content, handlers) => {
      const notification = new Notification(content);
      this.activeNotifications.add(notification);
      notification.once('click', handlers.onClick);
      notification.once('show', handlers.onShow);
      notification.once('failed', (_event, error) => {
        this.activeNotifications.delete(notification);
        handlers.onFailed(error);
      });
      notification.once('close', () => this.activeNotifications.delete(notification));
      notification.show();
    });
  }

  start(): void {
    void this.scanNow('recovery');
    this.scanTimer = setInterval(
      () => void this.scanNow('regular'),
      this.options.scanIntervalMs ?? 30_000,
    );
    this.refreshTimer = setInterval(
      () => void this.refreshSelectedAccount(),
      this.options.refreshIntervalMs ?? 60 * MINUTE,
    );
  }

  stop(): void {
    if (this.scanTimer) clearInterval(this.scanTimer);
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.scanTimer = null;
    this.refreshTimer = null;
  }

  accountChanged(): void {
    void this.scanNow('recovery');
  }

  resumed(): void {
    void this.scanNow('recovery');
  }

  notifyExamChange(accountId: string, kind: 'published' | 'details' | 'changed', observedAt: string, examId: string | null): void {
    if (!this.supported() || this.database.getSelectedAccountId() !== accountId) return;
    const preferences = this.database.getNotificationPreferences(accountId);
    if (kind === 'published' && !preferences.examPublishedEnabled) return;
    if (kind === 'details' && !preferences.examDetailsEnabled) return;
    if (kind === 'changed' && !preferences.examChangedEnabled) return;
    const title = kind === 'published' ? 'Official exam timetable released' : kind === 'details' ? 'Exam venue and seating details released' : 'Official exam details changed';
    this.deliver(accountId, 'exam-timetable', `exam_${kind}`, observedAt, {
      title, body: 'Open Planner to review the latest TARUMT timetable.',
    }, { screen: 'planner', action: 'exam_details', accountId, examId });
  }

  async refreshSelectedAccount(): Promise<void> {
    if (this.refreshing || !this.options.refreshSelectedAccount) return;
    const accountId = this.database.getSelectedAccountId();
    if (!accountId || !this.database.getPrivateAccount(accountId)) return;
    this.refreshing = true;
    try {
      await this.options.refreshSelectedAccount(accountId);
    } finally {
      this.refreshing = false;
      await this.scanNow('regular');
    }
  }

  async scanNow(mode: ReminderScanMode = 'regular'): Promise<void> {
    if (this.scanning || !this.supported()) return;
    const accountId = this.database.getSelectedAccountId();
    if (!accountId) return;
    const account = this.database.getPrivateAccount(accountId);
    if (!account || account.sessionState === 'logged_out' || account.sessionState === 'cloud_locked') return;

    this.scanning = true;
    try {
      let now = this.now();
      const preferences = this.database.getNotificationPreferences(accountId);
      let sessions = this.database.listSessions(accountId);
      const hasDueAttendance = preferences.attendanceEnabled && sessions.some((session) => dueAttendanceReminders(session, now, mode, preferences.attendanceMinutesBeforeEnd).length > 0);
      if (hasDueAttendance && this.options.refreshSelectedAccount) {
        const lastRefresh = this.attendanceRefreshes.get(accountId) ?? 0;
        if (now.valueOf() - lastRefresh >= MINUTE) {
          this.attendanceRefreshes.set(accountId, now.valueOf());
          try {
            await this.refreshSelectedAccount();
            sessions = this.database.listSessions(accountId);
            now = this.now();
          } catch (error) {
            console.error('[Tendo notifications] attendance verification failed:', error);
          }
        }
      }

      for (const session of preferences.attendanceEnabled ? sessions : []) {
        for (const occurrence of dueAttendanceReminders(session, now, mode, preferences.attendanceMinutesBeforeEnd)) {
          const { kind, scheduledFor } = occurrence;
          if (this.database.hasNotification(accountId, session.id, kind, scheduledFor)) continue;
          const endingSoon = kind !== 'attendance_class_ended';
          const minutesBefore = kind === 'attendance_five_minutes' ? 5 : Number(kind.slice('attendance_before_'.length));
          this.deliver(
            accountId,
            session.id,
            kind,
            scheduledFor,
            {
              title: endingSoon ? `Attendance ends in ${minutesBefore} ${minutesBefore === 1 ? 'minute' : 'minutes'}` : 'Class ended without attendance',
              body: `${session.courseCode} · ${session.courseName}`,
            },
            endingSoon
              ? {
                  screen: 'courses', action: 'attendance_entry', accountId, sessionId: session.id,
                  courseCode: session.courseCode, courseName: session.courseName,
                  classType: session.classType, startsAt: session.startsAt, endsAt: session.endsAt,
                }
              : { screen: 'courses', action: 'session_details', accountId, sessionId: session.id },
          );
        }
      }

      const plannerItems = this.database.listPlannerItems(accountId);
      const exams = [...this.database.getExamTimetable(accountId).records, ...this.database.listUpcomingArchivedExams(accountId)];
      const linkedItemsByExam = new Map(plannerItems.flatMap((item) => item.officialExamLink ? [[item.officialExamLink.examId, item] as const] : []));
      const scheduledAcademic: ScheduledAcademicReminder[] = [];
      for (const item of plannerItems) {
        for (const occurrence of dueDeadlineReminders(item, now)) scheduledAcademic.push({ source: 'planner', targetId: item.id, item, ...occurrence });
      }

      if (preferences.examEnabled) {
        for (const exam of exams) {
          const beginsAt = validTime(`${exam.examDate}T${exam.startTime}:00+08:00`);
          if (beginsAt === null || now.valueOf() >= beginsAt) continue;
          for (const rule of preferences.examReminders) {
            const scheduledAt = reminderTime(exam.examDate, exam.startTime, rule);
            if (scheduledAt === null || scheduledAt > beginsAt) continue;
            const lateness = now.valueOf() - scheduledAt;
            if (lateness < 0 || lateness >= HOUR) continue;
            const kind = `exam_reminder_${rule.id}`;
            const scheduledFor = new Date(scheduledAt).toISOString();
            scheduledAcademic.push({ source: 'exam', targetId: exam.id, exam, kind, scheduledFor });
          }
        }
      }

      const groupedAcademic = new Map<string, ScheduledAcademicReminder[]>();
      for (const reminder of scheduledAcademic) {
        const linkedExamId = reminder.source === 'planner' ? reminder.item?.officialExamLink?.examId
          : linkedItemsByExam.has(reminder.exam!.id) ? reminder.exam!.id : null;
        const key = linkedExamId ? `linked:${linkedExamId}:${reminder.scheduledFor}`
          : `${reminder.source}:${reminder.targetId}:${reminder.scheduledFor}`;
        groupedAcademic.set(key, [...(groupedAcademic.get(key) ?? []), reminder]);
      }
      for (const [groupKey, reminders] of groupedAcademic) {
        const pending = reminders.filter((reminder) => !this.database.hasNotification(accountId, reminder.targetId, reminder.kind, reminder.scheduledFor));
        if (pending.length === 0) continue;
        const planner = pending.find((reminder) => reminder.source === 'planner')?.item;
        const exam = pending.find((reminder) => reminder.source === 'exam')?.exam;
        const first = pending[0];
        if (planner && exam) {
          this.deliver(accountId, planner.id, 'linked_exam_combined', first.scheduledFor, {
            title: 'Final exam reminder',
            body: withNotificationText(`${planner.title}\n${officialExamBody(exam)}`, planner.notificationText),
          }, { screen: 'planner', action: 'planner_details', accountId, itemId: planner.id }, undefined, `${accountId}:${groupKey}`, pending);
        } else if (planner) {
          this.deliver(accountId, planner.id, first.kind, first.scheduledFor, {
            title: deadlineTitle(first.kind as DeadlineReminderKind),
            body: withNotificationText(`${planner.title}${planner.courseCode ? ` · ${planner.courseCode}` : ''}`, planner.notificationText),
          }, { screen: 'planner', action: 'planner_details', accountId, itemId: planner.id }, undefined, `${accountId}:${groupKey}`, pending);
        } else if (exam) {
          this.deliver(accountId, exam.id, first.kind, first.scheduledFor, {
            title: 'Upcoming official exam', body: officialExamBody(exam),
          }, { screen: 'planner', action: 'exam_details', accountId, examId: exam.id }, undefined, `${accountId}:${groupKey}`, pending);
        }
      }

      const dashboard = this.database.getDashboard(accountId);
      for (const course of dashboard?.courses ?? []) {
        const band = thresholdBand(course.rate);
        const previous = this.database.getNotificationState(accountId, course.courseCode, 'attendance_threshold');
        const custom = preferences.customRate;
        const customMatch = custom?.mode === 'below' ? course.rate < custom.threshold
          : custom?.mode === 'between' ? course.rate >= custom.minimum && course.rate <= custom.maximum : false;
        const previousCustom = this.database.getNotificationState(accountId, course.courseCode, 'attendance_custom');
        const customState = customMatch ? 'matched' : 'clear';
        const enteredWarning = band === 'warning' && previous !== band && preferences.warningEnabled;
        const enteredCritical = band === 'critical' && previous !== band && preferences.criticalEnabled;
        const enteredCustom = Boolean(custom && customMatch && previousCustom !== null && previousCustom !== 'matched');
        const becameHealthy = band === 'safe' && previous !== null && previous !== 'safe' && preferences.healthyEnabled;
        const updateState = () => {
          this.database.updateNotificationState(accountId, course.courseCode, 'attendance_threshold', band, this.now().toISOString());
          this.database.updateNotificationState(accountId, course.courseCode, 'attendance_custom', customState, this.now().toISOString());
        };
        if (!enteredWarning && !enteredCritical && !enteredCustom && !becameHealthy) {
          if (previous !== band || previousCustom !== customState) updateState();
          continue;
        }
        const kind = becameHealthy ? 'attendance_healthy' : enteredCritical ? 'attendance_threshold_critical' : enteredWarning ? 'attendance_threshold_warning' : 'attendance_threshold_custom';
        const scheduledFor = now.toISOString();
        this.deliver(
          accountId,
          course.courseCode,
          kind,
          scheduledFor,
          {
            title: becameHealthy ? 'Attendance is back above 85%' : enteredCritical ? 'Attendance is below 80%' : enteredWarning ? 'Attendance is near the 80% line' : 'Attendance reached your alert range',
            body: `${course.courseCode} is currently ${course.rate}%.`,
          },
          { screen: 'courses', action: 'course_details', accountId, courseCode: course.courseCode },
          updateState,
          `${accountId}:${course.courseCode}:attendance_transition:${band}:${customState}`,
        );
      }
    } finally {
      this.scanning = false;
    }
  }

  private deliver(
    accountId: string,
    targetId: string,
    kind: string,
    scheduledFor: string,
    content: NotificationContent,
    navigation: NotificationNavigation,
    onShown?: () => void,
    dedupeKey = `${accountId}:${targetId}:${kind}:${scheduledFor}`,
    deliveryRecords: DeliveryRecord[] = [{ targetId, kind, scheduledFor }],
  ): void {
    if (this.attemptedNotifications.has(dedupeKey)) return;
    this.attemptedNotifications.add(dedupeKey);
    try {
      this.notify(content, {
        onClick: () => this.options.navigate?.(navigation),
        onShow: () => {
          const notifiedAt = this.now().toISOString();
          for (const record of deliveryRecords) this.database.recordNotification(accountId, record.targetId, record.kind, record.scheduledFor, notifiedAt);
          onShown?.();
          this.attemptedNotifications.delete(dedupeKey);
        },
        onFailed: (error) => {
          console.error(`[Tendo notifications] ${kind} failed: ${error}`);
        },
      });
    } catch (error) {
      console.error(`[Tendo notifications] ${kind} could not be created:`, error);
    }
  }
}
