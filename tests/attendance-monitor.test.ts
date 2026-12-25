// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { applyAttendanceDetails, buildMonitoringData, correlateSessions, normalizeAttendanceDetails, normalizeTimetable } from '../src/main/services/attendance-monitor';

const accountId = '00000000-0000-4000-8000-000000000001';

describe('attendance monitoring engine', () => {
  it('normalizes TAR timetable days and calculates real duration', () => {
    const sessions = normalizeTimetable(accountId, [{
      weeks: ['1'], selected_week: '1', rec: [{ date: '08/08/2026', dowdesc: 'Saturday', class: [{
        funits: 'BACS2063', fdesc: 'Software Engineering', fclasstype: 'L', fstart: '10:00 AM',
        fend: '12:00 PM', fstaffname: 'Lecturer', froom: 'DK ABA', replace: 'N',
      }] }],
    }]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ courseCode: 'BACS2063', durationMinutes: 120, classType: 'lecture' });
    expect(sessions[0].startsAt).toBe('2026-08-08T10:00:00+08:00');
  });

  it('keeps an unconfirmed class neutral and correlates local receipts', () => {
    const sessions = normalizeTimetable(accountId, [{ weeks: [], rec: [{ date: '08/08/2026', class: [
      { funits: 'A', fdesc: 'Past', fstart: '10:00 AM', fend: '11:00 AM' },
      { funits: 'B', fdesc: 'Future', fstart: '2:00 PM', fend: '3:00 PM' },
    ] }] }]);
    const correlated = correlateSessions(sessions, [], [{
      id: 'receipt', accountId, code: '123456', courseCode: 'A', courseName: 'Past', classDetails: '',
      lecturer: '', venue: null, classTime: null, takenAt: '2026-08-08T10:30:00+08:00', percentageAfter: null,
      source: 'app_submission',
    }], new Date('2026-08-08T13:00:00+08:00'));
    expect(correlated.find((item) => item.courseCode === 'A')?.status).toBe('attended');
    expect(correlated.find((item) => item.courseCode === 'B')?.status).toBe('scheduled');
  });

  it('uses red only for an explicit API absence and treats an ended uncounted class as cancelled', () => {
    const sessions = normalizeTimetable(accountId, [{ weeks: [], rec: [{ date: '08/08/2026', class: [
      { funits: 'A', fdesc: 'Counted absence', fclasstype: 'L', fstart: '8:00 AM', fend: '10:00 AM' },
      { funits: 'B', fdesc: 'Cancelled class', fclasstype: 'T', fstart: '10:00 AM', fend: '11:00 AM' },
    ] }] }]);
    const refreshedAt = '2026-08-08T12:00:00+08:00';
    const details = [
      normalizeAttendanceDetails('A', { msg: '', clist: [{ type: 'L', present: 0, absent: 1, leave: 0 }], list: [{ date: '08/08/2026', time: '8:00 AM - 10:00 AM', type: 'L', status: 'A' }] }),
      normalizeAttendanceDetails('B', { msg: '', clist: [{ type: 'T', present: 0, absent: 0, leave: 0 }], list: [] }),
    ].map((item) => ({ ...item, updatedAt: refreshedAt }));

    const applied = applyAttendanceDetails(sessions, details, new Date(refreshedAt));
    expect(applied.find((item) => item.courseCode === 'A')).toMatchObject({ status: 'missed', statusSource: 'upstream' });
    expect(applied.find((item) => item.courseCode === 'B')).toMatchObject({ status: 'cancelled', statusSource: 'derived' });
    const correlated = correlateSessions(applied, [], [], new Date(refreshedAt));
    expect(correlated.find((item) => item.courseCode === 'B')?.status).toBe('cancelled');
  });

  it('computes the 80% absence allowance from contact minutes', () => {
    const sessions = normalizeTimetable(accountId, [{ weeks: [], rec: [{ date: '08/08/2026', class: [
      { funits: 'A', fdesc: 'Course', fstart: '8:00 AM', fend: '10:00 AM' },
      { funits: 'A', fdesc: 'Course', fstart: '10:00 AM', fend: '11:00 AM' },
      { funits: 'A', fdesc: 'Course', fstart: '11:00 AM', fend: '12:00 PM' },
    ] }] }]);
    sessions[0] = { ...sessions[0], status: 'attended' };
    sessions[1] = { ...sessions[1], status: 'missed' };
    const data = buildMonitoringData(accountId, sessions, [], 'cached', null);
    expect(data.courses[0]).toMatchObject({ scheduledHours: 4, attendedHours: 2, missedHours: 1, absenceHoursLeft: 0 });
  });

  it('expresses the shared absence allowance as alternative lecture, tutorial, and practical counts', () => {
    const sessions = normalizeTimetable(accountId, [{ weeks: [], rec: [{ date: '08/08/2026', class: [
      { funits: 'A', fdesc: 'Course', fclasstype: 'L', fstart: '8:00 AM', fend: '10:00 AM' },
      { funits: 'A', fdesc: 'Course', fclasstype: 'T', fstart: '10:00 AM', fend: '11:00 AM' },
      { funits: 'A', fdesc: 'Course', fclasstype: 'P', fstart: '11:00 AM', fend: '12:00 PM' },
      { funits: 'A', fdesc: 'Course', fclasstype: 'L', fstart: '1:00 PM', fend: '3:00 PM' },
      { funits: 'A', fdesc: 'Course', fclasstype: 'T', fstart: '3:00 PM', fend: '4:00 PM' },
    ] }] }]);
    const data = buildMonitoringData(accountId, sessions, [], 'cached', null);
    expect(data.courses[0].absenceHoursLeft).toBe(1.4);
    expect(data.courses[0].absenceClassesLeft).toEqual([
      { classType: 'lecture', typicalDurationMinutes: 120, classesLeft: 0 },
      { classType: 'tutorial', typicalDurationMinutes: 60, classesLeft: 1 },
      { classType: 'practical', typicalDurationMinutes: 60, classesLeft: 1 },
    ]);
  });

  it('applies TARUMT detail records to timetable sessions and exposes type totals', () => {
    const sessions = normalizeTimetable(accountId, [{ weeks: [], rec: [{ date: '08/08/2026', class: [
      { funits: 'BACS2063', fdesc: 'Software Engineering', fclasstype: 'L', fstart: '10:00 AM', fend: '12:00 PM' },
      { funits: 'BACS2063', fdesc: 'Software Engineering', fclasstype: 'T', fstart: '1:00 PM', fend: '2:00 PM' },
    ] }] }]);
    const details = normalizeAttendanceDetails('BACS2063', {
      msg: 'success', msgdesc: '',
      clist: [{ type: 'L', present: '5', absent: '1', leave: '0' }, { type: 'T', present: 4, absent: 0, leave: 1 }],
      list: [
        { date: '08/08/2026', time: '10:00 AM - 12:00 PM', name: 'Software Engineering', type: 'L', status: 'P', remark: '' },
        { date: '08/08/2026', time: '1:00 PM - 2:00 PM', name: 'Software Engineering', type: 'T', status: 'L', remark: 'Approved' },
      ],
    });
    const applied = applyAttendanceDetails(sessions, [details]);
    expect(applied.map((item) => item.status)).toEqual(['attended', 'on_leave']);
    expect(applied.every((item) => item.statusSource === 'upstream')).toBe(true);

    const data = buildMonitoringData(accountId, applied, [{ courseCode: 'BACS2063', courseName: 'Software Engineering', rate: 90, passesUpstream: true }], 'live', details.updatedAt, undefined, [details]);
    expect(data.courses[0].upstreamTotals).toEqual([
      { classType: 'lecture', present: 5, absent: 1, onLeave: 0 },
      { classType: 'tutorial', present: 4, absent: 0, onLeave: 1 },
    ]);
  });
});
