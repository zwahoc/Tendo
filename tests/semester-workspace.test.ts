// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';

const accountId = '00000000-0000-4000-8000-000000000001';

function setup(): DatabaseService {
  const database = new DatabaseService(':memory:');
  database.upsertAccount({
    id: accountId, label: 'Demo', studentId: 'DEMO123', fullName: 'Demo Student', email: null, campusCode: null,
    deviceId: 'DEMO-ID', deviceModel: 'Demo Device', encryptedPassword: 'test', encryptedToken: null,
    sessionState: 'active', lastUsedAt: null,
  });
  return database;
}

describe('semester workspace boundary', () => {
  it('does not attach a newly published timetable identifier to existing unassigned semester work', () => {
    const database = setup();
    const now = new Date().toISOString();
    database.savePlannerItem({ id: 'old-work', accountId, type: 'assignment', title: 'Completed semester work',
      courseCode: 'OLD1001', dueDate: '2026-09-01', dueTime: null, priority: 'none', status: 'submitted',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [], createdAt: now, updatedAt: now });
    expect(database.observeTimetableSession(accountId, '202609')).toBe('identity_required');
    expect(database.getCurrentSemester(accountId)?.sessionKey).toBeNull();
    database.close();
  });

  it('keeps a known identifier immutable on automatic timetable refresh', () => {
    const database = setup();
    database.observeTimetableSession(accountId, '202605');
    expect(database.observeTimetableSession(accountId, '202609')).toBe('new_session_pending');
    expect(database.getCurrentSemester(accountId)?.sessionKey).toBe('202605');
    database.close();
  });

  it('requires explicit confirmation to correct an identifier and rejects stale unmarked Cloud changes', () => {
    const database = setup();
    database.setSelectedAccount(accountId);
    database.observeTimetableSession(accountId, '202609');
    const original = database.getCurrentSemester(accountId)!;
    expect(() => database.setSemesterIdentifier(accountId, original.id, '202605', '')).toThrow('Confirm');
    const corrected = database.setSemesterIdentifier(accountId, original.id, '202605', 'CHANGE 202609 TO 202605')[0];
    expect(corrected.sessionKey).toBe('202605'); expect(corrected.identifierRevision).toBeTruthy();
    database.applyCloudSemesterState(accountId, { activeSemesterId: original.id, semesters: [original] });
    expect(database.getCurrentSemester(accountId)?.sessionKey).toBe('202605');
    const foreignCorrection = { ...corrected, sessionKey: '202609', identifierRevision: 'explicit-other-device-correction' };
    database.applyCloudSemesterState(accountId, { activeSemesterId: original.id, semesters: [foreignCorrection] });
    expect(database.getCurrentSemester(accountId)?.sessionKey).toBe('202609');
    database.close();
  });

  it('repairs a misidentified closed term while preserving old work and moving only its future timetable', () => {
    const database = setup();
    database.observeTimetableSession(accountId, '202609');
    const closedId = database.getCurrentSemester(accountId)!.id;
    const now = new Date().toISOString();
    database.saveGradeCourse({ id: 'old-grade', accountId, courseCode: 'OLD1001', courseName: 'Completed course', creditHours: 3,
      targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: 70, manualGradePoint: null, components: [], createdAt: now, updatedAt: now });
    database.savePlannerItem({ id: 'old-task', accountId, type: 'assignment', title: 'Completed work', courseCode: 'OLD1001',
      dueDate: '2026-10-01', dueTime: null, priority: 'none', status: 'submitted', notes: 'Keep me', link: null,
      submissionUrl: null, attachmentPaths: [], createdAt: now, updatedAt: now });
    database.saveSession({ id: 'new-class', accountId, courseCode: 'NEW1001', courseName: 'New course', classType: 'lecture',
      startsAt: '2099-11-03T09:00:00+08:00', endsAt: '2099-11-03T11:00:00+08:00', venue: 'Room', lecturer: 'Teacher',
      durationMinutes: 120, replacement: false, takenAt: null, status: 'scheduled', statusSource: 'upstream' });
    database.closeSemester(accountId, 'Next semester');
    const official = { accountId, current: [{ id: 'term-may', session: '202605', semesterCredits: '3', totalEarnedCredits: '3',
      examTypeCode: '', upstreamTermCode: '', customLabel: null, gpa: '', cgpa: '', releaseDate: '30 OCTOBER 2026', deanList: '',
      courses: [{ courseCode: 'OLD1001', courseName: 'Completed course' }] }], history: [], updatedAt: now };
    database.saveOfficialResults(accountId, official as unknown as Parameters<DatabaseService['saveOfficialResults']>[1]);
    expect(() => database.repairMixedSemesterAssignment(accountId, closedId, '202605', '202609', '')).toThrow('confirmation');
    const repaired = database.repairMixedSemesterAssignment(accountId, closedId, '202605', '202609', 'REPAIR 202605 202609');
    expect(repaired.movedSessions).toBe(1);
    expect(database.getCurrentSemester(accountId)?.sessionKey).toBe('202609');
    const archive = database.getSemesterArchive(accountId, closedId)!;
    expect(archive.semester.sessionKey).toBe('202605'); expect(archive.sessions).toHaveLength(0);
    expect(archive.plannerItems[0].notes).toBe('Keep me'); expect(archive.gradeCourses[0].id).toBe('old-grade');
    expect(database.listSessions(accountId)[0].id).toBe('new-class');
    const cloud = database.listWorkspaceRecords(accountId);
    expect((cloud.find((record) => record.entityType === 'semester_archive')!.payload.semester as { sessionKey: string }).sessionKey).toBe('202605');
    expect(cloud.some((record) => record.entityType === 'semester_state')).toBe(true);
    database.close();
  });
  it('archives active academic records and rejects the old timetable session after closure', () => {
    const database = setup();
    const initial = database.getCurrentSemester(accountId)!;
    expect(database.observeTimetableSession(accountId, '202605')).toBe('accepted');
    database.saveLocalCourse({ accountId, courseCode: 'BMSE3153', courseName: 'Software Project Management', classTypes: ['lecture'], pinned: true });
    database.savePlannerItem({ id: 'item-1', accountId, type: 'assignment', title: 'Report', courseCode: 'BMSE3153', dueDate: '2026-09-20', dueTime: null, priority: 'none', status: 'submitted', notes: '', link: null, submissionUrl: null, attachmentPaths: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' });

    const semesters = database.closeSemester(accountId, 'September 2026');
    expect(semesters).toHaveLength(2);
    expect(semesters.find((semester) => semester.id === initial.id)?.status).toBe('closed');
    expect(database.getSemesterArchive(accountId, initial.id)?.plannerItems[0].title).toBe('Report');
    expect(database.getSemesterArchive(accountId, initial.id)?.courses.some((course) => course.courseCode === 'BMSE3153')).toBe(true);
    expect(database.listPlannerItems(accountId)).toEqual([]);
    expect(database.listCourses(accountId)).toEqual([]);
    expect(database.isWaitingForNewSemesterSession(accountId)).toBe(true);
    expect(database.observeTimetableSession(accountId, '202605')).toBe('old_session');
    expect(database.observeTimetableSession(accountId, '202609')).toBe('accepted');
    expect(database.getCurrentSemester(accountId)?.sessionKey).toBe('202609');

    database.saveLocalCourse({ accountId, courseCode: 'BMSE3153', courseName: 'New term use', classTypes: [], pinned: true });
    expect(database.listCourses(accountId).find((course) => course.courseCode === 'BMSE3153')?.courseName).toBe('New term use');
    expect(database.getSemesterArchive(accountId, initial.id)?.courses.find((course) => course.courseCode === 'BMSE3153')?.courseName).toBe('Software Project Management');
    const cloudIds = database.listWorkspaceRecords(accountId).map((record) => `${record.entityType}:${record.entityId}`);
    expect(cloudIds).toContain('semester_state:state');
    expect(cloudIds).toContain(`semester_archive:${initial.id}`);
    expect(cloudIds).toContain(`course:${database.getCurrentSemester(accountId)!.id}:BMSE3153`);
    database.close();
  });

  it('adopts a remote semester closure without leaving old active records visible', () => {
    const database = setup();
    database.saveLocalCourse({ accountId, courseCode: 'OLD1001', courseName: 'Old course', classTypes: [], pinned: true });
    const old = database.getCurrentSemester(accountId)!;
    const now = '2026-09-23T00:00:00.000Z';
    database.applyCloudSemesterState(accountId, { activeSemesterId: 'new-semester', semesters: [
      { ...old, status: 'closed', closedAt: now, updatedAt: now },
      { id: 'new-semester', label: 'September 2026', sessionKey: null, status: 'current', createdAt: now, closedAt: null, updatedAt: now },
    ] });
    expect(database.listCourses(accountId)).toEqual([]);
    expect(database.getSemesterArchive(accountId, old.id)?.courses[0].courseCode).toBe('OLD1001');
    expect(database.getCurrentSemester(accountId)?.id).toBe('new-semester');
    database.close();
  });

  it('discards stale active mutations before applying records for the new semester', () => {
    const database = setup();
    const old = database.getCurrentSemester(accountId)!;
    const next = { id: 'next-term', accountId, label: 'Next term', sessionKey: null, status: 'current' as const, createdAt: '2026-09-23T00:00:00.000Z', closedAt: null, updatedAt: '2026-09-23T00:00:00.000Z' };
    database.saveLocalCourse({ accountId, courseCode: 'OLD1001', courseName: 'Old course', classTypes: [], pinned: true });
    database.enqueueSyncMutation({ mutationId: 'stale-edit', accountId, entityType: 'course', entityId: 'OLD1001', operation: 'update', baseRevision: 1, changedFields: ['courseName'], payload: { courseName: 'Stale edit', semesterId: old.id }, createdAt: '2026-09-22T00:00:00.000Z', attemptCount: 0, lastError: null });

    database.applyWorkspaceCloudChanges(accountId, [
      { sequence: 1, entityType: 'semester_state', entityId: 'state', revision: 2, fieldVersions: {}, deleted: false, payload: { activeSemesterId: next.id, semesters: [{ ...old, status: 'closed', closedAt: next.createdAt }, { id: next.id, label: next.label, sessionKey: null, status: 'current', createdAt: next.createdAt, closedAt: null, updatedAt: next.updatedAt }] }, payloadHash: null },
      { sequence: 2, entityType: 'course', entityId: 'OLD1001', revision: 2, fieldVersions: {}, deleted: false, payload: { semesterId: old.id, courseCode: 'OLD1001', courseName: 'Cloud old course' }, payloadHash: null },
      { sequence: 3, entityType: 'course', entityId: `${next.id}:NEW1001`, revision: 1, fieldVersions: {}, deleted: false, payload: { semesterId: next.id, courseCode: 'NEW1001', courseName: 'New course', pinned: true }, payloadHash: null },
    ], 3);

    expect(database.listPendingSyncMutations(accountId)).toEqual([]);
    expect(database.listCourses(accountId).map((course) => course.courseCode)).toEqual(['NEW1001']);
    expect(database.getSemesterArchive(accountId, old.id)?.courses.find((course) => course.courseCode === 'OLD1001')?.courseName).toBe('Old course');
    database.close();
  });

  it('keeps a Cloud archive payload stable across devices with different local account IDs', () => {
    const source = setup();
    source.savePlannerItem({ id: 'file-item', accountId, type: 'assignment', title: 'Report', courseCode: null, dueDate: '2026-09-23', dueTime: null, priority: 'none', status: 'submitted', notes: '', link: null, submissionUrl: null, attachmentPaths: ['/Demo/report.pdf'], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' });
    const sourceSemester = source.getCurrentSemester(accountId)!;
    const semesters = source.closeSemester(accountId, 'New semester');
    const payload = source.listWorkspaceRecords(accountId).find((record) => record.entityType === 'semester_archive')!.payload;
    expect(JSON.stringify(payload)).not.toContain(accountId);
    expect(JSON.stringify(payload)).not.toContain('"accessible":true');

    const secondAccountId = '00000000-0000-4000-8000-000000000002';
    const target = new DatabaseService(':memory:');
    target.upsertAccount({ id: secondAccountId, label: 'Demo', studentId: 'DEMO123', fullName: 'Demo Student', email: null, campusCode: null, deviceId: 'SECOND-ID', deviceModel: 'Other Device', encryptedPassword: 'test', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    target.applyCloudSemesterState(secondAccountId, { activeSemesterId: semesters.find((semester) => semester.status === 'current')!.id, semesters });
    target.applyCloudSemesterArchive(secondAccountId, structuredClone(payload));
    const imported = target.getSemesterArchive(secondAccountId, sourceSemester.id)!;
    expect(imported.plannerItems[0].attachmentReferences?.[0].accessible).toBe(false);
    expect(imported.plannerItems[0].accountId).toBe(secondAccountId);
    expect(target.listWorkspaceRecords(secondAccountId).find((record) => record.entityType === 'semester_archive')!.payload).toEqual(payload);
    target.close();
    source.close();
  });
});
