// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TarumtClient } from '../src/main/integrations/tarumt/client';
import { TarumtError } from '../src/main/integrations/tarumt/errors';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { DatabaseService, type PrivateAccount } from '../src/main/persistence/database';
import { TendoService } from '../src/main/services/tendo-service';
import type { ExamRecord, PlannerItem } from '../src/shared/contracts';

function clientDouble() {
  return {
    login: vi.fn().mockResolvedValue({
      msg: 'success',
      userid: '24TEST',
      fullname: 'Test Student',
      token: 'fresh-opaque-token',
    }),
    getTodayAttendance: vi.fn().mockResolvedValue({ msg: 'success', list: [] }),
    getTodayAttendanceTotal: vi.fn().mockResolvedValue({ msg: 'success', total: 0 }),
    takeAttendance: vi.fn().mockResolvedValue({ msg: 'success', class: { classDetails: 'L1 · Lecture', courseCode: 'BACS2063', courseDesc: 'Software Engineering', lectureBy: 'Ms Lim' } }),
    getAttendanceSummary: vi.fn().mockResolvedValue({ msg: 'success', list: [] }),
    getAttendanceDetails: vi.fn().mockResolvedValue({ msg: 'success', clist: [], list: [] }),
    getTimetable: vi.fn().mockResolvedValue({ weeks: [], rec: [] }),
    getExamTimetable: vi.fn().mockResolvedValue({ msg: 'pending', msgdesc: 'Not released yet.' }),
    getCurrentResults: vi.fn().mockResolvedValue({ msg: 'success', rec: { exams: [] } }),
    getOverallResults: vi.fn().mockResolvedValue({ msg: 'success', rec: { examresult: [] } }),
    isOnCampusWifi: vi.fn().mockResolvedValue(true),
  };
}

