import type { AttendanceReceipt, ClassSession, DashboardData, GradeWorkspace, MonitoringData, PlannerItem } from '../shared/contracts';

const demoAccountId = '00000000-0000-4000-8000-000000000001';

export const demoDashboard: DashboardData = {
  account: {
    id: demoAccountId,
    label: 'Demo Student',
    studentId: 'DEMO000000',
    fullName: 'Demo Student',
    email: 'demo.student@example.invalid',
    campusCode: 'DEMO',
    deviceId: 'DEMO-DEVICE-ID',
    deviceModel: 'Demo Mac',
    sessionState: 'active',
    lastUsedAt: new Date().toISOString(),
  },
  connection: 'online',
  wifi: 'connected',
  today: [
    {
      courseCode: 'BACS2063',
      courseName: 'Software Engineering',
      classType: 'lecture',
      startsAt: '10:00 AM',
      endsAt: '12:00 PM',
      venue: 'Demo Hall A',
      lecturer: 'Demo Lecturer',
      takenAt: '',
    },
    {
      courseCode: 'BAIT2123',
      courseName: 'Internet of Things',
      classType: 'practical',
      startsAt: '2:00 PM',
      endsAt: '4:00 PM',
      venue: 'Demo Lab B',
      lecturer: 'Demo Lecturer',
      takenAt: '1:57 PM',
    },
  ],
  todayPunchCount: 1,
  courses: [
    {
      courseCode: 'BACS2063',
      courseName: 'Software Engineering',
      rate: 92,
      passesUpstream: true,
    },
    {
      courseCode: 'BAIT2123',
      courseName: 'Internet of Things',
      rate: 84,
      passesUpstream: true,
    },
    {
      courseCode: 'BACS2173',
      courseName: 'Data Science',
      rate: 78,
      passesUpstream: false,
    },
  ],
  recentReceipts: [
    {
      id: 'demo-receipt-1',
      accountId: demoAccountId,
      code: '381204',
      courseCode: 'BAIT2123',
      courseName: 'Internet of Things',
      classDetails: 'P2 · Practical',
      lecturer: 'Demo Lecturer',
      venue: 'Demo Lab B',
      classTime: '2:00 PM – 4:00 PM',
      classType: 'practical',
      classStartsAt: '2026-08-08T14:00:00+08:00',
      classEndsAt: '2026-08-08T16:00:00+08:00',
      takenAt: new Date().toISOString(),
      percentageAfter: 84,
      source: 'app_submission',
    },
  ],
  updatedAt: new Date().toISOString(),
  stale: false,
  isDemo: true,
};

export function createDemoReceipt(code: string): AttendanceReceipt {
  return {
    id: `demo-${Date.now()}`,
    accountId: demoAccountId,
    code,
    courseCode: 'BACS2063',
    courseName: 'Software Engineering',
    classDetails: 'L1 · Lecture',
    lecturer: 'Demo Lecturer',
    venue: 'Demo Hall A',
    classTime: '10:00 AM – 12:00 PM',
    classType: 'lecture',
    classStartsAt: new Date().toISOString(),
    classEndsAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    takenAt: new Date().toISOString(),
    percentageAfter: 94,
    source: 'app_submission',
  };
}

const baseDate = '2026-08-08';

export const demoMonitoring: MonitoringData = {
  accountId: demoAccountId,
  source: 'demo',
  updatedAt: new Date().toISOString(),
  sessions: [],
  courses: demoDashboard.courses.map((course, courseIndex) => {
    const statuses = courseIndex === 0
      ? ['attended', 'attended', 'attended', 'attended', 'scheduled'] as const
      : courseIndex === 1
        ? ['attended', 'missed', 'attended', 'attended', 'scheduled'] as const
        : ['attended', 'missed', 'cancelled', 'attended', 'scheduled'] as const;
    const sessions = statuses.map((status, index) => ({
      id: `demo-session-${courseIndex}-${index}`,
      accountId: demoAccountId,
      courseCode: course.courseCode,
      courseName: course.courseName,
      classType: index % 2 === 0 ? 'lecture' as const : 'tutorial' as const,
      startsAt: `${baseDate}T${String(8 + index * 2).padStart(2, '0')}:00:00+08:00`,
      endsAt: `${baseDate}T${String(9 + index * 2).padStart(2, '0')}:00:00+08:00`,
      venue: index % 2 === 0 ? 'Demo Hall A' : 'Demo Room B',
      lecturer: 'Demo Lecturer',
      status,
      statusSource: status === 'missed' ? 'derived' as const : 'upstream' as const,
      durationMinutes: index % 2 === 0 ? 120 : 60,
      replacement: false,
      takenAt: status === 'attended' ? new Date().toISOString() : null,
      attendanceDetail: status === 'attended' || status === 'missed' ? {
        courseCode: course.courseCode, date: '08/08/2026', time: `${String(8 + index * 2).padStart(2, '0')}:00 AM - ${String(9 + index * 2).padStart(2, '0')}:00 AM`,
        classType: index % 2 === 0 ? 'lecture' as const : 'tutorial' as const, status, name: 'Demo Lecturer', remark: '',
      } : null,
    }));
    return {
      ...course,
      scheduledHours: 7,
      attendedHours: statuses.filter((status) => status === 'attended').length,
      missedHours: statuses.filter((status) => status === 'missed').length,
      remainingHours: 2,
      absenceHoursLeft: courseIndex === 0 ? 1.4 : courseIndex === 1 ? 0.4 : 0,
      absenceClassesLeft: [
        { classType: 'lecture', typicalDurationMinutes: 120, classesLeft: courseIndex === 0 ? 0 : 0 },
        { classType: 'tutorial', typicalDurationMinutes: 60, classesLeft: courseIndex === 0 ? 1 : 0 },
      ],
      upstreamTotals: [
        { classType: 'lecture', present: Math.max(0, statuses.filter((status) => status === 'attended').length - 1), absent: statuses.filter((status) => status === 'missed').length, onLeave: 0 },
        { classType: 'tutorial', present: 1, absent: 0, onLeave: 0 },
      ],
      sessions,
    };
  }),
};
demoMonitoring.sessions = demoMonitoring.courses.flatMap((course) => course.sessions);

