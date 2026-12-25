// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeExamTimetable } from '../src/main/services/exam-timetable';
import { DatabaseService } from '../src/main/persistence/database';

const accountId = '00000000-0000-4000-8000-000000000001';

describe('official exam timetable', () => {
  it('normalizes date, venue, and published seating range without assigning an exact seat', () => {
    const records = normalizeExamTimetable(accountId, {
      msg: 'success', sessionDesc: 'September/October 2026 Examination', findexno: 'DEMO-INDEX',
      rec: [{ funits: 'BMIS2003', fdesc: 'Blockchain Application Development', fexyear: '2026', fexmonth: 'Oct', fexday: '07', ftime: '02:00 PM', fhour: '2', fminute: '0', fsummary: '02:00 PM (2h), Q2 (1-37)', fpaptype: 'M', fexmtype: 'R' }],
    }, '2026-09-23T02:00:00.000Z');

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ courseCode: 'BMIS2003', examDate: '2026-10-07', startTime: '14:00', durationMinutes: 120, venue: 'Q2', seatingRange: '1–37', candidateIndex: 'DEMO-INDEX', paperCode: 'M' });
  });

  it('preserves the last successful records when the timetable returns pending', () => {
    const database = new DatabaseService(':memory:');
    database.upsertAccount({
      id: accountId, label: 'Demo', studentId: 'DEMO123', fullName: 'Demo Student', email: null, campusCode: null,
      deviceId: 'DEMO-ID', deviceModel: 'Demo Device', encryptedPassword: 'test', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null,
    });
    const records = normalizeExamTimetable(accountId, { msg: 'success', sessionDesc: 'Demo Exam', findexno: '-', rec: [{ funits: 'DEMO1234', fexyear: '2026', fexmonth: '9', fexday: '24', ftime: '09:00 AM', fhour: 2, fminute: 0 }] }, '2026-09-22T00:00:00.000Z');
    database.saveExamTimetable(accountId, { accountId, availability: 'available', sessionDescription: 'Demo Exam', candidateIndex: null, records, lastAttemptedAt: '2026-09-22T00:00:00.000Z', lastSuccessfulAt: '2026-09-22T00:00:00.000Z', message: null });
    database.saveExamTimetable(accountId, { accountId, availability: 'pending', sessionDescription: 'Demo Exam', candidateIndex: null, records, lastAttemptedAt: '2026-09-23T00:00:00.000Z', lastSuccessfulAt: '2026-09-22T00:00:00.000Z', message: 'Not available' });
    expect(database.getExamTimetable(accountId)).toMatchObject({ availability: 'pending', records: [{ courseCode: 'DEMO1234' }] });
    database.close();
  });
});
