import { z } from 'zod';

export const loginInputSchema = z.object({
  label: z.string().trim().max(40).optional(),
  studentId: z.string().trim().min(1, 'Enter the student ID.').max(30),
  password: z.string().min(1, 'Enter the password.').max(200),
  deviceId: z.string().trim().max(100).optional(),
  deviceModel: z.string().trim().max(100).optional(),
});

export const attendanceCodeSchema = z
  .string()
  .regex(/^\d{6}$/, 'Attendance codes must contain exactly six digits.');

const historyDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Enter a valid calendar date.');

export const attendanceHistoryQuerySchema = z.object({
  accountId: z.string().uuid(),
  limit: z.number().int().min(1).max(20).default(20),
  cursor: z.object({ sortAt: z.string().min(1), id: z.string().min(1) }).nullable().optional(),
  classType: z.enum(['lecture', 'tutorial', 'practical']).nullable().optional(),
  from: historyDateSchema.nullable().optional(),
  to: historyDateSchema.nullable().optional(),
}).superRefine((value, context) => {
  if (value.from && value.to && value.from > value.to) {
    context.addIssue({ code: 'custom', message: 'Start date cannot be after end date.' });
  }
});

export const accountIdSchema = z.string().uuid();

export const accountUpdateSchema = z.object({
  accountId: accountIdSchema,
  label: z.string().trim().min(1).max(40),
  deviceId: z.string().trim().min(1).max(100),
  deviceModel: z.string().trim().min(1).max(100),
});

export const deviceIdentityCompletionSchema = z.object({
  accountId: accountIdSchema,
  keepGenerated: z.boolean(),
  deviceId: z.string().trim().max(100).optional(),
  deviceModel: z.string().trim().max(100).optional(),
}).superRefine((value, context) => {
  if (!value.keepGenerated && (!value.deviceId || !value.deviceModel)) {
    context.addIssue({
      code: 'custom',
      message: 'Enter both custom fields, or keep the generated identity.',
    });
  }
});

export const classSessionSchema = z.object({
  id: z.string().min(1),
  accountId: accountIdSchema,
  courseCode: z.string().trim().min(1).max(30),
  courseName: z.string().trim().min(1).max(160),
  classType: z.enum(['lecture', 'tutorial', 'practical', 'other']),
  startsAt: z.string().min(1),
  endsAt: z.string().min(1),
  venue: z.string().max(160),
  lecturer: z.string().max(160),
  status: z.enum(['scheduled', 'attended', 'missed', 'on_leave', 'cancelled', 'replacement']),
  statusSource: z.enum(['upstream', 'derived', 'manual']),
  durationMinutes: z.number().positive().max(24 * 60),
  replacement: z.boolean(),
  takenAt: z.string().nullable(),
});

export const localCourseInputSchema = z.object({
  accountId: accountIdSchema,
  courseCode: z.string().trim().min(1, 'Enter the course code.').max(30),
  courseName: z.string().trim().min(1, 'Enter the course name.').max(160),
  classTypes: z.array(z.enum(['lecture', 'tutorial', 'practical'])).max(3),
  pinned: z.boolean().optional(),
});

export const reminderRuleSchema = z.object({
  id: z.string().min(1).max(80),
  amount: z.number().int().min(0).max(365),
  unit: z.enum(['minutes', 'hours', 'days', 'weeks']),
  atTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
});

export const notificationPreferencesSchema = z.object({
  attendanceEnabled: z.boolean(),
  attendanceMinutesBeforeEnd: z.array(z.number().int().min(0).max(180)).max(8),
  warningEnabled: z.boolean(),
  criticalEnabled: z.boolean(),
  customRate: z.union([
    z.object({ mode: z.literal('below'), threshold: z.number().min(0).max(100) }),
    z.object({ mode: z.literal('between'), minimum: z.number().min(0).max(100), maximum: z.number().min(0).max(100) }).refine((value) => value.minimum < value.maximum),
  ]).nullable(),
  healthyEnabled: z.boolean(),
  examEnabled: z.boolean(),
  examReminders: z.array(reminderRuleSchema).max(8),
  examPublishedEnabled: z.boolean(),
  examDetailsEnabled: z.boolean(),
  examChangedEnabled: z.boolean(),
});