describe('Tendo session behavior', () => {
  let database: DatabaseService | null = null;
  const cipher = new TestCredentialCipher();

  afterEach(() => {
    database?.close();
    database = null;
  });

  function setup(token: string) {
    database = new DatabaseService(':memory:');
    const account: PrivateAccount = {
      id: '00000000-0000-4000-8000-000000000001',
      label: 'Main',
      studentId: '24TEST',
      fullName: 'Test Student',
      email: null,
      campusCode: null,
      deviceId: 'DEVICE-ONE',
      deviceModel: 'MacBook Air',
      encryptedPassword: cipher.encrypt('password'),
      encryptedToken: cipher.encrypt(token),
      sessionState: 'active',
      lastUsedAt: null,
    };
    database.upsertAccount(account);
    const client = clientDouble();
    const service = new TendoService(
      database,
      cipher,
      client as unknown as TarumtClient,
    );
    return { account, client, service };
  }

  it('saves a Revision Session as a separate Planner item linked to a Final Exam', async () => {
    const { account, service } = setup('opaque-upstream-token');
    const now = new Date().toISOString();
    const exam: PlannerItem = { id: 'exam-plan', accountId: account.id, type: 'final_exam',
      title: 'Security Finals', courseCode: 'BMSE3003', dueDate: '2099-09-29', dueTime: '09:00',
      priority: 'high', status: 'planned', notes: '', link: null, submissionUrl: null,
      attachmentPaths: [], createdAt: now, updatedAt: now };
    expect((await service.savePlannerItem(exam)).ok).toBe(true);
    const session: PlannerItem = { ...exam, id: 'revision-one', type: 'study_session',
      title: 'Security practice questions', dueDate: '2099-09-27', dueTime: '10:00',
      revisionForPlannerItemId: exam.id, studyDurationMinutes: 90 };
    const saved = await service.savePlannerItem(session);
    expect(saved).toMatchObject({ ok: true, data: expect.arrayContaining([
      expect.objectContaining({ id: 'revision-one', revisionForPlannerItemId: exam.id, studyDurationMinutes: 90 }),
    ]) });
    expect(database?.getPlannerItem(account.id, exam.id)?.dueDate).toBe('2099-09-29');
    expect((await service.savePlannerItem({ ...session, dueDate: '2099-09-30' })).ok).toBe(false);
    expect((await service.savePlannerItem({ ...session, revisionForPlannerItemId: 'other-exam' })).ok).toBe(false);
  });

  it('saves a grouped ordinary study session without inventing a Final Exam link', async () => {
    const { account, service } = setup('opaque-upstream-token');
    const item: PlannerItem = { id: 'study-one', accountId: account.id, type: 'study_session', title: 'LeetCode',
      courseCode: null, dueDate: '2099-09-29', dueTime: '14:00', priority: 'medium', status: 'planned', notes: '',
      link: null, submissionUrl: null, attachmentPaths: [], studyDurationMinutes: 60, revisionForPlannerItemId: null,
      createdAt: '2026-10-02T00:00:00Z', updatedAt: '2026-10-02T00:00:00Z', scheduleLink: {
        planId: 'plan-one', sessionId: 'study-one', mode: 'flexible', calendarId: 'primary', eventId: 'event-one',
        startsAt: '2099-09-29T14:00:00+08:00', endsAt: '2099-09-29T15:00:00+08:00',
      } };
    expect(await service.savePlannerItem(item)).toMatchObject({ ok: true });
    expect(database!.getPlannerItem(account.id, item.id)?.scheduleLink).toEqual(item.scheduleLink);
    expect(await service.savePlannerItem({ ...item, id: 'unlinked', scheduleLink: null })).toMatchObject({ ok: false });
  });

  it('reuses opaque upstream tokens instead of assuming they are expired JWTs', async () => {
    const { account, client, service } = setup('opaque-upstream-token');

    const result = await service.refreshDashboard(account.id);

    expect(result.ok).toBe(true);
    expect(client.login).not.toHaveBeenCalled();
    expect(client.getTodayAttendance).toHaveBeenCalledWith('opaque-upstream-token');
  });

  it('requires local opt-in and never trusts cached network status on startup', async () => {
    const { account, client, service } = setup('test-token');
    const id = account.id;
    database!.setSelectedAccount(id);
    expect(service.getCampusDetection(id)).toEqual({ ok: true, data: false });
    expect(service.setCampusDetection(id, 'true' as unknown as boolean).ok).toBe(false);
    expect(await service.refreshDashboard(id)).toMatchObject({ ok: true, data: { wifi: 'unknown' } });
    expect(client.isOnCampusWifi).not.toHaveBeenCalled();
    expect(service.setCampusDetection(id, true).ok).toBe(true);
    expect(service.getCampusDetection(id)).toEqual({ ok: true, data: true });
    expect(database!.campusDetectionEnabled('other-profile')).toBe(false);
    expect(await service.refreshDashboard(id)).toMatchObject({ ok: true, data: { wifi: 'connected' } });
    expect(client.isOnCampusWifi).toHaveBeenCalledWith('test-token', expect.any(Function));
    expect(service.setCampusDetection(id, false).ok).toBe(true);
    expect(await service.bootstrap()).toMatchObject({ data: { dashboard: { wifi: 'unknown' } } });
    expect(await service.refreshDashboard(id)).toMatchObject({ data: { wifi: 'unknown' } });
    expect(client.isOnCampusWifi).toHaveBeenCalledOnce();
  });

  it('keeps status errors independent of dashboard refresh and attendance', async () => {
    const { account, client, service } = setup('test-token');
    service.setCampusDetection(account.id, true);
    client.isOnCampusWifi.mockRejectedValue(new Error('unavailable'));
    expect(await service.refreshDashboard(account.id)).toMatchObject({ ok: true, data: { wifi: 'unknown', connection: 'online' } });
    expect((await service.submitAttendance(account.id, '123456')).ok).toBe(true);
    expect(client.takeAttendance).toHaveBeenCalledOnce();
    expect(client.isOnCampusWifi).toHaveBeenCalledOnce();
    database!.removeAccount(account.id, 'archive');
    expect(database!.campusDetectionEnabled(account.id)).toBe(false);
  });

  it('shows TARUMT daily punches that have no local Tendo receipt', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    client.getTodayAttendanceTotal.mockResolvedValue({ msg: 'success', total: 3 });

    const result = await service.refreshDashboard(account.id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(database?.listReceipts(account.id)).toHaveLength(0);
    expect(result.data.todayPunchCount).toBe(3);
    expect(database?.getDashboard(account.id)?.todayPunchCount).toBe(3);
  });

  it('keeps the dashboard usable when the daily punch count is unavailable', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    client.getTodayAttendanceTotal.mockRejectedValue(new Error('Unavailable'));

    const result = await service.refreshDashboard(account.id);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.todayPunchCount).toBeNull();
  });

  it('refreshes attendance, timetable, official exams, and official results as one Profile action', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    client.getAttendanceSummary.mockResolvedValue({ msg: 'success', list: [{ funits: 'BACS2063', fdesc: 'Software Engineering', frate: 90, fpass: 'Y' }] });

    const result = await service.refreshProfile(account.id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.issues).toEqual([]);
    expect(client.getTodayAttendance).toHaveBeenCalled();
    expect(client.getAttendanceSummary).toHaveBeenCalled();
    expect(client.isOnCampusWifi).not.toHaveBeenCalled();
    expect(client.getTodayAttendanceTotal).toHaveBeenCalled();
    expect(client.getTimetable).toHaveBeenCalled();
    expect(client.getAttendanceDetails).toHaveBeenCalled();
    expect(client.getExamTimetable).toHaveBeenCalled();
    expect(client.getCurrentResults).toHaveBeenCalled();
    expect(client.getOverallResults).toHaveBeenCalled();
  });

  it('keeps a cached exam timetable when TARUMT returns pending later', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    client.getExamTimetable.mockResolvedValueOnce({ msg: 'success', sessionDesc: 'Demo Examination', findexno: '-', rec: [{ funits: 'TEST1001', fdesc: 'Test Course', fexyear: '2026', fexmonth: '9', fexday: '24', ftime: '09:00 AM', fhour: '2', fminute: '0' }] })
      .mockResolvedValueOnce({ msg: 'pending', msgdesc: 'Not open' });
    const first = await service.getExamTimetable(account.id, true);
    const second = await service.getExamTimetable(account.id, true);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.data.records.map((record) => record.courseCode)).toEqual(['TEST1001']);
  });

  it('links an official exam to existing Planner work and protects its official details', async () => {
    const { account, service } = setup('opaque-upstream-token');
    const observedAt = '2026-09-23T08:00:00.000Z';
    const exam: ExamRecord = {
      id: 'official-exam-1', accountId: account.id, sessionDescription: 'September 2026 Examination',
      candidateIndex: 'W31169MRSW', courseCode: 'BMSE3153', courseName: 'Software Project Management',
      examDate: '2026-09-24', startTime: '14:00', durationMinutes: 120, summary: 'Official exam',
      examCode: 'M', paperCode: 'P1', venue: 'H3', seatingRange: '1-65', observedAt,
    };
    database?.saveExamTimetable(account.id, { accountId: account.id, availability: 'available', sessionDescription: exam.sessionDescription, candidateIndex: exam.candidateIndex, records: [exam], lastAttemptedAt: observedAt, lastSuccessfulAt: observedAt, message: null });
    const manual: PlannerItem = {
      id: 'manual-final', accountId: account.id, type: 'final_exam', title: 'My SPM revision', courseCode: 'BMSE3153',
      dueDate: '2026-09-20', dueTime: '09:00', priority: 'high', status: 'started', notes: 'Review chapter 4',
      link: null, submissionUrl: null, attachmentPaths: [], remindersEnabled: true, reminders: [],
      notificationText: 'Bring calculator.', createdAt: observedAt, updatedAt: observedAt,
    };
    expect((await service.savePlannerItem(manual)).ok).toBe(true);

    const tracked = await service.trackExamInPlanner(account.id, exam.id, manual.id);
    expect(tracked.ok).toBe(true);
    if (!tracked.ok) return;
    const linked = tracked.data.find((item) => item.id === manual.id)!;
    expect(linked).toMatchObject({ title: 'My SPM revision', notes: 'Review chapter 4', dueDate: '2026-09-24', dueTime: '14:00', notificationText: 'Bring calculator.' });
    expect(linked.officialExamLink?.lastKnownDetails).toMatchObject({ venue: 'H3', seatingRange: '1-65', candidateIndex: 'W31169MRSW' });

    const attemptedRemoval = { ...linked, dueDate: '2026-10-01', dueTime: '10:00', officialExamLink: undefined, updatedAt: '2026-09-23T09:00:00.000Z' };
    const saved = await service.savePlannerItem(attemptedRemoval);
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.data.find((item) => item.id === manual.id)).toMatchObject({ dueDate: '2026-09-24', dueTime: '14:00', officialExamLink: { examId: exam.id } });
  });

  it('consolidates an accidentally generated linked item into the original manual item', async () => {
    const { account, service } = setup('opaque-upstream-token');
    const observedAt = '2026-09-23T08:00:00.000Z';
    const exam: ExamRecord = {
      id: 'official-exam-merge', accountId: account.id, sessionDescription: 'September 2026 Examination',
      candidateIndex: 'W31169MRSW', courseCode: 'BMSE3153', courseName: 'Software Project Management',
      examDate: '2026-09-24', startTime: '14:00', durationMinutes: 120, summary: '', examCode: 'M',
      paperCode: 'P1', venue: 'H3', seatingRange: '1-65', observedAt,
    };
    database?.saveExamTimetable(account.id, { accountId: account.id, availability: 'available', sessionDescription: exam.sessionDescription, candidateIndex: exam.candidateIndex, records: [exam], lastAttemptedAt: observedAt, lastSuccessfulAt: observedAt, message: null });
    const manual: PlannerItem = {
      id: 'spm-finals', accountId: account.id, type: 'final_exam', title: 'SPM Finals', courseCode: exam.courseCode,
      dueDate: exam.examDate, dueTime: exam.startTime, priority: 'high', status: 'started', notes: 'Chapter 2, 3, 4, 5, 6, 8.',
      link: null, submissionUrl: null, attachmentPaths: [], pinnedAt: observedAt, remindersEnabled: true, reminders: [],
      createdAt: observedAt, updatedAt: observedAt,
    };
    expect((await service.savePlannerItem(manual)).ok).toBe(true);
    const generated = await service.trackExamInPlanner(account.id, exam.id, null);
    expect(generated.ok && generated.data).toHaveLength(2);

    const merged = await service.trackExamInPlanner(account.id, exam.id, manual.id);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.data).toHaveLength(1);
    expect(merged.data[0]).toMatchObject({
      id: manual.id, title: 'SPM Finals', status: 'started', priority: 'high', pinnedAt: observedAt,
      notes: 'Chapter 2, 3, 4, 5, 6, 8.', officialExamLink: { examId: exam.id },
    });
  });

  it('uses one exact manual match when tracking without a separate-item choice', async () => {
    const { account, service } = setup('opaque-upstream-token');
    const observedAt = '2026-09-23T08:00:00.000Z';
    const exam: ExamRecord = {
      id: 'official-exam-auto', accountId: account.id, sessionDescription: 'September 2026 Examination', candidateIndex: null,
      courseCode: 'BMSE3153', courseName: 'Software Project Management', examDate: '2026-09-24', startTime: '14:00',
      durationMinutes: 120, summary: '', examCode: 'M', paperCode: '', venue: null, seatingRange: null, observedAt,
    };
    database?.saveExamTimetable(account.id, { accountId: account.id, availability: 'available', sessionDescription: exam.sessionDescription, candidateIndex: null, records: [exam], lastAttemptedAt: observedAt, lastSuccessfulAt: observedAt, message: null });
    const manual: PlannerItem = {
      id: 'only-match', accountId: account.id, type: 'final_exam', title: 'SPM Finals', courseCode: exam.courseCode,
      dueDate: exam.examDate, dueTime: exam.startTime, priority: 'none', status: 'planned', notes: '', link: null,
      submissionUrl: null, attachmentPaths: [], createdAt: observedAt, updatedAt: observedAt,
    };
    expect((await service.savePlannerItem(manual)).ok).toBe(true);

    const tracked = await service.trackExamInPlanner(account.id, exam.id);
    expect(tracked.ok && tracked.data).toHaveLength(1);
    if (tracked.ok) expect(tracked.data[0]).toMatchObject({ id: manual.id, officialExamLink: { examId: exam.id } });
  });

  it('moves a linked Planner schedule and keeps the latest official snapshot when the exam disappears', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    const response = (day: string, venue: string) => ({
      msg: 'success', sessionDesc: 'September 2026 Examination', findexno: 'W31169MRSW',
      rec: [{ funits: 'BMSE3153', fdesc: 'Software Project Management', fexyear: '2026', fexmonth: '9', fexday: day,
        ftime: '02:00 PM', fhour: '2', fminute: '0', fexmtype: 'M', fpaptype: 'P1', fsitting: '1', fvenue: venue, ffrsit: '1', ftosit: '65' }],
    });
    client.getExamTimetable.mockResolvedValueOnce(response('24', 'H3')).mockResolvedValueOnce(response('25', 'Q2')).mockResolvedValueOnce({ msg: 'success', sessionDesc: 'September 2026 Examination', findexno: 'W31169MRSW', rec: [] });

    const first = await service.getExamTimetable(account.id, true);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const tracked = await service.trackExamInPlanner(account.id, first.data.records[0].id);
    expect(tracked.ok).toBe(true);

    expect((await service.getExamTimetable(account.id, true)).ok).toBe(true);
    expect(database?.listPlannerItems(account.id)[0]).toMatchObject({ dueDate: '2026-09-25', dueTime: '14:00', officialExamLink: { lastKnownDetails: { venue: 'Q2', seatingRange: '1–65' } } });

    expect((await service.getExamTimetable(account.id, true)).ok).toBe(true);
    expect(database?.getExamTimetable(account.id).records).toEqual([]);
    expect(database?.listPlannerItems(account.id)[0]).toMatchObject({ dueDate: '2026-09-25', officialExamLink: { lastKnownDetails: { venue: 'Q2' } } });
  });

  it('holds a reused course rate until this semester has dated attendance evidence', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    database?.observeTimetableSession(account.id, '202605');
    database?.saveLocalCourse({ accountId: account.id, courseCode: 'BMSE3153', courseName: 'Old course', classTypes: [], pinned: true });
    database?.closeSemester(account.id, 'New semester');
    database?.observeTimetableSession(account.id, '202609');
    database?.saveSession({ id: 'new-session', accountId: account.id, courseCode: 'BMSE3153', courseName: 'Reused course', classType: 'lecture', startsAt: '2026-09-25T10:00:00+08:00', endsAt: '2026-09-25T12:00:00+08:00', venue: 'Room', lecturer: 'Lecturer', status: 'scheduled', statusSource: 'upstream', durationMinutes: 120, replacement: false, takenAt: null });
    client.getAttendanceSummary.mockResolvedValue({ msg: 'success', list: [{ funits: 'BMSE3153', fdesc: 'Reused course', frate: 84, fpass: 'Y' }] });

    const before = await service.refreshDashboard(account.id);
    expect(before.ok && before.data.courses).toEqual([]);

    const nextDay = new Date(Date.now() + 86_400_000);
    const observedDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: '2-digit', month: '2-digit', year: 'numeric' }).format(nextDay);
    database?.saveAttendanceDetails(account.id, [{ courseCode: 'BMSE3153', totals: [], records: [{ courseCode: 'BMSE3153', date: observedDate, time: '10:00 AM - 12:00 PM', classType: 'lecture', status: 'attended', name: '', remark: '' }], updatedAt: nextDay.toISOString() }]);
    const after = await service.refreshDashboard(account.id);
    expect(after.ok && after.data.courses.map((course) => course.courseCode)).toEqual(['BMSE3153']);
  });

  it('silently reauthenticates a JWT whose expiry is in the past', async () => {
    const payload = Buffer.from(JSON.stringify({ exp: 1 })).toString('base64url');
    const { account, client, service } = setup(`header.${payload}.signature`);

    const result = await service.refreshDashboard(account.id);

    expect(result.ok).toBe(true);
    expect(client.login).toHaveBeenCalledOnce();
    expect(client.getTodayAttendance).toHaveBeenCalledWith('fresh-opaque-token');
  });

  it('replaces the oldest Deadline Desk pin when a fourth item is pinned', async () => {
    const { account, service } = setup('opaque-upstream-token');
    const now = '2026-08-11T12:00:00.000Z';
    const plannerItem = (index: number) => ({
      id: `planner-${index}`, accountId: account.id, type: 'assignment' as const, title: `Task ${index}`,
      courseCode: null, dueDate: `2026-08-${String(12 + index).padStart(2, '0')}`, dueTime: null,
      priority: 'none' as const, status: 'planned' as const, notes: '', link: null, submissionUrl: null,
      attachmentPaths: [], pinnedAt: new Date(Date.parse(now) + index * 1_000).toISOString(), createdAt: now, updatedAt: now,
    });

    for (let index = 0; index < 3; index += 1) expect((await service.savePlannerItem(plannerItem(index))).ok).toBe(true);
    const fourth = await service.savePlannerItem(plannerItem(3));
    expect(fourth.ok).toBe(true);
    if (fourth.ok) {
      expect(fourth.data.filter((item) => Boolean(item.pinnedAt))).toHaveLength(3);
      expect(fourth.data.find((item) => item.id === 'planner-0')?.pinnedAt).toBeNull();
      expect(fourth.data.find((item) => item.id === 'planner-3')?.pinnedAt).toBeTruthy();
    }
  });

  it('clears Deadline Desk pins when Planner work is submitted or graded', async () => {
    const { account, service } = setup('opaque-upstream-token');
    const now = '2026-08-11T12:00:00.000Z';
    const plannerItem = (id: string, status: 'submitted' | 'graded') => ({
      id, accountId: account.id, type: 'assignment' as const, title: `Task ${id}`,
      courseCode: null, dueDate: '2026-08-12', dueTime: null,
      priority: 'none' as const, status, notes: '', link: null, submissionUrl: null,
      attachmentPaths: [], pinnedAt: now, createdAt: now, updatedAt: now,
    });

    const submitted = await service.savePlannerItem(plannerItem('submitted-task', 'submitted'));
    const graded = await service.savePlannerItem(plannerItem('graded-task', 'graded'));

    expect(submitted.ok).toBe(true);
    expect(graded.ok).toBe(true);
    if (graded.ok) {
      expect(graded.data.find((item) => item.id === 'submitted-task')?.pinnedAt).toBeNull();
      expect(graded.data.find((item) => item.id === 'graded-task')?.pinnedAt).toBeNull();
    }
  });

  it('keeps Planner writes local-first and coalesces unsynced edits in the outbox', async () => {
    const { account, service } = setup('opaque-upstream-token');
    const now = '2026-08-23T00:00:00.000Z';
    database?.saveCloudLink({
      accountId: account.id,
      cloudUserId: '10000000-0000-4000-8000-000000000001',
      cloudProfileId: '20000000-0000-4000-8000-000000000001',
      cloudDeviceId: '30000000-0000-4000-8000-000000000001',
      linkedAt: now,
    });
    const item = {
      id: '50000000-0000-4000-8000-000000000001', accountId: account.id,
      type: 'assignment' as const, title: 'First title', courseCode: 'BACS2063',
      dueDate: '2026-08-30', dueTime: '23:59', priority: 'none' as const,
      status: 'planned' as const, notes: '', link: null, submissionUrl: null,
      attachmentPaths: [], pinnedAt: null, createdAt: now, updatedAt: now,
    };

    expect((await service.savePlannerItem(item)).ok).toBe(true);
    expect((await service.savePlannerItem({ ...item, title: 'Latest title', status: 'started', updatedAt: '2026-08-23T00:01:00.000Z' })).ok).toBe(true);

    const pending = database?.listPendingSyncMutations(account.id) ?? [];
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ operation: 'create', baseRevision: null });
    expect(pending[0].payload).toMatchObject({ title: 'Latest title', status: 'started' });

    expect((await service.removePlannerItem(account.id, item.id)).ok).toBe(true);
    expect(database?.listPlannerItems(account.id)).toHaveLength(0);
    expect(database?.listPendingSyncMutations(account.id)).toHaveLength(0);
  });

  it('reauthenticates once and retries reads after an explicit authentication rejection', async () => {
    const { account, client, service } = setup('expired-opaque-token');
    client.getTodayAttendance
      .mockRejectedValueOnce(new TarumtError('AUTHENTICATION', 'Session expired.'))
      .mockResolvedValueOnce({ msg: 'success', list: [] });

    const result = await service.refreshDashboard(account.id);

    expect(result.ok).toBe(true);
    expect(client.login).toHaveBeenCalledOnce();
    expect(client.getTodayAttendance).toHaveBeenNthCalledWith(1, 'expired-opaque-token');
    expect(client.getTodayAttendance).toHaveBeenNthCalledWith(2, 'fresh-opaque-token');
  });

  it('persists the matched class date, time, and type on a successful punch', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    database?.saveSession({
      id: 'session-bacs2063', accountId: account.id, courseCode: 'BACS2063', courseName: 'Software Engineering',
      classType: 'lecture', startsAt: '2026-08-10T10:00:00+08:00', endsAt: '2026-08-10T12:00:00+08:00',
      venue: 'DK ABA', lecturer: 'Ms Lim', status: 'scheduled', statusSource: 'upstream', durationMinutes: 120,
      replacement: false, takenAt: null,
    });
    client.getTodayAttendance.mockResolvedValue({ msg: 'success', list: [{
      funits: 'BACS2063', fdesc: 'Software Engineering', fclass_type: 'L',
      fstartdt: '2026-08-10T10:00:00+08:00', fenddt: '2026-08-10T12:00:00+08:00',
      fvenue_label: 'DK ABA', fstaffnm: 'Ms Lim', fupddt: '2026-08-10T10:05:00+08:00',
    }] });
    client.getAttendanceSummary.mockResolvedValue({ msg: 'success', list: [{ funits: 'BACS2063', fdesc: 'Software Engineering', frate: 90, fpass: 'Y' }] });

    const result = await service.submitAttendance(account.id, '123456');
    expect(client.isOnCampusWifi).not.toHaveBeenCalled();

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({
      classType: 'lecture',
      classStartsAt: '2026-08-10T10:00:00+08:00',
      classEndsAt: '2026-08-10T12:00:00+08:00',
    });
    expect(database?.listReceipts(account.id)[0]).toMatchObject({ classType: 'lecture' });
    expect(database?.listSessions(account.id)[0]).toMatchObject({ status: 'attended' });
  });

  it('persists a generated identity and remembers that the user still needs the one-time choice', async () => {
    database = new DatabaseService(':memory:');
    const client = clientDouble();
    const service = new TendoService(database, cipher, client as unknown as TarumtClient);

    const login = await service.login({ studentId: '24TEST', password: 'password' });
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    expect(login.data.account.deviceId).toBeTruthy();
    expect(login.data.account.deviceModel).toBeTruthy();
    expect(login.data.account.deviceIdentitySetupPending).toBe(true);
    expect(client.login.mock.calls[0]?.[0].deviceId).toBeTruthy();
    expect(client.login.mock.calls[0]?.[0].deviceModel).toBeTruthy();
    expect(login.data.account.deviceId).toBe(client.login.mock.calls[0]?.[0].deviceId);
    expect(login.data.account.deviceModel).toBe(client.login.mock.calls[0]?.[0].deviceModel);

    const completed = await service.completeDeviceIdentity({
      accountId: login.data.account.id,
      keepGenerated: false,
      deviceId: 'MY-DEVICE-ID',
      deviceModel: 'iPhone 15 Pro',
    });
    expect(completed.ok).toBe(true);
    if (!completed.ok) return;
    expect(completed.data.account.deviceId).toBe('MY-DEVICE-ID');
    expect(completed.data.account.deviceModel).toBe('iPhone 15 Pro');
    expect(completed.data.account.deviceIdentitySetupPending).toBe(false);
    expect(client.login).toHaveBeenLastCalledWith(expect.objectContaining({
      deviceId: 'MY-DEVICE-ID',
      deviceModel: 'iPhone 15 Pro',
    }));
  });

  it('keeps the generated identity without another login when the user accepts it', async () => {
    database = new DatabaseService(':memory:');
    const client = clientDouble();
    const service = new TendoService(database, cipher, client as unknown as TarumtClient);
    const login = await service.login({ studentId: '24TEST', password: 'password' });
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    const generated = { deviceId: login.data.account.deviceId, deviceModel: login.data.account.deviceModel };

    const completed = await service.completeDeviceIdentity({
      accountId: login.data.account.id,
      keepGenerated: true,
    });
    expect(completed.ok).toBe(true);
    if (!completed.ok) return;
    expect(client.login).toHaveBeenCalledTimes(1);
    expect(completed.data.account).toMatchObject({
      ...generated,
      deviceIdentitySetupPending: false,
    });
  });

  it('syncs and persists current and overall official results without translating grades', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    client.getCurrentResults.mockResolvedValue({ msg: 'success', rec: { exams: [{
      fsession: '202605', fsche: '18.0', ftche: '85.0', fexmtype: 'R', ftermstatus: '202901',
      fgpa: '3.6670', fcgpa: '3.5123', fdaterel: '08/08/2026', fdeanlist: 'N',
      courses: [{ funits: 'BACS2063', fdesc: 'Software Engineering', fgrade: 'A-', fpgrade: '', fpaptype: 'C', fsitting: '1', ffailind: 'N' }],
    }] } });
    client.getOverallResults.mockResolvedValue({ msg: 'success', rec: { examresult: [{ examsession: [{
      fsession: '202601', fsche: '9.0', ftche: '67.0', fexmtype: 'R', ftermstatus: '202901',
      fgpa: '3.5000', fcgpa: '3.4200', fdaterel: '20/05/2026', fdeanlist: 'N', courses: [],
    }] }] } });

    const synced = await service.getGradeWorkspace(account.id, true);
    expect(synced.ok).toBe(true);
    if (!synced.ok) return;
    expect(synced.data.officialResults?.current[0]).toMatchObject({ gpa: '3.6670', cgpa: '3.5123' });
    expect(synced.data.officialResults?.current[0]).toMatchObject({ semesterCredits: '18.0', totalEarnedCredits: '85.0', examTypeCode: 'R', upstreamTermCode: '202901' });
    expect(synced.data.officialResults?.current[0].courses[0].grade).toBe('A-');
    expect(synced.data.officialResults?.history[0].cgpa).toBe('3.4200');

    const labelled = await service.saveResultTermLabel({ accountId: account.id, session: '202605', label: 'Year 2 Semester 3' });
    expect(labelled.ok).toBe(true);
    if (labelled.ok) expect(labelled.data.officialResults?.current[0].customLabel).toBe('Year 2 Semester 3');

    client.getOverallResults.mockRejectedValue(new Error('overall offline'));
    const partial = await service.getGradeWorkspace(account.id, true);
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.data.officialResults?.source).toBe('live');
      expect(partial.data.officialResults?.history[0].cgpa).toBe('3.4200');
    }

    client.getCurrentResults.mockRejectedValue(new Error('offline'));
    client.getOverallResults.mockRejectedValue(new Error('offline'));
    const cached = await service.getGradeWorkspace(account.id, true);
    expect(cached.ok).toBe(true);
    if (cached.ok) expect(cached.data.officialResults).toMatchObject({ source: 'cached', message: 'Official results could not be refreshed.' });
  });

  it('keeps Profile-wide official history visible after starting a new semester without relabelling old grades as current', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    database!.observeTimetableSession(account.id, '202605');
    database!.closeSemester(account.id, 'Next semester');
    database!.observeTimetableSession(account.id, '202609');
    const latest = { fsession: '202605', fsche: '18.0', ftche: '85.0', fexmtype: 'R',
      fgpa: '3.5000', fcgpa: '3.4000', fdaterel: '30 OCTOBER 2026',
      courses: [{ funits: 'OLD1001', fdesc: 'Completed course', fgrade: 'A' }] };
    const older = { ...latest, fsession: '202601', fdaterel: '12 JUNE 2026' };
    client.getCurrentResults.mockResolvedValue({ msg: 'success', rec: { exams: [latest] } });
    client.getOverallResults.mockResolvedValue({ msg: 'success', rec: { examresult: [{ examsession: [{ ...latest, fdaterel: '' }, older] }] } });
    const result = await service.getGradeWorkspace(account.id, true);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.courses).toHaveLength(0);
    expect(result.data.officialResults?.current).toHaveLength(0);
    expect(result.data.officialResults?.history.map((term) => term.session)).toEqual(['202605', '202601']);
    expect(result.data.officialResults?.history[0]).toMatchObject({ releaseDate: '30 OCTOBER 2026', gpa: '3.5000', cgpa: '3.4000',
      courses: [{ courseCode: 'OLD1001', grade: 'A' }] });
    expect(database!.listCourses(account.id).some((course) => course.courseCode === 'OLD1001')).toBe(false);
    const cloudResult = database!.listWorkspaceRecords(account.id).find((record) => record.entityType === 'official_result_term');
    expect(cloudResult?.payload.current).toMatchObject([{ session: '202605' }]);
    expect(cloudResult?.payload.history).toHaveLength(2);
    const cached = await service.getGradeWorkspace(account.id);
    expect(cached.ok && cached.data.officialResults?.history).toHaveLength(2);
  });

  it('retains the unfiltered latest results when one results endpoint fails after a semester change', async () => {
    const { account, client, service } = setup('opaque-upstream-token');
    database!.observeTimetableSession(account.id, '202605'); database!.closeSemester(account.id, 'Next semester');
    database!.observeTimetableSession(account.id, '202609');
    const latest = { fsession: '202605', fsche: '18.0', ftche: '85.0', fexmtype: 'R',
      fgpa: '3.5000', fcgpa: '3.4000', fdaterel: '30 OCTOBER 2026', courses: [] };
    client.getCurrentResults.mockResolvedValue({ msg: 'success', rec: { exams: [latest] } });
    client.getOverallResults.mockResolvedValue({ msg: 'success', rec: { examresult: [] } });
    const first = await service.getGradeWorkspace(account.id, true);
    expect(first.ok && first.data.officialResults?.history).toHaveLength(1);
    client.getCurrentResults.mockRejectedValue(new Error('Temporary results endpoint failure'));
    const second = await service.getGradeWorkspace(account.id, true);
    expect(second.ok && second.data.officialResults?.history).toHaveLength(1);
    expect(database!.getOfficialResults(account.id, true)?.current[0].session).toBe('202605');
  });
});
