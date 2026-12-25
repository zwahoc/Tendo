import type { DatabaseService } from '../persistence/database';
import { buildPaChatRecall, type PaChatActionHistory } from './pa-chat-recall';
import type { PaSourceRef } from '../../shared/pa';
import { paMemoryContext } from './pa-preferences-context';

export type PaPage = 'courses' | 'planner' | 'marks';

export interface PaContextPacket {
  observedAt: string;
  timeZone: 'Asia/Kuala_Lumpur';
  page: PaPage;
  profile: { label: string };
  planner: Array<{ id: string; title: string; courseCode: string | null; dueDate: string; dueTime: string | null; status: string; priority: string }>;
  exams: Array<{ id: string; courseCode: string; courseName: string; examDate: string; startTime: string; venue: string | null; seatingRange: string | null }>;
  courses: Array<{ courseCode: string; courseName: string | null }>;
  classes: Array<{ id: string; courseCode: string; courseName: string; startsAt: string; endsAt: string; venue: string; status: string }>;
  attendance: Array<{ courseCode: string; courseName: string; rate: number }>;
  marks?: Array<{ id: string; courseCode: string; courseName: string; creditHours: number;
    targetPercent: number | null; projectedFinalPercent: number | null; finalExamWeight: number | null;
    components: Array<{ name: string; weight: number; score: number | null; expectedScore: number | null }> }>;
  calendarEvents: Array<{ id: string; calendarId: string; summary: string; description: string | null; startsAt: string; endsAt: string; location: string | null; transparency: 'opaque' | 'transparent' | null }>;
  calendars: Array<{ id: string; name: string; writable: boolean }>;
  calendarLastSyncedAt: string | null;
  changes: Array<{ id: string; entityType: string; entityId: string; title: string; kind: string; observedAt: string }>;
  catchupLastReadAt: string | null;
  memories: Array<{ id: string; text: string }>;
  followUps?: Array<{ id: string; text: string; condition: string; dueAt: string | null;
    courseCode: string | null; state: string; readAt: string | null }>;
  recentChat: Array<{ role: 'user' | 'assistant'; text: string }>;
  chatActions?: PaChatActionHistory[];
  relevantPastRequests?: string[];
  archivedSemesters: Array<{ id: string; label: string; closedAt: string | null; courses: string[]; planner: string[]; exams: string[] }>;
  toolResult?: PaReadToolResult;
  toolResults?: PaReadToolResult[];
  availableData?: { plannerItems: number; marksPlans: number; exams: number; classes: number;
    selectedCalendars: number; closedSemesters: number };
  calendarUnavailable?: boolean;
  calendarFailureMessage?: string;
  responseScope?: 'academic' | 'all';
  requestedWindow?: { from: string; to: string; days: number;
    requiredKinds: Array<'planner_list' | 'exam_list' | 'class_list' | 'calendar_list'> };
  catchupOverflow?: { total: number; scope: 'academic' | 'all'; cutoffAt: string };
  verifiedExecution?: { fingerprint: string; outcomes: Array<{ kind: string; state: string;
    summary: string; details?: Record<string, unknown> }> };
}

export const PA_READ_TOOL_KINDS = ['planner_list', 'planner_detail', 'marks_list', 'marks_detail',
  'exam_list', 'class_list', 'attendance', 'course_list', 'calendar_list',
  'archive_list', 'archive_detail', 'activity_list', 'grade_settings', 'notification_settings',
  'result_terms', 'followup_list', 'semester_current'] as const;
export type PaReadToolKind = typeof PA_READ_TOOL_KINDS[number];
export interface PaReadToolRequest {
  kind: PaReadToolKind;
  id: string;
  page?: number;
  from?: string;
  to?: string;
  query?: string;
  scope?: 'academic' | 'all';
}
export interface PaReadToolResult extends PaReadToolRequest {
  found: boolean;
  record: Record<string, unknown> | null;
  sources?: PaSourceRef[];
  error?: string;
}

function pageOf<T>(items: T[], page: number, size = 16): { items: T[]; page: number; total: number; hasMore: boolean } {
  const start = page * size;
  return { items: items.slice(start, start + size), page, total: items.length, hasMore: start + size < items.length };
}

function dateRange(request: PaReadToolRequest): { from: string; to: string } | null {
  const now = Date.now();
  const from = request.from ? Date.parse(request.from) : now - 86_400_000;
  const to = request.to ? Date.parse(request.to) : now + 14 * 86_400_000;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 366 * 86_400_000) return null;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
  year: 'numeric', month: '2-digit', day: '2-digit' });

