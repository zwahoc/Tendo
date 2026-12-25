// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dueAttendanceReminders, dueDeadlineReminders, ReminderService } from '../src/main/services/reminder-service';
import { DatabaseService, type PrivateAccount } from '../src/main/persistence/database';
import type { ClassSession, ExamRecord, PlannerItem } from '../src/shared/contracts';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../src/shared/reminder-preferences';

const session: ClassSession = {
  id: 'session', accountId: '00000000-0000-4000-8000-000000000001', courseCode: 'A', courseName: 'A',
  classType: 'lecture', startsAt: '2026-08-08T10:00:00+08:00', endsAt: '2026-08-08T12:00:00+08:00',
  venue: '', lecturer: '', status: 'scheduled', statusSource: 'upstream', durationMinutes: 120,
  replacement: false, takenAt: null,
};

describe('open-app reminders', () => {
  it('alerts five minutes before and again just after the class ends', () => {
    expect(dueAttendanceReminders(session, new Date('2026-08-08T11:56:00+08:00')).map((value) => value.kind)).toEqual(['attendance_five_minutes']);
    expect(dueAttendanceReminders(session, new Date('2026-08-08T12:02:00+08:00')).map((value) => value.kind)).toEqual(['attendance_class_ended']);
  });

  it('does not alert for attended or on-leave sessions', () => {
    expect(dueAttendanceReminders({ ...session, status: 'attended' }, new Date('2026-08-08T11:58:00+08:00'))).toEqual([]);
    expect(dueAttendanceReminders({ ...session, status: 'on_leave' }, new Date('2026-08-08T11:58:00+08:00'))).toEqual([]);
  });

  it('detects the one-week planner reminder window', () => {
    const item = { id: 'plan', accountId: session.accountId, type: 'assignment', title: 'Due', courseCode: null,
      dueDate: '2026-08-15', dueTime: '12:00', priority: 'high', status: 'planned', notes: '', link: null,
      submissionUrl: null, attachmentPaths: [], createdAt: '', updatedAt: '' } as PlannerItem;
    expect(dueDeadlineReminders(item, new Date('2026-08-08T12:30:00+08:00')).map((value) => value.kind)).toEqual(['deadline_week']);
    expect(dueDeadlineReminders({ ...item, status: 'submitted' }, new Date('2026-08-08T12:30:00+08:00'))).toEqual([]);
  });

  it('uses all four Planner reminder times and treats date-only items as 11:59 pm', () => {
    const item = { id: 'plan', accountId: session.accountId, type: 'assignment', title: 'Due', courseCode: null,
      dueDate: '2026-08-15', dueTime: null, priority: 'none', status: 'planned', notes: '', link: null,
      submissionUrl: null, attachmentPaths: [], createdAt: '', updatedAt: '' } as PlannerItem;
    expect(dueDeadlineReminders(item, new Date('2026-08-08T23:59:30+08:00')).map((value) => value.kind)).toEqual(['deadline_week']);
    expect(dueDeadlineReminders(item, new Date('2026-08-12T23:59:30+08:00')).map((value) => value.kind)).toEqual(['deadline_three_days']);
    expect(dueDeadlineReminders(item, new Date('2026-08-14T23:59:30+08:00')).map((value) => value.kind)).toEqual(['deadline_day']);
    expect(dueDeadlineReminders(item, new Date('2026-08-15T22:59:30+08:00')).map((value) => value.kind)).toEqual(['deadline_hour']);
    expect(dueDeadlineReminders({ ...item, status: 'graded' }, new Date('2026-08-15T22:59:30+08:00'))).toEqual([]);
  });

  it('uses item-specific clock times and stops reminders when disabled', () => {
    const item = { id: 'custom', accountId: session.accountId, type: 'assignment', title: 'Report', courseCode: null,
      dueDate: '2026-08-15', dueTime: null, priority: 'none', status: 'planned', notes: '', link: null,
      submissionUrl: null, attachmentPaths: [], remindersEnabled: true,
      reminders: [{ id: 'morning', amount: 1, unit: 'days', atTime: '09:00' }], createdAt: '', updatedAt: '' } as PlannerItem;
    expect(dueDeadlineReminders(item, new Date('2026-08-14T09:00:15+08:00')).map((value) => value.kind)).toEqual(['deadline_custom_morning']);
    expect(dueDeadlineReminders({ ...item, remindersEnabled: false }, new Date('2026-08-14T09:00:15+08:00'))).toEqual([]);
    expect(dueAttendanceReminders(session, new Date('2026-08-08T11:50:10+08:00'), 'regular', [10, 0]).map((value) => value.kind)).toEqual(['attendance_before_10']);
  });

  it('combines colliding linked exam and Planner reminders and includes personal notification text', async () => {
    const database = new DatabaseService(':memory:');
    const accountId = session.accountId;
    database.upsertAccount({
      id: accountId, label: 'Selected', studentId: 'EXAM01', fullName: null, email: null, campusCode: null,
      deviceId: accountId, deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: 'token',
      sessionState: 'active', lastUsedAt: null,
    });
    database.setSelectedAccount(accountId);
    const observedAt = '2026-09-23T00:00:00.000Z';
    const exam: ExamRecord = {
      id: 'exam-linked', accountId, sessionDescription: 'September Examination', candidateIndex: 'W123',
      courseCode: 'BMSE3153', courseName: 'Software Project Management', examDate: '2026-09-24', startTime: '14:00',
      durationMinutes: 120, summary: '', examCode: 'M', paperCode: '', venue: 'H3', seatingRange: '1-65', observedAt,
    };
    database.saveExamTimetable(accountId, { accountId, availability: 'available', sessionDescription: exam.sessionDescription, candidateIndex: exam.candidateIndex, records: [exam], lastAttemptedAt: observedAt, lastSuccessfulAt: observedAt, message: null });
    database.savePlannerItem({
      id: 'plan-linked', accountId, type: 'final_exam', title: 'SPM final exam', courseCode: exam.courseCode,
      dueDate: exam.examDate, dueTime: exam.startTime, priority: 'high', status: 'planned', notes: '', link: null,
      submissionUrl: null, attachmentPaths: [], remindersEnabled: true,
      reminders: [{ id: 'planner-two-hours', amount: 2, unit: 'hours', atTime: null }, { id: 'planner-one-hour', amount: 1, unit: 'hours', atTime: null }], notificationText: 'Bring calculator.',
      officialExamLink: { examId: exam.id, linkedAt: observedAt, lastKnownDetails: (({ id: _id, accountId: _accountId, ...details }) => details)(exam) },
      createdAt: observedAt, updatedAt: observedAt,
    });
    database.saveNotificationPreferences(accountId, { ...DEFAULT_NOTIFICATION_PREFERENCES, examReminders: [{ id: 'exam-two-hours', amount: 2, unit: 'hours', atTime: null }] });
    const delivered: Array<{ title: string; body: string }> = [];
    let now = new Date('2026-09-24T12:00:30+08:00');
    const service = new ReminderService(database, {
      now: () => now, supported: () => true,
      notify: (content, handlers) => { delivered.push(content); handlers.onShow(); },
    });

    await service.scanNow();
    await service.scanNow();

    expect(delivered).toEqual([{ title: 'Final exam reminder', body: expect.stringContaining('Bring calculator.') }]);
    const scheduledFor = '2026-09-24T04:00:00.000Z';
    expect(database.hasNotification(accountId, 'plan-linked', 'deadline_custom_planner-two-hours', scheduledFor)).toBe(true);
    expect(database.hasNotification(accountId, exam.id, 'exam_reminder_exam-two-hours', scheduledFor)).toBe(true);

    now = new Date('2026-09-24T13:00:30+08:00');
    await service.scanNow();
    expect(delivered).toHaveLength(2);
    expect(delivered[1]).toMatchObject({ title: 'Upcoming deadline', body: expect.stringContaining('Bring calculator.') });
    database.close();
  });

  it('groups overlapping rate conditions and reports recovery once', async () => {
    const database = new DatabaseService(':memory:');
    const accountId = session.accountId;
    const account: PrivateAccount = { id: accountId, label: 'Selected', studentId: 'RATE01', fullName: null, email: null,
      campusCode: null, deviceId: accountId, deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: 'token',
      sessionState: 'active', lastUsedAt: null };
    database.upsertAccount(account);
    database.setSelectedAccount(accountId);
    database.saveNotificationPreferences(accountId, { ...DEFAULT_NOTIFICATION_PREFERENCES, customRate: { mode: 'between', minimum: 80, maximum: 85 }, healthyEnabled: true });
    let now = new Date('2026-08-08T08:00:00+08:00');
    const shown: string[] = [];
    const service = new ReminderService(database, { now: () => now, supported: () => true, notify: (content, handlers) => { shown.push(content.title); handlers.onShow(); } });
    const saveRate = (rate: number) => database.saveDashboard({
      account, connection: 'online', wifi: 'unknown', today: [], courses: [{ courseCode: 'BMSE1001', courseName: 'Course', rate, passesUpstream: true }],
      recentReceipts: [], updatedAt: now.toISOString(), stale: false,
    });
    saveRate(90);
    await service.scanNow();
    now = new Date('2026-08-08T08:05:00+08:00');
    saveRate(82);
    await service.scanNow();
    await service.scanNow();
    now = new Date('2026-08-08T08:10:00+08:00');
    saveRate(88);
    await service.scanNow();
    expect(shown).toEqual(['Attendance is near the 80% line', 'Attendance is back above 85%']);
    database.close();
  });

  it('recovers only an in-progress attendance alert after wake', () => {
    expect(dueAttendanceReminders(session, new Date('2026-08-08T11:58:00+08:00'), 'recovery').map((value) => value.kind)).toEqual(['attendance_five_minutes']);
    expect(dueAttendanceReminders(session, new Date('2026-08-08T12:00:30+08:00'), 'recovery')).toEqual([]);
    expect(dueAttendanceReminders(session, new Date('2026-08-08T11:59:00+08:00'), 'recovery', [10, 5, 0]).map((value) => value.kind)).toEqual(['attendance_five_minutes']);
    expect(dueAttendanceReminders(session, new Date('2026-08-08T11:59:00+08:00'), 'regular', [10, 5, 0])).toEqual([]);
  });

  it('delivers only for the selected account and deduplicates the scheduled occurrence', async () => {
    const database = new DatabaseService(':memory:');
    const selectedId = '00000000-0000-4000-8000-000000000001';
    const otherId = '00000000-0000-4000-8000-000000000002';
    const account = (id: string, label: string): PrivateAccount => ({
      id, label, studentId: id.slice(-4), fullName: null, email: null, campusCode: null,
      deviceId: id, deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: 'token',
      sessionState: 'active', lastUsedAt: null,
    });
    database.upsertAccount(account(selectedId, 'Selected'));
    database.upsertAccount(account(otherId, 'Other'));
    database.setSelectedAccount(selectedId);
    database.saveSession({ ...session, id: 'selected-session', accountId: selectedId });
    database.saveSession({ ...session, id: 'other-session', accountId: otherId });
    const delivered: string[] = [];
    const service = new ReminderService(database, {
      now: () => new Date('2026-08-08T11:56:00+08:00'),
      supported: () => true,
      notify: (content, handlers) => {
        delivered.push(content.body);
        handlers.onShow();
      },
    });

    await service.scanNow();
    await service.scanNow();

    expect(delivered).toEqual(['A · A']);
    expect(database.hasNotification(selectedId, 'selected-session', 'attendance_five_minutes', '2026-08-08T03:55:00.000Z')).toBe(true);
    expect(database.hasNotification(otherId, 'other-session', 'attendance_five_minutes', '2026-08-08T03:55:00.000Z')).toBe(false);
    database.close();
  });

  it('does not record a notification that the operating system rejects', async () => {
    const database = new DatabaseService(':memory:');
    const selectedId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({
      id: selectedId, label: 'Selected', studentId: '0001', fullName: null, email: null, campusCode: null,
      deviceId: selectedId, deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: 'token',
      sessionState: 'active', lastUsedAt: null,
    });
    database.setSelectedAccount(selectedId);
    database.saveSession({ ...session, id: 'failed-session', accountId: selectedId });
    let attempts = 0;
    const service = new ReminderService(database, {
      now: () => new Date('2026-08-08T11:56:00+08:00'),
      supported: () => true,
      notify: (_content, handlers) => {
        attempts += 1;
        handlers.onFailed('Notifications are unavailable');
      },
    });

    await service.scanNow();
    await service.scanNow();

    expect(attempts).toBe(1);
    expect(database.hasNotification(selectedId, 'failed-session', 'attendance_five_minutes', '2026-08-08T03:55:00.000Z')).toBe(false);
    database.close();
  });

  it('refreshes attendance state before delivering a due reminder', async () => {
    const database = new DatabaseService(':memory:');
    const selectedId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({
      id: selectedId, label: 'Selected', studentId: '0001', fullName: null, email: null, campusCode: null,
      deviceId: selectedId, deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: 'token',
      sessionState: 'active', lastUsedAt: null,
    });
    database.setSelectedAccount(selectedId);
    database.saveSession({ ...session, id: 'external-session', accountId: selectedId });
    let refreshes = 0;
    const service = new ReminderService(database, {
      now: () => new Date('2026-08-08T11:56:00+08:00'),
      supported: () => true,
      refreshSelectedAccount: async () => {
        refreshes += 1;
        database.saveSession({
          ...session,
          id: 'external-session',
          accountId: selectedId,
          status: 'attended',
          takenAt: '2026-08-08T11:57:00+08:00',
        });
      },
      notify: () => {
        throw new Error('An externally recorded class should not notify.');
      },
    });

    await service.scanNow();

    expect(refreshes).toBe(1);
    expect(database.hasNotification(selectedId, 'external-session', 'attendance_five_minutes', '2026-08-08T03:55:00.000Z')).toBe(false);
    database.close();
  });
});