export const plannerItemSchema = z.object({
  id: z.string().min(1),
  accountId: accountIdSchema,
  semesterId: z.string().min(1).optional(),
  type: z.enum(['assignment', 'midterm', 'practical_test', 'presentation', 'fyp', 'final_exam', 'study_session', 'special']),
  title: z.string().trim().min(1).max(160),
  courseCode: z.string().trim().max(30).nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  priority: z.enum(['none', 'low', 'medium', 'high']),
  status: z.enum(['planned', 'started', 'submitted', 'graded']),
  notes: z.string().max(5_000),
  link: z.string().max(2_000).nullable(),
  submissionUrl: z.string().max(2_000).nullable(),
  attachmentPaths: z.array(z.string().max(2_000)).max(30),
  attachmentReferences: z.array(z.object({
    id: z.string().min(1),
    path: z.string().max(2_000),
    filename: z.string().min(1).max(255),
    sourceDeviceId: z.string().min(1),
    sourceDeviceLabel: z.string().min(1).max(120),
    accessible: z.boolean(),
  })).max(30).optional(),
  pinnedAt: z.string().datetime().nullable().optional(),
  remindersEnabled: z.boolean().optional(),
  reminders: z.array(reminderRuleSchema).max(12).optional(),
  notificationText: z.string().trim().max(200).nullable().optional(),
  officialExamLink: z.object({
    examId: z.string().min(1),
    linkedAt: z.string().datetime(),
    lastKnownDetails: z.object({
      sessionDescription: z.string(),
      candidateIndex: z.string().nullable(),
      courseCode: z.string(),
      courseName: z.string(),
      examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      durationMinutes: z.number().int().positive(),
      summary: z.string(),
      examCode: z.string(),
      paperCode: z.string(),
      venue: z.string().nullable(),
      seatingRange: z.string().nullable(),
      observedAt: z.string().datetime(),
    }),
  }).optional(),
  revisionForPlannerItemId: z.string().min(1).nullable().optional(),
  studyDurationMinutes: z.number().int().min(15).max(240).nullable().optional(),
  scheduleLink: z.object({ planId: z.string().min(1), sessionId: z.string().min(1), mode: z.enum(['flexible', 'recurring']),
    calendarId: z.string().nullable(), eventId: z.string().nullable(), startsAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }) }).nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const gradeComponentSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  weight: z.number().min(0).max(100),
  score: z.number().min(0).nullable(),
  expectedScore: z.number().min(0).nullable().optional(),
  maximum: z.number().positive().nullable(),
  confirmed: z.boolean(),
});