export function runPaReadTool(database: DatabaseService, accountId: string, request: PaReadToolRequest,
  calendarAvailable = true): PaReadToolResult {
  const missing = (error?: string): PaReadToolResult => ({ ...request, found: false, record: null,
    ...(error ? { error } : {}) });
  if (!database.getPrivateAccount(accountId) || database.getSelectedAccountId() !== accountId) {
    return missing();
  }
  const page = Number.isInteger(request.page) && request.page! >= 0 && request.page! <= 100 ? request.page! : 0;
  const query = request.query?.trim().toLocaleLowerCase().slice(0, 120) ?? '';
  const result = (record: Record<string, unknown>, sources: PaSourceRef[] = []): PaReadToolResult =>
    ({ ...request, found: true, record, sources });
  if (request.kind === 'planner_list') {
    const range = request.from || request.to ? dateRange(request) : null;
    if ((request.from || request.to) && !range) return missing('Choose a valid date range of at most one year.');
    const all = database.listPlannerItems(accountId).filter((item) =>
      (!range || item.dueDate >= localDay.format(new Date(range.from)) && item.dueDate <= localDay.format(new Date(range.to)))
      && (!query || `${item.title} ${item.courseCode ?? ''}`.toLocaleLowerCase().includes(query)));
    const listed = pageOf(all, page);
    return result({ ...listed, items: listed.items.map((item) => ({ id: item.id, type: item.type,
      title: item.title, courseCode: item.courseCode, dueDate: item.dueDate, dueTime: item.dueTime,
      status: item.status, priority: item.priority, updatedAt: item.updatedAt })) },
    listed.items.map((item) => ({ kind: 'planner', id: item.id, label: item.title })));
  }
  if (request.kind === 'planner_detail') {
    const item = database.getPlannerItem(accountId, request.id);
    return item ? result({ id: item.id, title: item.title, courseCode: item.courseCode,
      dueDate: item.dueDate, dueTime: item.dueTime, status: item.status,
      priority: item.priority, notes: item.notes.slice(0, 3_000), type: item.type, updatedAt: item.updatedAt,
      scheduleLink: item.scheduleLink ?? null,
      studyDurationMinutes: item.studyDurationMinutes ?? null,
      revisionForPlannerItemId: item.revisionForPlannerItemId ?? null,
      official: Boolean(item.officialExamLink), link: item.link, submissionUrl: item.submissionUrl,
      remindersEnabled: item.remindersEnabled !== false, reminders: item.reminders ?? [],
      attachments: item.attachmentReferences?.map((reference) => ({ id: reference.id,
        filename: reference.filename, sourceDeviceLabel: reference.sourceDeviceLabel })) ?? [] },
    [{ kind: 'planner', id: item.id, label: item.title }]) : missing();
  }
  if (request.kind === 'marks_list') {
    const all = database.listGradeCourses(accountId).filter((item) => !query
      || `${item.courseCode} ${item.courseName}`.toLocaleLowerCase().includes(query));
    const listed = pageOf(all, page);
    return result({ ...listed, items: listed.items.map((item) => ({ id: item.id,
      courseCode: item.courseCode, courseName: item.courseName, creditHours: item.creditHours,
      targetPercent: item.targetPercent, projectedFinalPercent: item.projectedFinalPercent, updatedAt: item.updatedAt })) },
    listed.items.map((item) => ({ kind: 'marks', id: item.id, label: `${item.courseCode} ${item.courseName}` })));
  }
  if (request.kind === 'marks_detail') {
    const item = database.listGradeCourses(accountId).find((candidate) => candidate.id === request.id);
    return item ? result({ id: item.id, courseCode: item.courseCode, courseName: item.courseName,
      creditHours: item.creditHours, targetPercent: item.targetPercent, updatedAt: item.updatedAt,
      projectedFinalPercent: item.projectedFinalPercent, finalExamWeight: item.finalExamWeight,
      componentWeightMode: item.componentWeightMode ?? 'subject',
      components: item.components.map((component) => ({ id: component.id, name: component.name, weight: component.weight,
        score: component.score, expectedScore: component.expectedScore ?? null, maximum: component.maximum,
        confirmed: component.confirmed })) },
    [{ kind: 'marks', id: item.id, label: `${item.courseCode} ${item.courseName}` }]) : missing();
  }
  if (request.kind === 'exam_list') {
    const range = request.from || request.to ? dateRange(request) : null;
    if ((request.from || request.to) && !range) return missing('Choose a valid date range of at most one year.');
    const all = database.getExamTimetable(accountId).records.filter((item) =>
      (!range || item.examDate >= localDay.format(new Date(range.from)) && item.examDate <= localDay.format(new Date(range.to)))
      && (!query || `${item.courseCode} ${item.courseName}`.toLocaleLowerCase().includes(query)));
    const listed = pageOf(all, page);
    return result({ ...listed, items: listed.items.map((item) => ({ id: item.id,
      courseCode: item.courseCode, courseName: item.courseName, examDate: item.examDate,
      startTime: item.startTime, venue: item.venue, seatingRange: item.seatingRange })) },
    listed.items.map((item) => ({ kind: 'exam', id: item.id, label: `${item.courseCode} exam` })));
  }
  if (request.kind === 'class_list') {
    const range = dateRange(request);
    if (!range) return missing('Choose a valid date range of at most one year.');
    const all = database.listSessions(accountId).filter((item) => Date.parse(item.startsAt) >= Date.parse(range.from)
      && Date.parse(item.startsAt) <= Date.parse(range.to)
      && (!query || `${item.courseCode} ${item.courseName}`.toLocaleLowerCase().includes(query)));
    const listed = pageOf(all, page);
    return result({ ...listed, from: range.from, to: range.to,
      items: listed.items.map((item) => ({ id: item.id, courseCode: item.courseCode,
        courseName: item.courseName, startsAt: item.startsAt, endsAt: item.endsAt,
        venue: item.venue, status: item.status })) },
    listed.items.map((item) => ({ kind: 'class', id: item.id, label: `${item.courseCode} class` })));
  }
  if (request.kind === 'attendance') {
    const courses = database.getDashboard(accountId)?.courses ?? [];
    return result({ courses: courses.map((course) => ({ courseCode: course.courseCode,
      courseName: course.courseName, rate: course.rate })) });
  }
  if (request.kind === 'course_list') {
    const all = database.listCourses(accountId).filter((item) => !query
      || `${item.courseCode} ${item.courseName ?? ''}`.toLocaleLowerCase().includes(query));
    return result(pageOf(all.map((item) => ({ courseCode: item.courseCode, courseName: item.courseName })), page));
  }
  if (request.kind === 'grade_settings') return result({ settings: database.getGradeSettings(accountId),
    semesterId: database.getCurrentSemester(accountId)?.id ?? null });
  if (request.kind === 'notification_settings') return result({ settings: database.getNotificationPreferences(accountId) });
  if (request.kind === 'semester_current') {
    const semester = database.getCurrentSemester(accountId);
    return semester ? result({ id: semester.id, label: semester.label, status: semester.status }) : missing();
  }
  if (request.kind === 'result_terms') {
    const official = database.getOfficialResults(accountId);
    const terms = [...(official?.current ?? []), ...(official?.history ?? [])];
    const unique = [...new Map(terms.map((term) => [term.session, term])).values()]
      .filter((term) => !query || `${term.session} ${term.customLabel ?? ''}`.toLocaleLowerCase().includes(query));
    return result(pageOf(unique.map((term) => ({ session: term.session, customLabel: term.customLabel ?? '',
      releaseDate: term.releaseDate, courseCodes: term.courses.map((course) => course.courseCode),
      semesterCredits: term.semesterCredits })), page));
  }
  if (request.kind === 'followup_list') {
    const all = database.listPaFollowUps(accountId, 100_000).filter((item) => item.state !== 'dismissed'
      && (!query || `${item.text} ${item.courseCode ?? ''}`.toLocaleLowerCase().includes(query)));
    return result(pageOf(all.map(({ id, text, condition, dueAt, courseCode, state, updatedAt }) =>
      ({ id, text, condition, dueAt, courseCode, state, updatedAt })), page));
  }
  if (request.kind === 'calendar_list') {
    if (!calendarAvailable) return missing('Google Calendar could not be refreshed. Do not use cached events.');
    if (!database.getPaGoogleConnection(accountId)) return missing('Google Calendar is not connected for this Profile.');
    const range = dateRange(request);
    if (!range) return missing('Choose a valid date range of at most one year.');
    const now = Date.now();
    if (Date.parse(range.from) < now - 30 * 86_400_000 || Date.parse(range.to) > now + 90 * 86_400_000) {
      return missing('This Calendar range has not been refreshed. Ask the user for a nearer date range.');
    }
    const selectedCalendars = database.listPaGoogleCalendars(accountId).filter((calendar) => calendar.selected);
    const selected = new Set(selectedCalendars.map((calendar) => calendar.id));
    const all = database.listPaGoogleEvents(accountId, range.from, range.to)
      .filter((item) => selected.has(item.calendarId) && (!query
        || `${item.summary} ${item.description ?? ''}`.toLocaleLowerCase().includes(query)));
    const listed = pageOf(all, page);
    return result({ ...listed, from: range.from, to: range.to, checkedAt: database.getPaGoogleLastSyncedAt(accountId),
      calendars: selectedCalendars.map((calendar) => ({ id: calendar.id, name: calendar.name,
        writable: ['owner', 'writer'].includes(calendar.accessRole) })),
      items: listed.items.map((item) => ({ id: item.id, calendarId: item.calendarId,
        summary: item.summary, startsAt: item.startsAt, endsAt: item.endsAt,
        recurringEventId: item.recurringEventId,
        description: item.description?.slice(0, 400) ?? null, location: item.location,
        transparency: item.transparency ?? null })) },
    listed.items.map((item) => ({ kind: 'calendar', id: item.id, calendarId: item.calendarId, label: item.summary })));
  }
  if (request.kind === 'archive_list') {
    const all = database.listSemesters(accountId).filter((item) => item.status === 'closed'
      && (!query || item.label.toLocaleLowerCase().includes(query)));
    const listed = pageOf(all, page);
    return result({ ...listed, items: listed.items.map((item) => ({ id: item.id,
      label: item.label, closedAt: item.closedAt })) },
    listed.items.map((item) => ({ kind: 'archive', id: item.id, label: `${item.label} archive` })));
  }
  if (request.kind === 'activity_list') {
    const from = request.from ? Date.parse(request.from) : null;
    const to = request.to ? Date.parse(request.to) : null;
    if (request.from && !Number.isFinite(from) || request.to && !Number.isFinite(to)
      || from !== null && to !== null && (to <= from || to - from > 366 * 86_400_000)) {
      return missing('Choose a valid date range of at most one year.');
    }
    const scope = request.scope === 'all' ? 'all' : 'academic';
    const after = database.getPaCatchupPosition(accountId, scope);
    const listed = database.listPaActivityPage(accountId, after, page, {
      ...(from !== null ? { from: new Date(from).toISOString() } : {}),
      ...(to !== null ? { to: new Date(to).toISOString() } : {}), query,
    });
    return result({ ...listed, scope, lastReadAt: after,
      items: listed.items.map(({ id, entityType, entityId, title, kind, observedAt }) =>
        ({ id, entityType, entityId, title, kind, observedAt })) });
  }
  const semester = database.listSemesters(accountId).find((item) => item.id === request.id && item.status === 'closed');
  const archive = semester ? database.getSemesterArchive(accountId, semester.id) : null;
  return archive ? result({ id: semester!.id, label: semester!.label, closedAt: semester!.closedAt,
    page, courses: pageOf(archive.courses.map((course) => ({ courseCode: course.courseCode,
      name: course.courseName })), page),
    planner: pageOf(archive.plannerItems.map((item) => ({ title: item.title, status: item.status,
      dueDate: item.dueDate })), page),
    exams: pageOf(archive.exams.records.map((exam) => ({ courseCode: exam.courseCode,
      examDate: exam.examDate, startTime: exam.startTime })), page) },
  [{ kind: 'archive', id: semester!.id, label: `${semester!.label} archive` }]) : missing();
}