export const demoPlannerItems: PlannerItem[] = [
  {
    id: 'demo-plan-1', accountId: demoAccountId, type: 'assignment', title: 'Architecture report',
    courseCode: 'BACS2063', dueDate: '2026-08-15', dueTime: '23:59', priority: 'high', status: 'started',
    notes: 'Finish diagrams and proofread the final section.', link: null, submissionUrl: 'https://classroom.google.com/',
    attachmentPaths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
  {
    id: 'demo-plan-2', accountId: demoAccountId, type: 'midterm', title: 'IoT midterm',
    courseCode: 'BAIT2123', dueDate: '2026-08-21', dueTime: '10:00', priority: 'high', status: 'planned',
    notes: 'Chapters 1–5.', link: null, submissionUrl: null, attachmentPaths: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
  {
    id: 'demo-plan-3', accountId: demoAccountId, type: 'presentation', title: 'Data story presentation',
    courseCode: 'BACS2173', dueDate: '2026-09-02', dueTime: null, priority: 'medium', status: 'planned',
    notes: '', link: null, submissionUrl: null, attachmentPaths: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
  {
    id: 'demo-plan-4', accountId: demoAccountId, type: 'special', title: 'Library source check',
    courseCode: 'BACS2063', dueDate: '2026-08-15', dueTime: null, priority: 'none', status: 'planned',
    notes: '', link: null, submissionUrl: null, attachmentPaths: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
  {
    id: 'demo-plan-5', accountId: demoAccountId, type: 'special', title: 'Group draft review',
    courseCode: 'BACS2063', dueDate: '2026-08-15', dueTime: '08:00', priority: 'low', status: 'planned',
    notes: 'Check each section before the evening submission pass.', link: null, submissionUrl: null, attachmentPaths: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
  {
    id: 'demo-plan-6', accountId: demoAccountId, type: 'special', title: 'Final diagram export',
    courseCode: 'BACS2063', dueDate: '2026-08-15', dueTime: '19:00', priority: 'medium', status: 'started',
    notes: '', link: 'https://example.com/reference', submissionUrl: null, attachmentPaths: ['/Demo/architecture-diagram.pdf'],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
];

export const demoPlannerSessions: ClassSession[] = [
  { id: 'demo-plan-session-1', accountId: demoAccountId, courseCode: 'BACS2063', courseName: 'Software Engineering', classType: 'lecture', startsAt: '2026-08-03T09:00:00+08:00', endsAt: '2026-08-03T11:00:00+08:00', venue: 'Demo Hall A', lecturer: 'Demo Lecturer', status: 'attended', statusSource: 'upstream', durationMinutes: 120, replacement: false, takenAt: '2026-08-03T09:02:00+08:00' },
  { id: 'demo-plan-session-2', accountId: demoAccountId, courseCode: 'BAIT2123', courseName: 'Internet of Things', classType: 'tutorial', startsAt: '2026-08-03T13:00:00+08:00', endsAt: '2026-08-03T14:00:00+08:00', venue: 'Demo Room B', lecturer: 'Demo Lecturer', status: 'attended', statusSource: 'upstream', durationMinutes: 60, replacement: false, takenAt: '2026-08-03T13:01:00+08:00' },
  { id: 'demo-plan-session-3', accountId: demoAccountId, courseCode: 'BACS2173', courseName: 'Data Science', classType: 'practical', startsAt: '2026-08-04T10:00:00+08:00', endsAt: '2026-08-04T12:00:00+08:00', venue: 'Demo Lab B', lecturer: 'Demo Lecturer', status: 'attended', statusSource: 'upstream', durationMinutes: 120, replacement: false, takenAt: '2026-08-04T10:03:00+08:00' },
  { id: 'demo-plan-session-4', accountId: demoAccountId, courseCode: 'BACS2063', courseName: 'Software Engineering', classType: 'tutorial', startsAt: '2026-08-05T11:00:00+08:00', endsAt: '2026-08-05T12:00:00+08:00', venue: 'Demo Room C', lecturer: 'Demo Lecturer', status: 'attended', statusSource: 'upstream', durationMinutes: 60, replacement: false, takenAt: '2026-08-05T11:01:00+08:00' },
  { id: 'demo-plan-session-5', accountId: demoAccountId, courseCode: 'BAIT2123', courseName: 'Internet of Things', classType: 'practical', startsAt: '2026-08-06T14:00:00+08:00', endsAt: '2026-08-06T16:00:00+08:00', venue: 'Demo Lab B', lecturer: 'Demo Lecturer', status: 'attended', statusSource: 'upstream', durationMinutes: 120, replacement: false, takenAt: '2026-08-06T14:02:00+08:00' },
  { id: 'demo-plan-session-6', accountId: demoAccountId, courseCode: 'BACS2173', courseName: 'Data Science', classType: 'lecture', startsAt: '2026-08-07T08:00:00+08:00', endsAt: '2026-08-07T10:00:00+08:00', venue: 'Demo Hall D', lecturer: 'Demo Lecturer', status: 'attended', statusSource: 'upstream', durationMinutes: 120, replacement: false, takenAt: '2026-08-07T08:01:00+08:00' },
  { id: 'demo-plan-session-7', accountId: demoAccountId, courseCode: 'BACS2063', courseName: 'Software Engineering', classType: 'lecture', startsAt: '2026-08-10T09:00:00+08:00', endsAt: '2026-08-10T11:00:00+08:00', venue: 'Demo Hall A', lecturer: 'Demo Lecturer', status: 'scheduled', statusSource: 'upstream', durationMinutes: 120, replacement: false, takenAt: null },
  { id: 'demo-plan-session-8', accountId: demoAccountId, courseCode: 'BAIT2123', courseName: 'Internet of Things', classType: 'practical', startsAt: '2026-08-13T14:00:00+08:00', endsAt: '2026-08-13T16:00:00+08:00', venue: 'Demo Lab B', lecturer: 'Demo Lecturer', status: 'scheduled', statusSource: 'upstream', durationMinutes: 120, replacement: false, takenAt: null },
];

export const demoGradeWorkspace: GradeWorkspace = {
  settings: { priorCgpa: 3.42, totalEarnedCredits: 54, transferredCredits: 0, otherUngradedCredits: 0 },
  officialResults: {
    source: 'demo',
    updatedAt: new Date().toISOString(),
    current: [{
      id: 'demo-result-current', session: '202605', semesterCredits: '18.0', totalEarnedCredits: '85.0',
      examTypeCode: 'R', upstreamTermCode: '202901', customLabel: 'Year 2 Semester 3', gpa: '3.6670', cgpa: '3.5123', releaseDate: '08/08/2026', deanList: 'N',
      courses: [
        { courseCode: 'BACS2063', courseName: 'Software Engineering', grade: 'A-', previousGrade: '', paperType: 'C', sitting: '1', failed: false },
        { courseCode: 'BAIT2123', courseName: 'Internet of Things', grade: 'A', previousGrade: '', paperType: 'C', sitting: '1', failed: false },
      ],
    }],
    history: [{
      id: 'demo-result-history', session: '202601', semesterCredits: '9.0', totalEarnedCredits: '67.0',
      examTypeCode: 'R', upstreamTermCode: '202901', customLabel: 'Year 2 Semester 2', gpa: '3.5000', cgpa: '3.4200', releaseDate: '20/05/2026', deanList: 'N',
      courses: [
        { courseCode: 'BACS2023', courseName: 'Object-Oriented Programming', grade: 'A-', previousGrade: '', paperType: 'C', sitting: '1', failed: false },
        { courseCode: 'BACS2163', courseName: 'Software Project Management', grade: 'B+', previousGrade: '', paperType: 'C', sitting: '1', failed: false },
      ],
    }],
  },
  courses: [
    {
      id: 'demo-grade-1', accountId: demoAccountId, courseCode: 'BACS2063', courseName: 'Software Engineering',
      creditHours: 3, targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: 76, manualGradePoint: null, componentWeightMode: 'coursework',
      components: [
        { id: 'gc-1', name: 'Assignment', weight: 50, score: 21, maximum: 25, confirmed: true },
        { id: 'gc-2', name: 'Midterm', weight: 50, score: 20, maximum: 25, confirmed: true },
      ], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
    {
      id: 'demo-grade-2', accountId: demoAccountId, courseCode: 'BAIT2123', courseName: 'Internet of Things',
      creditHours: 3, targetPercent: 80, finalExamWeight: 40, projectedFinalPercent: 82, manualGradePoint: null, componentWeightMode: 'coursework',
      components: [
        { id: 'gc-3', name: 'Lab work', weight: 50, score: 25, maximum: 30, confirmed: true },
        { id: 'gc-4', name: 'Practical test', weight: 50, score: 24, maximum: 30, confirmed: true },
      ], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
  ],
};