export const gradeCourseSchema = z.object({
  id: z.string().min(1),
  accountId: accountIdSchema,
  courseCode: z.string().trim().min(1).max(30),
  courseName: z.string().trim().min(1).max(160),
  creditHours: z.number().positive().max(30),
  targetPercent: z.number().min(0).max(100),
  finalExamWeight: z.number().min(0).max(100),
  projectedFinalPercent: z.number().min(0).max(100).nullable(),
  manualGradePoint: z.number().min(0).max(4).nullable(),
  componentWeightMode: z.literal('coursework').optional(),
  components: z.array(gradeComponentSchema).max(30),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const gradeSettingsSchema = z.object({
  priorCgpa: z.number().min(0).max(4),
  totalEarnedCredits: z.number().min(0).max(1_000),
  transferredCredits: z.number().min(0).max(1_000),
  otherUngradedCredits: z.number().min(0).max(1_000),
}).superRefine((value, context) => {
  if (value.transferredCredits + value.otherUngradedCredits > value.totalEarnedCredits) {
    context.addIssue({
      code: 'custom',
      message: 'Excluded credits cannot exceed total earned credits.',
    });
  }
});

export const resultTermLabelSchema = z.object({
  accountId: accountIdSchema,
  session: z.string().trim().min(1).max(30),
  label: z.string().trim().max(80),
});

export const loginResponseSchema = z
  .object({
    msg: z.string(),
    msgdesc: z.string().optional(),
    userid: z.union([z.string(), z.number()]).optional(),
    fullname: z.string().optional(),
    email: z.string().optional(),
    brncd: z.string().optional(),
    token: z.string().optional(),
  })
  .passthrough();

export const takeAttendanceResponseSchema = z
  .object({
    msg: z.string(),
    msgdesc: z.string().optional(),
    class: z
      .object({
        classDetails: z.string().optional(),
        courseCode: z.string().optional(),
        courseDesc: z.string().optional(),
        lectureBy: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const todayAttendanceResponseSchema = z
  .object({
    msg: z.string(),
    msgdesc: z.string().optional(),
    list: z
      .array(
        z
          .object({
            funits: z.union([z.string(), z.number()]).optional(),
            fdesc: z.string().optional(),
            fclass_type: z.string().optional(),
            fstartdt: z.string().optional(),
            fenddt: z.string().optional(),
            fvenue_label: z.string().optional(),
            fstaffnm: z.string().optional(),
            fupddt: z.string().optional(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();

export const todayAttendanceTotalResponseSchema = z.object({
  msg: z.string(),
  msgdesc: z.string().optional(),
  total: z.number().int().nonnegative(),
}).passthrough();

export const examTimetableResponseSchema = z.object({
  msg: z.string(),
  msgdesc: z.string().optional(),
  sessionDesc: z.string().optional(),
  findexno: z.string().optional(),
  rec: z.array(z.record(z.string(), z.unknown())).optional(),
}).passthrough();

export const attendanceSummaryResponseSchema = z
  .object({
    msg: z.string(),
    msgdesc: z.string().optional(),
    list: z
      .array(
        z
          .object({
            funits: z.union([z.string(), z.number()]).optional(),
            fdesc: z.string().optional(),
            frate: z.union([z.string(), z.number()]).optional(),
            fpass: z.string().optional(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();

export const attendanceDetailsResponseSchema = z.object({
  msg: z.string(),
  msgdesc: z.string().optional(),
  clist: z.array(z.object({
    type: z.string().optional(),
    present: z.union([z.string(), z.number()]).optional(),
    absent: z.union([z.string(), z.number()]).optional(),
    leave: z.union([z.string(), z.number()]).optional(),
  }).passthrough()).default([]),
  list: z.array(z.object({
    date: z.string().optional(), time: z.string().optional(), name: z.string().optional(),
    type: z.string().optional(), status: z.string().optional(), remark: z.string().optional(),
    show: z.string().optional(),
  }).passthrough()).default([]),
}).passthrough();

const resultCourseSchema = z.object({
  funits: z.union([z.string(), z.number()]).optional(), fdesc: z.string().optional(),
  fgrade: z.string().optional(), fpgrade: z.string().optional(), fpaptype: z.string().optional(),
  fsitting: z.string().optional(), ffailind: z.string().optional(), fexmtype: z.string().optional(),
}).passthrough();

export const resultTermSchema = z.object({
  fsession: z.string().optional(), fsche: z.string().optional(), ftche: z.string().optional(),
  fclass: z.string().optional(), fexmtype: z.string().optional(), ftermstatus: z.string().optional(),
  fgpa: z.string().optional(), fcgpa: z.string().optional(), fdaterel: z.string().optional(),
  fdeanlist: z.string().optional(), courses: z.array(resultCourseSchema).default([]),
}).passthrough();

export const currentResultsResponseSchema = z.object({
  msg: z.string(), msgdesc: z.string().optional(),
  rec: z.object({ exams: z.array(resultTermSchema).default([]) }).passthrough().optional(),
}).passthrough();

export const overallResultsResponseSchema = z.object({
  msg: z.string(), msgdesc: z.string().optional(),
  rec: z.object({
    examresult: z.array(z.object({ examsession: z.array(resultTermSchema).default([]) }).passthrough()).default([]),
  }).passthrough().optional(),
}).passthrough();

export const timetableResponseSchema = z
  .object({
    weeks: z.array(z.union([z.string(), z.number()])).default([]),
    session: z.string().optional(),
    selected_week: z.union([z.string(), z.number()]).optional(),
    rec: z.array(z.object({
      date: z.string().optional(),
      dowdesc: z.string().optional(),
      class: z.array(z.object({
        funits: z.union([z.string(), z.number()]).optional(),
        fdesc: z.string().optional(),
        fclasstype: z.string().optional(),
        fstart: z.string().optional(),
        fend: z.string().optional(),
        fstaffname: z.string().optional(),
        froom: z.string().optional(),
        replace: z.string().optional(),
      }).passthrough()).default([]),
    }).passthrough()).default([]),
  })
  .passthrough();

export type LoginResponse = z.infer<typeof loginResponseSchema>;
export type TakeAttendanceResponse = z.infer<typeof takeAttendanceResponseSchema>;
export type TodayAttendanceResponse = z.infer<typeof todayAttendanceResponseSchema>;
export type TodayAttendanceTotalResponse = z.infer<typeof todayAttendanceTotalResponseSchema>;
export type ExamTimetableResponse = z.infer<typeof examTimetableResponseSchema>;
export type AttendanceSummaryResponse = z.infer<typeof attendanceSummaryResponseSchema>;
export type AttendanceDetailsResponse = z.infer<typeof attendanceDetailsResponseSchema>;
export type CurrentResultsResponse = z.infer<typeof currentResultsResponseSchema>;
export type OverallResultsResponse = z.infer<typeof overallResultsResponseSchema>;
export type TimetableResponse = z.infer<typeof timetableResponseSchema>;