const MAX_CHAT_TURN_CHARS = 1_000;

export function buildPaContext(database: DatabaseService, accountId: string, chatId: string | null, page: PaPage, question = ''): PaContextPacket {
  const account = database.getPrivateAccount(accountId);
  if (!account || database.getSelectedAccountId() !== accountId || (chatId && !database.getPaChat(accountId, chatId))) {
    throw new Error('The selected Tendo AI chat is unavailable.');
  }
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const allPlanner = database.listPlannerItems(accountId);
  const allMarks = database.listGradeCourses(accountId);
  const allExams = database.getExamTimetable(accountId).records;
  const allSessions = database.listSessions(accountId);
  const activePlanner = allPlanner
    .filter((item) => item.status !== 'submitted' && item.status !== 'graded');
  const normalizedQuestion = question.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const namedMatches = normalizedQuestion ? allPlanner.filter((item) => {
    const title = item.title.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const code = item.courseCode?.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return title.length >= 4 && normalizedQuestion.includes(title)
      || Boolean(code && code.length >= 4 && normalizedQuestion.includes(code));
  }).slice(0, 4) : [];
  const general = [...activePlanner.filter((item) => item.dueDate < today).slice(-4),
    ...activePlanner.filter((item) => item.dueDate >= today).slice(0, 8)];
  const planner = [...namedMatches, ...general.filter((item) => !namedMatches.some((match) => match.id === item.id))]
    .slice(0, 12)
    .map((item) => ({ id: item.id, title: item.title.slice(0, 160), courseCode: item.courseCode,
      dueDate: item.dueDate, dueTime: item.dueTime, status: item.status, priority: item.priority }));
  const exams = allExams.slice(0, 8).map((exam) => ({
    id: exam.id, courseCode: exam.courseCode, courseName: exam.courseName.slice(0, 120),
    examDate: exam.examDate, startTime: exam.startTime, venue: exam.venue, seatingRange: exam.seatingRange,
  }));
  const courses = database.listCourses(accountId).slice(0, 16).map((course) => ({ courseCode: course.courseCode, courseName: course.courseName }));
  const classes = allSessions.filter((session) => {
    const startsAt = new Date(session.startsAt).valueOf();
    return Number.isFinite(startsAt) && startsAt >= Date.now() - 86_400_000 && startsAt <= Date.now() + 14 * 86_400_000;
  }).slice(0, 24).map((session) => ({ id: session.id, courseCode: session.courseCode,
    courseName: session.courseName.slice(0, 120), startsAt: session.startsAt, endsAt: session.endsAt,
    venue: session.venue.slice(0, 120), status: session.status }));
  const attendance = (database.getDashboard(accountId)?.courses ?? []).slice(0, 16)
    .map((course) => ({ courseCode: course.courseCode, courseName: course.courseName.slice(0, 120), rate: course.rate }));
  const includeMarks = page === 'marks' || /\b(?:marks?|gradings?|grades?|scores?|cgpa|gpa|course plans?|coursework|assessment|expected final)\b/i.test(question);
  const marks = includeMarks ? allMarks.slice(0, 16).map((course) => ({
    id: course.id, courseCode: course.courseCode, courseName: course.courseName.slice(0, 120),
    creditHours: course.creditHours, targetPercent: course.targetPercent,
    projectedFinalPercent: course.projectedFinalPercent, finalExamWeight: course.finalExamWeight,
    components: course.components.map((component) => ({ name: component.name, weight: component.weight,
      score: component.score, expectedScore: component.expectedScore ?? null })),
  })) : [];
  const calendars = database.getPaGoogleConnection(accountId)
    ? database.listPaGoogleCalendars(accountId).filter((calendar) => calendar.selected)
      .map((calendar) => ({ id: calendar.id, name: calendar.name, writable: ['owner', 'writer'].includes(calendar.accessRole) }))
    : [];
  const selectedCalendars = new Set(calendars.map((calendar) => calendar.id));
  const calendarEvents = database.listPaGoogleEvents(accountId,
    new Date(Date.now() - 86_400_000).toISOString(), new Date(Date.now() + 14 * 86_400_000).toISOString())
    .filter((event) => selectedCalendars.has(event.calendarId)).slice(0, 32)
    .map((event) => ({ id: event.id, calendarId: event.calendarId, summary: event.summary.slice(0, 160),
      description: event.description?.slice(0, 400) ?? null,
      startsAt: event.startsAt, endsAt: event.endsAt, location: event.location?.slice(0, 120) ?? null,
      transparency: event.transparency ?? null }));
  const memories = paMemoryContext(database, accountId);
  const followUps = database.listPaFollowUps(accountId, /follow.?up|remind/i.test(question) ? 40 : 12)
    .filter((item) => item.state !== 'dismissed').map((item) => ({ id: item.id,
      text: item.text.slice(0, 300), condition: item.condition, dueAt: item.dueAt,
      courseCode: item.courseCode, state: item.state, readAt: item.readAt }));
  const catchupLastReadAt = database.getPaCatchupPosition(accountId);
  const changes = database.listPaActivity(accountId, catchupLastReadAt, 40).map((activity) => ({
    id: activity.id, entityType: activity.entityType, entityId: activity.entityId,
    title: activity.title, kind: activity.kind, observedAt: activity.observedAt,
  }));
  const recentChat = (chatId ? database.listPaMessages(accountId, chatId) : []).slice(-8).map((turn) => ({
    role: turn.role, text: turn.text.slice(0, MAX_CHAT_TURN_CHARS),
  }));
  const recall = buildPaChatRecall(database, accountId, chatId, question);
  const archivedSemesters = /\b(?:last|previous|old|closed|past)\s+(?:semester|term)\b|earlier semester|back when/i.test(question)
    ? database.listSemesters(accountId).filter((semester) => semester.status === 'closed').slice(0, 2).flatMap((semester) => {
      const archive = database.getSemesterArchive(accountId, semester.id);
      return archive ? [{ id: semester.id, label: semester.label, closedAt: semester.closedAt,
        courses: archive.courses.slice(0, 16).map((course) => `${course.courseCode} ${course.courseName ?? ''}`.trim()),
        planner: archive.plannerItems.slice(0, 20).map((item) => `${item.title} · ${item.status} · ${item.dueDate}`),
        exams: archive.exams.records.slice(0, 12).map((exam) => `${exam.courseCode} · ${exam.examDate} ${exam.startTime}`) }] : [];
    }) : [];
  return {
    observedAt: new Date().toISOString(), timeZone: 'Asia/Kuala_Lumpur', page,
    profile: { label: account.label }, planner, exams, courses, classes, attendance, marks, calendarEvents, calendars,
    calendarLastSyncedAt: database.getPaGoogleConnection(accountId) ? database.getPaGoogleLastSyncedAt(accountId) : null, changes,
    catchupLastReadAt, memories, followUps, recentChat, archivedSemesters,
    chatActions: recall.chatActions, relevantPastRequests: recall.relevantPastRequests,
    availableData: { plannerItems: allPlanner.length, marksPlans: allMarks.length, exams: allExams.length,
      classes: allSessions.length, selectedCalendars: calendars.length,
      closedSemesters: database.listSemesters(accountId).filter((semester) => semester.status === 'closed').length },
  };
}

