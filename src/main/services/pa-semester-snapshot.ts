import { createHash } from 'node:crypto';
import type { PaSemesterProposal } from '../../shared/pa';
import type { DatabaseService } from '../persistence/database';

export function snapshotPaSemester(database: DatabaseService, accountId: string): {
  semesterId: string; label: string; hash: string; counts: PaSemesterProposal['counts'];
} | null {
  const semester = database.getCurrentSemester(accountId);
  if (!semester) return null;
  const courses = database.listCourses(accountId);
  const classes = database.listSessions(accountId);
  const receipts = database.listReceipts(accountId, 100_000);
  const attendance = database.listAttendanceDetails(accountId);
  const planner = database.listPlannerItems(accountId);
  const grades = database.listGradeCourses(accountId);
  const exams = database.getExamTimetable(accountId);
  const academicState = { semester, dashboard: database.getDashboard(accountId), courses,
    classes, receipts, attendance, planner, grades, gradeSettings: database.getGradeSettings(accountId),
    officialResults: database.getOfficialResults(accountId), exams };
  const hash = createHash('sha256').update(JSON.stringify(academicState)).digest('hex');
  return { semesterId: semester.id, label: semester.label, hash, counts: {
    courses: courses.length, classes: classes.length, plannerItems: planner.length,
    gradePlans: grades.length, attendanceRecords: receipts.length, exams: exams.records.length,
  } };
}
