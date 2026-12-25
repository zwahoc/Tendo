// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import type { ExamRecord } from '../src/shared/contracts';

describe('important exam-change alerts', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); });

  function setup() {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-25T00:00:00.000Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.savePaPreferences(accountId, { assistantName: 'Tendo AI', dailyBriefEnabled: false,
      dailyBriefTime: '08:00', importantChangesEnabled: true,
      timeZone: 'Asia/Kuala_Lumpur', updatedAt: new Date().toISOString() });
    database.capturePaWorkspaceChanges(accountId);
    const exam: ExamRecord = { id: 'exam-1', accountId, sessionDescription: 'Synthetic exam',
      candidateIndex: null, courseCode: 'BMXX1001', courseName: 'Synthetic subject',
      examDate: '2026-10-07', startTime: '14:00', durationMinutes: 120,
      summary: '', examCode: 'E1', paperCode: 'P1', venue: null, seatingRange: null,
      observedAt: new Date().toISOString() };
    return { accountId, exam };
  }

  it('alerts once when venue and seating are first released, not at initial import', () => {
    const { accountId, exam } = setup();
    database!.saveExamRecord(exam);
    database!.capturePaWorkspaceChanges(accountId);
    expect(database!.listPaFollowUps(accountId)).toEqual([]);
    database!.saveExamRecord({ ...exam, venue: 'Hall A', observedAt: '2026-09-25T01:00:00.000Z' });
    database!.capturePaWorkspaceChanges(accountId);
    expect(database!.listPaFollowUps(accountId)).toMatchObject([{
      condition: 'exam_venue', state: 'pending', courseCode: 'BMXX1001',
    }]);
    database!.capturePaWorkspaceChanges(accountId);
    expect(database!.listPaFollowUps(accountId)).toHaveLength(1);
    database!.saveExamRecord({ ...exam, venue: 'Hall A', seatingRange: '1-37',
      observedAt: '2026-09-25T02:00:00.000Z' });
    database!.capturePaWorkspaceChanges(accountId);
    expect(database!.listPaFollowUps(accountId).map((item) => item.condition).sort())
      .toEqual(['exam_seating', 'exam_venue']);
  });

  it('honors the toggle and emits one Index No alert across several exam records', () => {
    const { accountId, exam } = setup();
    database!.saveExamRecord(exam);
    database!.saveExamRecord({ ...exam, id: 'exam-2', courseCode: 'BMXX1002' });
    database!.capturePaWorkspaceChanges(accountId);
    database!.saveExamRecord({ ...exam, candidateIndex: 'INDEX123', observedAt: '2026-09-25T01:00:00.000Z' });
    database!.saveExamRecord({ ...exam, id: 'exam-2', courseCode: 'BMXX1002',
      candidateIndex: 'INDEX123', observedAt: '2026-09-25T01:00:00.000Z' });
    database!.capturePaWorkspaceChanges(accountId);
    expect(database!.listPaFollowUps(accountId).filter((item) => item.condition === 'exam_index')).toHaveLength(1);
    database!.savePaPreferences(accountId, { assistantName: 'Tendo AI', dailyBriefEnabled: false,
      dailyBriefTime: '08:00', importantChangesEnabled: false,
      timeZone: 'Asia/Kuala_Lumpur', updatedAt: '2026-09-25T01:30:00.000Z' });
    database!.saveExamRecord({ ...exam, candidateIndex: 'INDEX123', venue: 'Hall A',
      observedAt: '2026-09-25T02:00:00.000Z' });
    database!.capturePaWorkspaceChanges(accountId);
    expect(database!.listPaFollowUps(accountId).filter((item) => item.condition === 'exam_venue')).toHaveLength(0);
  });
});