export function buildPaRequestedWindow(database: DatabaseService, accountId: string,
  context: PaContextPacket, days: number, calendarAvailable: boolean): PaContextPacket['requestedWindow'] {
  if (!Number.isInteger(days) || days < 1 || days > 90) return undefined;
  const from = new Date().toISOString();
  const to = new Date(Date.now() + days * 86_400_000).toISOString();
  const malaysiaDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
    year: 'numeric', month: '2-digit', day: '2-digit' });
  const firstDay = malaysiaDay.format(new Date(from));
  const lastDay = malaysiaDay.format(new Date(to));
  const requiredKinds: NonNullable<PaContextPacket['requestedWindow']>['requiredKinds'] = [];
  const includedPlanner = new Set(context.planner.map((item) => item.id));
  if (database.listPlannerItems(accountId).some((item) => !['submitted', 'graded'].includes(item.status)
    && item.dueDate >= firstDay && item.dueDate <= lastDay && !includedPlanner.has(item.id))) {
    requiredKinds.push('planner_list');
  }
  const includedExams = new Set(context.exams.map((item) => item.id));
  if (database.getExamTimetable(accountId).records.some((item) => item.examDate >= firstDay
    && item.examDate <= lastDay && !includedExams.has(item.id))) requiredKinds.push('exam_list');
  const includedClasses = new Set(context.classes.map((item) => item.id));
  if (database.listSessions(accountId).some((item) => Date.parse(item.startsAt) >= Date.parse(from)
    && Date.parse(item.startsAt) <= Date.parse(to) && !includedClasses.has(item.id))) {
    requiredKinds.push('class_list');
  }
  if (calendarAvailable && context.calendars.length) {
    const selected = new Set(context.calendars.map((calendar) => calendar.id));
    const includedEvents = new Set(context.calendarEvents.map((event) => `${event.calendarId}\0${event.id}`));
    if (database.listPaGoogleEvents(accountId, from, to).some((event) => selected.has(event.calendarId)
      && !includedEvents.has(`${event.calendarId}\0${event.id}`))) requiredKinds.push('calendar_list');
  }
  return requiredKinds.length ? { from, to, days, requiredKinds } : undefined;
}
