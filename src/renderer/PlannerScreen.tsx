import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react';
import type { ClassSession, CourseCatalogEntry, ExamRecord, ExamTimetable, PlannerAttachmentReference, PlannerItem, PlannerPriority, PlannerStatus, PlannerType, ReminderRule } from '../shared/contracts';
import { demoPlannerItems, demoPlannerSessions } from './demo';
import { SessionDetailDialog } from './MonitoringSection';
import { CoursePickerField } from './CoursePickerField';
import { ConfirmationDialog } from './ConfirmationDialog';
import { useToast } from './ToastProvider';
import { ReminderRuleEditor } from './ReminderRuleEditor';
import { ExamDetailDialog, OfficialExamDetailsBlock, OfficialExamsSection } from './OfficialExamsSection';
import { DEFAULT_PLANNER_REMINDERS, NEW_PLANNER_REMINDERS } from '../shared/reminder-preferences';
import { officialExamSnapshot } from '../shared/exam-link';
import { Dialog } from './Dialog';
import { FormSection } from './FormSection';
import { PageGuide } from './PageGuide';
import { SelectField } from './SelectField';
import { CalendarIcon, ClockIcon } from './UiIcons';
import {
  MALAYSIA_TIMEZONE,
  addDays,
  dateFromKey,
  daysBetween,
  malaysiaDateKey,
  mondayOf,
  semesterWeekFor,
  semesterWindowFor,
  type SemesterWindow,
} from './academic-calendar';

type PlannerView = 'list' | 'calendar' | 'timetable' | 'timeline';
type PlannerStatusFilter = 'all' | PlannerStatus;
const plannerStatusFilters: PlannerStatusFilter[] = ['all', 'planned', 'started', 'submitted', 'graded'];
type CalendarSource = 'planner' | 'timetable' | 'exam' | 'google';

interface CalendarEntry {
  id: string;
  source: CalendarSource;
  date: string;
  time: string | null;
  sortMinutes: number;
  title: string;
  courseCode: string | null;
  classType?: ClassSession['classType'];
  plannerItem?: PlannerItem;
  session?: ClassSession;
  exam?: ExamRecord;
}

const TIMETABLE_START_HOUR = 8;
const TIMETABLE_END_HOUR = 22;
const TIMETABLE_HOUR_HEIGHT = 68;
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const typeLabels: Record<PlannerType, string> = {
  assignment: 'Assignment', midterm: 'Midterm', practical_test: 'Practical test',
  presentation: 'Presentation', fyp: 'FYP', final_exam: 'Final exam', study_session: 'Study session', special: 'Special activity',
};

const statusLabels: Record<PlannerStatus, string> = {
  planned: 'Planned', started: 'Started', submitted: 'Submitted', graded: 'Graded',
};
const statusLabelFor = (item: PlannerItem, status: PlannerStatus) =>
  item.type === 'study_session' && status === 'submitted' ? 'Done' : statusLabels[status];

function isActivePlannerStatus(status: PlannerStatus): boolean {
  return status === 'planned' || status === 'started';
}

function monthShift(value: string, amount: number): string {
  const [year, month] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + amount, 1, 12));
  return date.toISOString().slice(0, 7);
}

function monthDays(value: string): string[] {
  const first = `${value}-01`;
  const start = addDays(first, -((dateFromKey(first).getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

function lastDayOfMonth(value: string): string {
  return addDays(`${monthShift(value, 1)}-01`, -1);
}

function timeFromIso(value: string): string {
  return new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}

function minutesFromIso(value: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: MALAYSIA_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const hours = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  const minutes = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  return hours * 60 + minutes;
}

function minutesFromTime(value: string | null): number {
  if (!value) return -1;
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function displayClock(value: string | null): string | null {
  if (!value) return null;
  return new Intl.DateTimeFormat('en-MY', { hour: 'numeric', minute: '2-digit', timeZone: MALAYSIA_TIMEZONE }).format(new Date(`2026-01-01T${value}:00+08:00`));
}

function dueLabel(item: PlannerItem): string {
  const date = new Date(`${item.dueDate}T${item.dueTime ?? '23:59'}:00+08:00`);
  return new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, weekday: 'short', day: 'numeric', month: 'short', ...(item.dueTime ? { hour: 'numeric', minute: '2-digit' } : {}) }).format(date);
}

function fullDueLabel(item: PlannerItem): string {
  const date = new Date(`${item.dueDate}T${item.dueTime ?? '23:59'}:00+08:00`);
  return new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', ...(item.dueTime ? { hour: 'numeric', minute: '2-digit' } : {}) }).format(date);
}

function plannerDueAt(item: PlannerItem): number {
  return new Date(`${item.dueDate}T${item.dueTime ?? '23:59'}:00+08:00`).valueOf();
}

function daysLeft(item: PlannerItem): number {
  return Math.ceil((plannerDueAt(item) - Date.now()) / 86_400_000);
}

function timeUnit(value: number, unit: 'day' | 'hour' | 'minute', suffix: 'left' | 'overdue' = 'left'): string {
  return `${value} ${unit}${value === 1 ? '' : 's'} ${suffix}`;
}

export function plannerDueState(item: PlannerItem, now = Date.now()): string {
  const remaining = plannerDueAt(item) - now;

  if (remaining <= 0) {
    const overdueDays = Math.abs(Math.ceil(remaining / 86_400_000));
    return overdueDays === 0 ? 'Due today' : timeUnit(overdueDays, 'day', 'overdue');
  }

  if (remaining < 3_600_000) {
    return timeUnit(Math.max(1, Math.ceil(remaining / 60_000)), 'minute');
  }

  if (remaining < 86_400_000) {
    return timeUnit(Math.floor(remaining / 3_600_000), 'hour');
  }

  return timeUnit(Math.floor(remaining / 86_400_000), 'day');
}

function countdownClock(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(Math.abs(milliseconds) / 1_000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return `${days}:${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function semesterMonthWeekRange(month: string, semester: SemesterWindow | null): [number, number] | null {
  if (!semester) return null;
  const monthStart = `${month}-01`;
  const monthEnd = lastDayOfMonth(month);
  const semesterEnd = addDays(semester.startsOn, semester.weekCount * 7 - 1);
  const overlapStart = monthStart > semester.startsOn ? monthStart : semester.startsOn;
  const overlapEnd = monthEnd < semesterEnd ? monthEnd : semesterEnd;
  if (overlapStart > overlapEnd) return null;
  const firstWeek = semesterWeekFor(overlapStart, semester);
  const lastWeek = semesterWeekFor(overlapEnd, semester);
  return firstWeek && lastWeek ? [firstWeek, lastWeek] : null;
}

function calendarEntries(items: PlannerItem[], sessions: ClassSession[], exams: ExamRecord[] = []): CalendarEntry[] {
  const examsById = new Map(exams.map((exam) => [exam.id, exam]));
  const linkedExamIds = new Set(items.flatMap((item) => item.officialExamLink ? [item.officialExamLink.examId] : []));
  return [
    ...items.map((item) => {
      const exam = item.officialExamLink ? examsById.get(item.officialExamLink.examId) : undefined;
      return { id: `planner-${item.id}`, source: exam ? 'exam' as const : 'planner' as const, date: item.dueDate, time: displayClock(item.dueTime), sortMinutes: minutesFromTime(item.dueTime), title: item.title, courseCode: item.courseCode, plannerItem: item, exam };
    }),
    ...sessions.map((session) => ({ id: `timetable-${session.id}`, source: 'timetable' as const, date: malaysiaDateKey(session.startsAt), time: timeFromIso(session.startsAt), sortMinutes: minutesFromIso(session.startsAt), title: session.courseName, courseCode: session.courseCode, classType: session.classType, session })),
    ...exams.filter((exam) => !linkedExamIds.has(exam.id)).map((exam) => ({ id: `exam-${exam.id}`, source: 'exam' as const, date: exam.examDate, time: displayClock(exam.startTime), sortMinutes: minutesFromTime(exam.startTime), title: exam.courseName, courseCode: exam.courseCode, exam })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.sortMinutes - b.sortMinutes || a.title.localeCompare(b.title));
}

function catalogFromPlanner(items: PlannerItem[], sessions: ClassSession[]): CourseCatalogEntry[] {
  const courses = new Map<string, { name: string | null; classTypes: Set<ClassSession['classType']>; taskCount: number; tarumt: boolean; manual: boolean }>();
  sessions.forEach((session) => {
    const courseCode = session.courseCode.trim().toUpperCase();
    const current = courses.get(courseCode) ?? { name: null, classTypes: new Set(), taskCount: 0, tarumt: false, manual: false };
    current.name = session.courseName || current.name;
    if (session.classType !== 'other') current.classTypes.add(session.classType);
    if (session.statusSource === 'manual') current.manual = true; else current.tarumt = true;
    courses.set(courseCode, current);
  });
  items.forEach((item) => {
    if (!item.courseCode) return;
    const courseCode = item.courseCode.trim().toUpperCase();
    const current = courses.get(courseCode) ?? { name: null, classTypes: new Set(), taskCount: 0, tarumt: false, manual: false };
    current.taskCount += 1;
    current.manual = true;
    courses.set(courseCode, current);
  });
  return [...courses.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([courseCode, course]) => ({
    courseCode,
    courseName: course.name,
    classTypes: [...course.classTypes],
    taskCount: course.taskCount,
    pinned: true,
    source: course.tarumt && course.manual ? 'mixed' : course.tarumt ? 'tarumt' : 'manual',
    updatedAt: new Date().toISOString(),
  }));
}

export function PlannerScreen({ accountId, demo, attendanceRevision, profileRevision = 0, openItemId = null, openExamId = null, onNotificationItemOpened }: {
  accountId: string;
  demo: boolean;
  attendanceRevision?: string;
  profileRevision?: number;
  openItemId?: string | null;
  openExamId?: string | null;
  onNotificationItemOpened?: () => void;
}) {
  const showToast = useToast();
  const [items, setItems] = useState<PlannerItem[]>(demo ? demoPlannerItems : []);
  const [sessions, setSessions] = useState<ClassSession[]>(demo ? demoPlannerSessions : []);
  const [exams, setExams] = useState<ExamTimetable | null>(null);
  const [examLoading, setExamLoading] = useState(false);
  const [selectedExam, setSelectedExam] = useState<ExamRecord | null>(null);
  const [storedCourses, setStoredCourses] = useState<CourseCatalogEntry[]>([]);
  const [view, setView] = useState<PlannerView>('list');
  const [statusFilter, setStatusFilter] = useState<PlannerStatusFilter>('all');
  const [editing, setEditing] = useState<PlannerItem | null>(null);
  const [viewingItem, setViewingItem] = useState<PlannerItem | null>(null);
  const [confirmingRemoval, setConfirmingRemoval] = useState<PlannerItem | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [attachments, setAttachments] = useState<string[]>([]);
  const [remoteAttachments, setRemoteAttachments] = useState<PlannerAttachmentReference[]>([]);
  const [remindersEnabled, setRemindersEnabled] = useState(true);
  const [reminders, setReminders] = useState<ReminderRule[]>(NEW_PLANNER_REMINDERS);
  const [notificationText, setNotificationText] = useState('');
  const [trackingExam, setTrackingExam] = useState(false);
  const [selectedSession, setSelectedSession] = useState<ClassSession | null>(null);
  const [selectedWeek, setSelectedWeek] = useState(() => mondayOf(malaysiaDateKey(new Date())));
  const [calendarMonth, setCalendarMonth] = useState(() => malaysiaDateKey(new Date()).slice(0, 7));
  const [deadlineNow, setDeadlineNow] = useState(() => Date.now());
  const [deadlineDeskItemId, setDeadlineDeskItemId] = useState<string | null>(null);
  const [timetableLoading, setTimetableLoading] = useState(!demo);
  const [timetableMessage, setTimetableMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dueDateError, setDueDateError] = useState<string | null>(null);

  useEffect(() => {
    if (demo) {
      setItems(demoPlannerItems);
      setSessions(demoPlannerSessions);
      setTimetableLoading(false);
      return;
    }
    let active = true;
    void Promise.all([window.tendo.listPlannerItems(accountId), window.tendo.getMonitoring(accountId, true), window.tendo.listCourses(accountId)]).then(([plannerResult, monitoringResult, courseResult]) => {
      if (!active) return;
      if (plannerResult.ok) setItems(plannerResult.data); else setError(plannerResult.message);
      if (monitoringResult.ok) {
        setSessions(monitoringResult.data.sessions);
        setTimetableMessage(monitoringResult.data.message ?? null);
      } else setError(monitoringResult.message);
      if (courseResult.ok) setStoredCourses(courseResult.data); else setError(courseResult.message);
      setTimetableLoading(false);
    });
    return () => { active = false; };
  }, [accountId, attendanceRevision, demo]);

  useEffect(() => {
    if (demo) return;
    let active = true;
    setExamLoading(true);
    void window.tendo.getExamTimetable(accountId, true).then(async (result) => {
      if (!active) return;
      setExamLoading(false);
      if (result.ok) {
        setExams(result.data);
        const plannerResult = await window.tendo.listPlannerItems(accountId);
        if (active && plannerResult.ok) setItems(plannerResult.data);
      }
    });
    return () => { active = false; };
  }, [accountId, demo]);

  useEffect(() => {
    if (demo || profileRevision === 0) return;
    let active = true;
    void Promise.all([window.tendo.getExamTimetable(accountId), window.tendo.listPlannerItems(accountId)]).then(([examResult, plannerResult]) => {
      if (!active) return;
      if (examResult.ok) setExams(examResult.data);
      if (plannerResult.ok) setItems(plannerResult.data);
    });
    return () => { active = false; };
  }, [accountId, demo, profileRevision]);

  useEffect(() => {
    const timer = window.setInterval(() => setDeadlineNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!selectedSession) return;
    const refreshed = sessions.find((session) => session.id === selectedSession.id);
    if (refreshed && refreshed !== selectedSession) setSelectedSession(refreshed);
  }, [selectedSession, sessions]);

  useEffect(() => {
    if (sessions.length === 0) return;
    const hasSelectedWeek = sessions.some((session) => mondayOf(malaysiaDateKey(session.startsAt)) === selectedWeek);
    if (!hasSelectedWeek) setSelectedWeek(mondayOf(malaysiaDateKey(sessions[0].startsAt)));
  }, [sessions, selectedWeek]);

  useEffect(() => {
    if (!openItemId) return;
    const item = items.find((candidate) => candidate.id === openItemId);
    if (!item) return;
    setViewingItem(item);
    onNotificationItemOpened?.();
  }, [items, onNotificationItemOpened, openItemId]);

  useEffect(() => {
    if (!openExamId) return;
    if (openExamId === '__overview__') {
      setView('timetable');
      onNotificationItemOpened?.();
      return;
    }
    const record = exams?.records.find((candidate) => candidate.id === openExamId);
    if (!record) return;
    setView('timetable');
    setSelectedExam(record);
    onNotificationItemOpened?.();
  }, [exams, onNotificationItemOpened, openExamId]);

  const semester = useMemo(() => semesterWindowFor(sessions, demo), [sessions, demo]);
  const courseOptions = useMemo(() => demo ? catalogFromPlanner(items, sessions) : storedCourses, [demo, items, sessions, storedCourses]);
  const allCalendarEntries = useMemo(() => calendarEntries(items, sessions, exams?.records), [items, sessions, exams]);
  const trackedExamIds = useMemo(() => new Set(items.flatMap((item) => item.officialExamLink ? [item.officialExamLink.examId] : [])), [items]);
  const selectedExamLinkedItem = selectedExam ? items.find((item) => item.officialExamLink?.examId === selectedExam.id) ?? null : null;
  const selectedExamLinkCandidates = selectedExam ? items.filter((item) => item.type === 'final_exam'
    && !item.officialExamLink && item.courseCode?.trim().toUpperCase() === selectedExam.courseCode.trim().toUpperCase()) : [];
  const sortedItems = useMemo(() => [...items].sort((a, b) => `${a.dueDate}${a.dueTime ?? ''}`.localeCompare(`${b.dueDate}${b.dueTime ?? ''}`)), [items]);
  const deadlineDeskItems = useMemo(() => {
    const pinnedItems = items
      .filter((item) => isActivePlannerStatus(item.status) && Boolean(item.pinnedAt))
      .sort((left, right) => (left.pinnedAt ?? '').localeCompare(right.pinnedAt ?? ''))
      .slice(0, 3);
    if (pinnedItems.length > 0) return pinnedItems;
    const closestActiveItem = items
      .filter((item) => isActivePlannerStatus(item.status))
      .sort((a, b) => Math.abs(plannerDueAt(a) - deadlineNow) - Math.abs(plannerDueAt(b) - deadlineNow) || plannerDueAt(a) - plannerDueAt(b))[0];
    return closestActiveItem ? [closestActiveItem] : [];
  }, [deadlineNow, items]);
  const deadlineDeskIndex = deadlineDeskItems.findIndex((item) => item.id === deadlineDeskItemId);
  const deadlineDeskItem = deadlineDeskItems[deadlineDeskIndex >= 0 ? deadlineDeskIndex : 0] ?? null;
  const activeItems = useMemo(() => sortedItems.filter((item) => isActivePlannerStatus(item.status)), [sortedItems]);
  const filteredItems = useMemo(() => statusFilter === 'all' ? activeItems : sortedItems.filter((item) => item.status === statusFilter), [activeItems, sortedItems, statusFilter]);
  const statusCounts = useMemo(() => ({
    all: items.filter((item) => item.status === 'planned' || item.status === 'started').length,
    planned: items.filter((item) => item.status === 'planned').length,
    started: items.filter((item) => item.status === 'started').length,
    submitted: items.filter((item) => item.status === 'submitted').length,
    graded: items.filter((item) => item.status === 'graded').length,
  }), [items]);

  useEffect(() => {
    if (deadlineDeskItems.length === 0) {
      if (deadlineDeskItemId !== null) setDeadlineDeskItemId(null);
      return;
    }
    if (!deadlineDeskItems.some((item) => item.id === deadlineDeskItemId)) setDeadlineDeskItemId(deadlineDeskItems[0].id);
  }, [deadlineDeskItemId, deadlineDeskItems]);
  function openEditor(item?: PlannerItem) {
    setViewingItem(null);
    setEditing(item ?? null);
    setAttachments(item?.attachmentPaths ?? []);
    setRemoteAttachments(item?.attachmentReferences?.filter((reference) => !reference.accessible) ?? []);
    setRemindersEnabled(item?.remindersEnabled !== false);
    setReminders(item?.reminders ? structuredClone(item.reminders)
      : item ? DEFAULT_PLANNER_REMINDERS.map((rule) => ({ ...rule, atTime: rule.unit === 'days' || rule.unit === 'weeks' ? item.dueTime ?? '23:59' : null }))
        : structuredClone(NEW_PLANNER_REMINDERS));
    setNotificationText(item?.notificationText ?? '');
    setDueDateError(null);
    setFormOpen(true);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const dueDate = String(form.get('dueDate'));
    if (!dueDate) {
      setDueDateError('Choose a due date from the semester map.');
      return;
    }
    setDueDateError(null);
    const now = new Date().toISOString();
    const status = String(form.get('status')) as PlannerStatus;
    const item: PlannerItem = {
      id: editing?.id ?? crypto.randomUUID(), accountId,
      type: String(form.get('type')) as PlannerType, title: String(form.get('title')).trim(),
      courseCode: String(form.get('courseCode')).trim().toUpperCase() || null, dueDate,
      dueTime: String(form.get('dueTime')) || null, priority: String(form.get('priority')) as PlannerPriority,
      status, notes: String(form.get('notes')).trim(),
      link: String(form.get('link')).trim() || null, submissionUrl: String(form.get('submissionUrl')).trim() || null,
      attachmentPaths: attachments, attachmentReferences: remoteAttachments, pinnedAt: isActivePlannerStatus(status) ? editing?.pinnedAt ?? null : null, createdAt: editing?.createdAt ?? now, updatedAt: now,
      remindersEnabled, reminders, notificationText: notificationText.trim() || null,
      officialExamLink: editing?.officialExamLink,
      revisionForPlannerItemId: editing?.revisionForPlannerItemId ?? null,
      scheduleLink: editing?.scheduleLink ?? null,
      studyDurationMinutes: editing?.type === 'study_session'
        ? Number(form.get('studyDurationMinutes') || editing.studyDurationMinutes || 60) : null,
    };
    if (demo) setItems((current) => [...current.filter((value) => value.id !== item.id), item]);
    else {
      const result = await window.tendo.savePlannerItem(item);
      if (!result.ok) { setError(result.message); return; }
      setItems(result.data);
      const courseResult = await window.tendo.listCourses(accountId);
      if (courseResult.ok) setStoredCourses(courseResult.data);
    }
    setFormOpen(false);
  }

  async function remove(item: PlannerItem): Promise<boolean> {
    if (demo) setItems((current) => current.filter((value) => value.id !== item.id));
    else {
      const result = await window.tendo.removePlannerItem(accountId, item.id);
      if (result.ok) {
        setItems(result.data);
        const courseResult = await window.tendo.listCourses(accountId);
        if (courseResult.ok) setStoredCourses(courseResult.data);
      } else {
        setError(result.message);
        return false;
      }
    }
    return true;
  }

  async function updateStatus(item: PlannerItem, status: PlannerStatus) {
    if (item.status === status) return;
    setError(null);
    const updated = { ...item, status, pinnedAt: isActivePlannerStatus(status) ? item.pinnedAt : null, updatedAt: new Date().toISOString() };
    if (demo) {
      setItems((current) => current.map((value) => value.id === item.id ? updated : value));
      setViewingItem((current) => current?.id === item.id ? updated : current);
      showToast({ message: `Moved to ${statusLabelFor(item, status)}`, kind: 'success', actionLabel: `View ${statusLabelFor(item, status)}`, onAction: () => { setStatusFilter(status); setView('list'); } });
      return;
    }
    const result = await window.tendo.savePlannerItem(updated);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setItems(result.data);
    setViewingItem((current) => current?.id === item.id ? updated : current);
    showToast({ message: `Moved to ${statusLabelFor(item, status)}`, kind: 'success', actionLabel: `View ${statusLabelFor(item, status)}`, onAction: () => { setStatusFilter(status); setView('list'); } });
  }

  async function updatePin(item: PlannerItem) {
    if (!isActivePlannerStatus(item.status)) return;
    const pinning = !item.pinnedAt;
    setError(null);
    const now = new Date().toISOString();
    const updated = { ...item, pinnedAt: pinning ? now : null, updatedAt: now };
    if (demo) {
      setItems((current) => {
        const otherPinnedItems = current
          .filter((value) => value.id !== item.id && isActivePlannerStatus(value.status) && Boolean(value.pinnedAt))
          .sort((left, right) => (left.pinnedAt ?? '').localeCompare(right.pinnedAt ?? ''));
        const evictedId = pinning && otherPinnedItems.length >= 3 ? otherPinnedItems[0].id : null;
        return current.map((value) => value.id === item.id ? updated : value.id === evictedId ? { ...value, pinnedAt: null, updatedAt: now } : value);
      });
      setViewingItem((current) => current?.id === item.id ? updated : current);
      if (pinning) setDeadlineDeskItemId(item.id);
      return;
    }
    const result = await window.tendo.savePlannerItem(updated);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setItems(result.data);
    setViewingItem((current) => current?.id === item.id ? updated : current);
    if (pinning) setDeadlineDeskItemId(item.id);
  }

  async function chooseAttachments() {
    if (demo) { setAttachments((current) => [...current, '/Demo/brief.pdf']); return; }
    const result = await window.tendo.selectPlannerAttachments();
    if (result.ok) setAttachments((current) => [...new Set([...current, ...result.data])]);
  }

  async function openAttachment(path: string): Promise<string | null> {
    if (demo) return 'Demo attachment files are examples and are not stored on this device.';
    const result = await window.tendo.openPlannerAttachment(path);
    return result.ok ? null : result.message;
  }

  async function openExternalUrl(url: string): Promise<string | null> {
    const result = await window.tendo.openExternalUrl(url);
    return result.ok ? null : result.message;
  }

  function openCalendarEntry(entry: CalendarEntry) {
    setSelectedDay(null);
    if (entry.plannerItem) setViewingItem(entry.plannerItem);
    else if (entry.session) setSelectedSession(entry.session);
    else if (entry.exam) setSelectedExam(entry.exam);
  }

  async function refreshExams() {
    if (demo) return;
    setExamLoading(true);
    const result = await window.tendo.getExamTimetable(accountId, true);
    setExamLoading(false);
    if (!result.ok) { setError(result.message); return; }
    setExams(result.data);
    const plannerResult = await window.tendo.listPlannerItems(accountId);
    if (plannerResult.ok) setItems(plannerResult.data);
    showToast({ message: result.data.records.length ? 'Official exam timetable checked.' : 'No official exams released yet.', kind: 'info' });
  }

  async function trackExam(record: ExamRecord, plannerItemId?: string | null) {
    setTrackingExam(true);
    setError(null);
    if (demo) {
      const now = new Date().toISOString();
      const existing = typeof plannerItemId === 'string' ? items.find((item) => item.id === plannerItemId) : null;
      const alreadyLinked = items.find((item) => item.officialExamLink?.examId === record.id);
      const linked: PlannerItem = {
        ...(existing ?? {
          id: crypto.randomUUID(), accountId, type: 'final_exam' as const, title: `${record.courseName} final exam`,
          priority: 'none' as const, status: 'planned' as const, notes: '', link: null, submissionUrl: null,
          attachmentPaths: [], remindersEnabled: true, reminders: structuredClone(NEW_PLANNER_REMINDERS), notificationText: null,
          pinnedAt: null, createdAt: now,
        }),
        courseCode: record.courseCode, dueDate: record.examDate, dueTime: record.startTime, updatedAt: now,
        officialExamLink: { examId: record.id, linkedAt: now, lastKnownDetails: officialExamSnapshot(record) },
      };
      setItems((current) => [...current.filter((item) => item.id !== linked.id && item.id !== alreadyLinked?.id), linked]);
      setSelectedExam(null);
      setViewingItem(linked);
      setTrackingExam(false);
      return;
    }
    const result = await window.tendo.trackExamInPlanner(accountId, record.id, plannerItemId);
    setTrackingExam(false);
    if (!result.ok) { setError(result.message); showToast({ message: result.message, kind: 'error' }); return; }
    setItems(result.data);
    const linked = result.data.find((item) => item.officialExamLink?.examId === record.id);
    setSelectedExam(null);
    if (linked) setViewingItem(linked);
    showToast({ message: typeof plannerItemId === 'string' ? 'Exam details merged into the existing Planner item.' : 'Official exam added to Planner.', kind: 'success' });
  }

  function navigateStatusFilters(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const offset = event.key === 'ArrowRight' ? 1 : -1;
    const nextIndex = (index + offset + plannerStatusFilters.length) % plannerStatusFilters.length;
    const nextFilter = plannerStatusFilters[nextIndex];
    setStatusFilter(nextFilter);
    const tabs = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs?.[nextIndex]?.focus();
  }

  return (
    <section className="workspace-screen planner-screen">
      <div className="workspace-hero">
        <div><span className="eyebrow">Deadline desk</span><h1>Planner</h1><p>Deadlines and class time, on the same academic desk.</p></div>
        <div className="workspace-hero-actions"><PageGuide page="planner" /><button className="primary-button" onClick={() => openEditor()}>＋ Add item</button></div>
      </div>
      <DeadlineDesk
        item={deadlineDeskItem}
        now={deadlineNow}
        index={deadlineDeskIndex >= 0 ? deadlineDeskIndex : 0}
        count={deadlineDeskItems.length}
        onView={() => deadlineDeskItem && setViewingItem(deadlineDeskItem)}
        onNext={() => {
          if (deadlineDeskItems.length < 2) return;
          const currentIndex = deadlineDeskIndex >= 0 ? deadlineDeskIndex : 0;
          setDeadlineDeskItemId(deadlineDeskItems[(currentIndex + 1) % deadlineDeskItems.length].id);
        }}
      />
      <div className="workspace-toolbar">
        <div className="planner-view-switcher" aria-label="Planner view">{(['list', 'calendar', 'timetable', 'timeline'] as PlannerView[]).map((item) => <button type="button" aria-pressed={view === item} key={item} className={view === item ? 'active' : ''} onClick={() => setView(item)}>{item}</button>)}</div>
        <span>{items.length} planner items · {sessions.length} timetable sessions · {statusCounts.graded} graded</span>
      </div>
      {(view === 'list' || view === 'timeline') && <div className="planner-filter-bar">
        <div className="planner-filter-tabs" role="tablist" aria-label="Filter planner items by status">
          {plannerStatusFilters.map((filter, index) => <button type="button" role="tab" aria-selected={statusFilter === filter} aria-label={`${filter === 'all' ? 'All' : statusLabels[filter]} planner items (${statusCounts[filter]})`} tabIndex={statusFilter === filter ? 0 : -1} className={statusFilter === filter ? 'active' : ''} key={filter} onClick={() => setStatusFilter(filter)} onKeyDown={(event) => navigateStatusFilters(event, index)}><span>{filter === 'all' ? 'All' : statusLabels[filter]}</span><b>{statusCounts[filter]}</b></button>)}
        </div>
      </div>}
      {error && <div className="inline-error" role="alert">{error}</div>}
      {view === 'list' && (filteredItems.length === 0 ? (items.length === 0 ? <PlannerEmpty onAdd={() => openEditor()} /> : <PlannerFilterEmpty filter={statusFilter} onClear={() => setStatusFilter('all')} />) : <div className="planner-list">{filteredItems.map((item) => <PlannerCard key={item.id} item={item} linkedExamTitle={items.find((candidate) => candidate.id === item.revisionForPlannerItemId)?.title ?? null} onView={() => setViewingItem(item)} onStatus={(status) => void updateStatus(item, status)} onPin={() => void updatePin(item)} />)}</div>)}
      {view === 'timeline' && (filteredItems.length === 0 ? (items.length === 0 ? <PlannerEmpty onAdd={() => openEditor()} /> : <PlannerFilterEmpty filter={statusFilter} onClear={() => setStatusFilter('all')} />) : <DeadlineTimeline items={filteredItems} semester={semester} onView={setViewingItem} onStatus={(item, status) => void updateStatus(item, status)} onPin={(item) => void updatePin(item)} />)}
      {view === 'calendar' && <CalendarViewer month={calendarMonth} entries={allCalendarEntries} semester={semester} onMonth={setCalendarMonth} onEntry={openCalendarEntry} onMore={setSelectedDay} />}
      {view === 'timetable' && <>
        {(exams?.records.length ?? 0) > 0 && <OfficialExamsSection accountId={accountId} demo={demo} timetable={exams} loading={examLoading} trackedExamIds={trackedExamIds} onRefresh={refreshExams} onSelect={setSelectedExam} />}
        <TimetableViewer sessions={sessions} exams={exams?.records ?? []} semester={semester} selectedWeek={selectedWeek} loading={timetableLoading} message={timetableMessage} onWeek={setSelectedWeek} onSession={setSelectedSession} onExam={setSelectedExam} />
        {(exams?.records.length ?? 0) === 0 && <OfficialExamsSection accountId={accountId} demo={demo} timetable={exams} loading={examLoading} trackedExamIds={trackedExamIds} onRefresh={refreshExams} onSelect={setSelectedExam} />}
      </>}

      {selectedSession && <SessionDetailDialog session={selectedSession} week={semesterWeekFor(malaysiaDateKey(selectedSession.startsAt), semester)} onClose={() => setSelectedSession(null)} />}
      {selectedExam && <ExamDetailDialog record={selectedExam} linkedItem={selectedExamLinkedItem} linkCandidates={selectedExamLinkCandidates} tracking={trackingExam} onTrack={(plannerItemId) => trackExam(selectedExam, plannerItemId)} onOpenLinked={(item) => { setSelectedExam(null); setViewingItem(item); }} onClose={() => setSelectedExam(null)} />}
      {viewingItem && <PlannerDetailDialog item={viewingItem} linkedExamTitle={items.find((candidate) => candidate.id === viewingItem.revisionForPlannerItemId)?.title ?? null} onClose={() => setViewingItem(null)} onEdit={() => openEditor(viewingItem)} onRemove={() => setConfirmingRemoval(viewingItem)} onOpenAttachment={openAttachment} onOpenExternalUrl={openExternalUrl} onStatus={(status) => void updateStatus(viewingItem, status)} onPin={() => void updatePin(viewingItem)} />}
      {confirmingRemoval && <ConfirmationDialog title="Remove planner item?" description={`“${confirmingRemoval.title}” and its locally saved details will be removed from this account. This cannot be undone.`} confirmLabel="Remove item" cancelLabel="Keep item" onClose={() => setConfirmingRemoval(null)} onConfirm={async () => { const removed = await remove(confirmingRemoval); if (removed) setViewingItem(null); return removed; }} />}
      {selectedDay && <DayAgendaDialog day={selectedDay} entries={allCalendarEntries.filter((entry) => entry.date === selectedDay)} semester={semester} onClose={() => setSelectedDay(null)} onEntry={openCalendarEntry} />}
      {formOpen && (
        <Dialog
          as="form"
          className="editor-dialog wide"
          titleId="planner-editor-title"
          descriptionId="planner-editor-description"
          initialFocusSelector="#planner-title"
          onClose={() => setFormOpen(false)}
          onSubmit={save}
          key={editing?.id ?? 'new'}
        >
            <button className="dialog-close" type="button" onClick={() => setFormOpen(false)} aria-label="Close">×</button>
            <span className="eyebrow">Pinned note</span><h2 id="planner-editor-title">{editing ? 'Edit deadline' : 'Add a deadline'}</h2>
            <p className="form-intro" id="planner-editor-description">Add or update the deadline by starting with the task, then choosing when it is due. Supporting details can be added later.</p>
            <div className="guided-form">
              <FormSection step="01" title="Task">
                <div className="form-grid two">
                  <label className="span-two"><span>Title</span><input id="planner-title" name="title" defaultValue={editing?.title} required /></label>
                  {editing?.officialExamLink ? <><input type="hidden" name="type" value="final_exam" /><input type="hidden" name="courseCode" value={editing.courseCode ?? ''} /><div className="form-readonly-field"><span>Type</span><strong>Final exam</strong></div><div className="form-readonly-field"><span>Course</span><strong>{editing.courseCode}</strong></div></>
                    : editing?.revisionForPlannerItemId ? <><input type="hidden" name="type" value="study_session" /><input type="hidden" name="courseCode" value={editing.courseCode ?? ''} /><div className="form-readonly-field"><span>Type</span><strong>Study session</strong></div><div className="form-readonly-field"><span>Linked exam</span><strong>{items.find((candidate) => candidate.id === editing.revisionForPlannerItemId)?.title ?? 'Exam unavailable'}</strong></div></>
                      : <><SelectField label="Type" name="type" defaultValue={editing?.type ?? 'assignment'} options={Object.entries(typeLabels).filter(([value]) => value !== 'study_session').map(([value, label]) => ({ value, label }))} /><CoursePickerField options={courseOptions} defaultValue={editing?.courseCode ?? ''} optional idPrefix="planner" /></>}
                </div>
              </FormSection>
              <FormSection step="02" title="Deadline">
                {editing?.officialExamLink ? <><input type="hidden" name="dueDate" value={editing.dueDate} /><input type="hidden" name="dueTime" value={editing.dueTime ?? ''} /><div className="linked-exam-schedule"><span>Official schedule</span><strong>{fullDueLabel(editing)}</strong><small>TARUMT manages this date and time.</small></div><div className="form-grid two">
                  <SelectField label="Priority" name="priority" defaultValue={editing.priority} options={[{ value: 'none', label: 'No priority' }, { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]} />
                  <SelectField label="Status" name="status" defaultValue={editing.status} options={(Object.entries(statusLabels) as Array<[PlannerStatus, string]>).map(([value, label]) => ({ value, label }))} />
                </div></> : <div className="form-grid two">
                  <AcademicDateField defaultValue={editing?.dueDate ?? ''} entries={allCalendarEntries} semester={semester} error={dueDateError} onValueChange={() => setDueDateError(null)} />
                  <PickerField label="Time" optional name="dueTime" type="time" defaultValue={editing?.dueTime ?? ''} />
                  {editing?.revisionForPlannerItemId && <label><span>Session length (minutes)</span><input name="studyDurationMinutes" type="number" min={15} max={240} step={15} defaultValue={editing.studyDurationMinutes ?? 60} required /></label>}
                  <SelectField label="Priority" name="priority" defaultValue={editing?.priority ?? 'none'} options={[{ value: 'none', label: 'No priority' }, { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]} />
                  <SelectField label="Status" name="status" defaultValue={editing?.status ?? 'planned'} options={(Object.entries(statusLabels) as Array<[PlannerStatus, string]>).filter(([value]) => editing?.type !== 'study_session' || value !== 'graded').map(([value, label]) => ({ value, label: editing?.type === 'study_session' && value === 'submitted' ? 'Done' : label }))} />
                </div>}
              </FormSection>
              <FormSection step="03" title="Notifications" optional>
                <label className="reminder-enable"><input type="checkbox" checked={remindersEnabled} onChange={(event) => setRemindersEnabled(event.target.checked)} /> Desktop reminders for this item</label>
                {remindersEnabled && <ReminderRuleEditor rules={reminders} onChange={setReminders} />}
                <label className="planner-notification-text"><span>Extra notification text <em>optional</em></span><textarea value={notificationText} maxLength={200} rows={2} placeholder="For example: Bring calculator and student ID." onChange={(event) => setNotificationText(event.target.value)} /><small><span>This text may appear on your device lock screen.</span><b>{notificationText.length} / 200</b></small></label>
              </FormSection>
              <FormSection step="04" title="Supporting details" optional>
                {editing?.officialExamLink && <OfficialExamDetailsBlock details={editing.officialExamLink.lastKnownDetails} />}
                <div className="form-grid two">
                  <label className="span-two"><span>Notes</span><textarea name="notes" defaultValue={editing?.notes} rows={3} /></label>
                  <label><span>Reference link</span><input name="link" type="url" defaultValue={editing?.link ?? ''} /></label>
                  <label><span>Submission URL</span><input name="submissionUrl" type="url" defaultValue={editing?.submissionUrl ?? ''} /></label>
                </div>
                <div className="planner-attachment-editor">
                  <div className="attachment-row"><button className="secondary-button compact" type="button" onClick={() => void chooseAttachments()}>Attach files</button><span>{attachments.length + remoteAttachments.length ? `${attachments.length + remoteAttachments.length} attached` : 'No attachments'}</span></div>
                  {attachments.length > 0 && <ul aria-label="Attached files">
                    {attachments.map((attachmentPath, index) => {
                      const file = attachmentPath.split(/[\\/]/).at(-1) ?? attachmentPath;
                      return <li key={attachmentPath}>
                        <span title={attachmentPath}><strong>{file}</strong><small>{attachmentPath}</small></span>
                        <button type="button" onClick={() => setAttachments((current) => current.filter((_, attachmentIndex) => attachmentIndex !== index))} aria-label={`Remove attachment ${file}`}>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5" /></svg>
                          <span>Remove</span>
                        </button>
                      </li>;
                    })}
                  </ul>}
                  {remoteAttachments.length > 0 && <ul aria-label="Attachments from other devices">
                    {remoteAttachments.map((reference) => <li key={reference.id}>
                      <span title={reference.path}><strong>{reference.filename}</strong><small>{reference.path} · from {reference.sourceDeviceLabel}</small></span>
                      <button type="button" onClick={() => setRemoteAttachments((current) => current.filter((item) => item.id !== reference.id))} aria-label={`Remove attachment ${reference.filename}`}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5" /></svg>
                        <span>Remove</span>
                      </button>
                    </li>)}
                  </ul>}
                  <small className="attachment-guidance">Removing an attachment only unlinks it from this planner item. The file stays on your device.</small>
                </div>
              </FormSection>
            </div>
            <footer className="guided-form-footer"><small>Saved to this account’s local planner</small><button className="primary-button" type="submit">Save to planner</button></footer>
        </Dialog>
      )}
    </section>
  );
}

function AcademicDateField({ defaultValue, entries, semester, error, onValueChange }: { defaultValue: string; entries: CalendarEntry[]; semester: SemesterWindow | null; error?: string | null; onValueChange?: (value: string) => void }) {
  const today = malaysiaDateKey(new Date());
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(defaultValue || today);
  const [month, setMonth] = useState((defaultValue || today).slice(0, 7));
  const days = monthDays(month);
  const weekRows = Array.from({ length: 6 }, (_, index) => days.slice(index * 7, index * 7 + 7));
  const selectedEntries = entries.filter((entry) => entry.date === draft);
  const weekRange = semesterMonthWeekRange(month, semester);
  const monthName = new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, month: 'long', year: 'numeric' }).format(dateFromKey(`${month}-01`));
  const monthTitle = weekRange ? `${monthName} · Week ${weekRange[0]}${weekRange[1] === weekRange[0] ? '' : `–${weekRange[1]}`}` : monthName;

  function show() {
    const next = value || today;
    setDraft(next);
    setMonth(next.slice(0, 7));
    setOpen(true);
  }

  const display = value
    ? new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }).format(dateFromKey(value))
    : 'Choose from semester calendar';
  const week = value ? semesterWeekFor(value, semester) : null;
  const errorId = 'planner-due-date-error';

  return (
    <div className="academic-date-field">
      <label><span>Due date</span></label>
      <input type="hidden" name="dueDate" value={value} required />
      <button className={`academic-date-trigger${value ? ' selected' : ''}`} type="button" aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} onClick={show}>
        <span><small>{value ? 'Deadline' : 'Semester map'}</small><strong>{display}</strong>{week && <i>Week {week}</i>}</span><b aria-hidden="true"><CalendarIcon /></b>
      </button>
      {error && <div id={errorId} className="inline-error" role="alert">{error}</div>}
      {open && (
        <Dialog
          className="academic-date-picker"
          backdropClassName="academic-picker-backdrop"
          titleId="academic-date-picker-title"
          descriptionId="academic-date-picker-description"
          initialFocusSelector=".academic-picker-day.selected"
          onClose={() => setOpen(false)}
        >
            <button className="dialog-close" type="button" onClick={() => setOpen(false)} aria-label="Close">×</button>
            <header>
              <div><span className="eyebrow">Semester map</span><h3 id="academic-date-picker-title"><span className="visually-hidden">Choose deadline from academic calendar: </span>{monthTitle}</h3><p id="academic-date-picker-description">See classes, deadlines, and semester weeks before choosing the date.</p></div>
              <div className="date-navigation"><button type="button" aria-label="Previous month" onClick={() => setMonth(monthShift(month, -1))}>←</button><button type="button" onClick={() => { setMonth(today.slice(0, 7)); setDraft(today); }}>Today</button><button type="button" aria-label="Next month" onClick={() => setMonth(monthShift(month, 1))}>→</button></div>
            </header>
            <div className="academic-picker-legend"><span className="deadline">Deadline</span><span className="lecture">Lecture</span><span className="tutorial">Tutorial</span><span className="practical">Practical</span></div>
            <div className="academic-picker-layout">
              <div className="academic-picker-month">
                {weekRows.map((weekDays) => {
                  const weekNumber = weekDays.map((day) => semesterWeekFor(day, semester)).find((value) => value !== null) ?? null;
                  const rowRange = `${new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, day: 'numeric', month: 'short' }).format(dateFromKey(weekDays[0]))}–${new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, day: 'numeric', month: 'short' }).format(dateFromKey(weekDays[6]))}`;
                  return (
                    <section className="academic-picker-week" key={weekDays[0]}>
                      <header><strong>{weekNumber ? `Week ${weekNumber}` : 'Between terms'}</strong><small>{rowRange}</small></header>
                      <div className="academic-picker-week-days">
                        {weekDays.map((day, dayIndex) => {
                          const dayEntries = entries.filter((entry) => entry.date === day);
                          return (
                            <button type="button" key={day} aria-label={new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dateFromKey(day))} className={`academic-picker-day${day.slice(0, 7) !== month ? ' outside' : ''}${day === today ? ' today' : ''}${day === draft ? ' selected' : ''}`} onClick={() => setDraft(day)}>
                              <span className="academic-picker-day-heading"><small>{weekdays[dayIndex]}</small><strong>{Number(day.slice(-2))}</strong></span>
                              <i className="academic-day-markers">{dayEntries.slice(0, 2).map((entry) => <b key={entry.id} className={entry.source === 'planner' ? 'deadline' : entry.classType ?? 'other'}>{entry.courseCode ?? 'Task'}</b>)}</i>
                              {dayEntries.length > 2 && <em>+{dayEntries.length - 2}</em>}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
              <aside className="academic-day-agenda">
                <span className="eyebrow">Selected day</span>
                <h4>{new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, weekday: 'long', day: 'numeric', month: 'long' }).format(dateFromKey(draft))}</h4>
                {semesterWeekFor(draft, semester) && <p>Semester week {semesterWeekFor(draft, semester)}</p>}
                <div>{selectedEntries.length > 0 ? selectedEntries.map((entry) => <span className={`academic-agenda-entry ${entry.source === 'planner' ? 'deadline' : entry.classType ?? 'other'}`} key={entry.id}><small>{entry.time ?? 'All day'}</small><strong>{entry.courseCode ?? entry.title}</strong><i>{entry.title}</i></span>) : <span className="academic-agenda-empty">No saved classes or deadlines on this day.</span>}</div>
                <button type="button" className="primary-button full" onClick={() => { setValue(draft); onValueChange?.(draft); setOpen(false); }}>Use this date</button>
              </aside>
            </div>
        </Dialog>
      )}
    </div>
  );
}

function PickerField({ label, optional, ...inputProps }: { label: string; optional?: boolean; name: string; type: 'date' | 'time'; defaultValue: string; required?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = `planner-${inputProps.name}`;
  function openPicker() {
    try { inputRef.current?.showPicker(); } catch { inputRef.current?.focus(); }
  }
  return <div className="picker-field"><label htmlFor={inputId}><span>{label} {optional && <em>optional</em>}</span></label><span className="picker-control"><input id={inputId} ref={inputRef} {...inputProps} onClick={openPicker} /><button type="button" onClick={openPicker} aria-label={`Choose ${label.toLowerCase()}`}>{inputProps.type === 'date' ? <CalendarIcon /> : <ClockIcon />}</button></span></div>;
}

function PlannerEmpty({ onAdd }: { onAdd: () => void }) {
  return <div className="large-empty"><strong>Your desk is clear.</strong><span>Add an assignment, midterm, practical test, presentation, FYP milestone, exam, or special activity.</span><button className="secondary-button compact" onClick={onAdd}>Add the first item</button></div>;
}

function PlannerFilterEmpty({ filter, onClear }: { filter: PlannerStatusFilter; onClear: () => void }) {
  if (filter === 'all') return <div className="large-empty"><strong>No active planner items.</strong><span>Submitted and graded items remain available in their own filters.</span></div>;
  return <div className="large-empty"><strong>No {statusLabels[filter].toLowerCase()} planner items.</strong><span>Your items are still saved under their other status filters.</span><button className="secondary-button compact" onClick={onClear}>Show active items</button></div>;
}

function CalendarViewer({ month, entries, semester, onMonth, onEntry, onMore }: { month: string; entries: CalendarEntry[]; semester: SemesterWindow | null; onMonth: (month: string) => void; onEntry: (entry: CalendarEntry) => void; onMore: (day: string) => void }) {
  const today = malaysiaDateKey(new Date());
  const days = monthDays(month);
  const monthName = new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, month: 'long', year: 'numeric' }).format(dateFromKey(`${month}-01`));
  const weekRange = semesterMonthWeekRange(month, semester);
  const monthTitle = weekRange ? `${monthName} (Week ${weekRange[0]}${weekRange[1] !== weekRange[0] ? ` – Week ${weekRange[1]}` : ''})` : monthName;

  return (
    <section className="calendar-viewer">
      <div className="planner-view-heading">
        <div><span className="eyebrow">Academic calendar</span><h2>{monthTitle}</h2><p>Planner items and timetable sessions share one calendar. Google Calendar will join this source layer later.</p></div>
        <div className="date-navigation"><button aria-label="Previous month" onClick={() => onMonth(monthShift(month, -1))}>←</button><button onClick={() => onMonth(today.slice(0, 7))}>Today</button><button aria-label="Next month" onClick={() => onMonth(monthShift(month, 1))}>→</button></div>
      </div>
      <div className="calendar-legend"><span className="source-deadline">Planner item</span><span className="lecture">Lecture</span><span className="tutorial">Tutorial</span><span className="practical">Practical</span><span className="other">Other class</span><span className="source-exam">Official exam</span><span className="source-google">Google Calendar · later</span></div>
      <div className="month-calendar" role="grid" aria-label={monthTitle}>
        {weekdays.map((day) => <div className="calendar-weekday" role="columnheader" key={day}>{day}</div>)}
        {days.map((day) => {
          const dayEntries = entries.filter((entry) => entry.date === day);
          const dayWeek = dateFromKey(day).getUTCDay() === 1 ? semesterWeekFor(day, semester) : null;
          return (
            <div role="gridcell" key={day} className={`calendar-day${day.slice(0, 7) !== month ? ' outside' : ''}${day === today ? ' today' : ''}`}>
              <span className="calendar-day-number"><b>{Number(day.slice(-2))}</b>{dayWeek && <small>Week {dayWeek}</small>}</span>
              <div className="calendar-day-events">{dayEntries.slice(0, 3).map((entry) => <CalendarEventButton key={entry.id} entry={entry} onClick={() => onEntry(entry)} />)}{dayEntries.length > 3 && <button className="calendar-more" onClick={() => onMore(day)}>View all {dayEntries.length} items</button>}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CalendarEventButton({ entry, onClick }: { entry: CalendarEntry; onClick: () => void }) {
  return <button className={`calendar-event source-${entry.source}${entry.classType ? ` class-${entry.classType}` : ''}`} onClick={onClick} title={`${entry.time ?? 'All day'} · ${entry.title}`}><small>{entry.time ?? 'All day'}{entry.classType ? ` · ${entry.classType}` : ''}</small><strong>{entry.courseCode ?? entry.title}</strong><span>{entry.courseCode ? entry.title : ''}</span></button>;
}

function DayAgendaDialog({ day, entries, semester, onClose, onEntry }: { day: string; entries: CalendarEntry[]; semester: SemesterWindow | null; onClose: () => void; onEntry: (entry: CalendarEntry) => void }) {
  const week = semesterWeekFor(day, semester);
  const title = new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dateFromKey(day));
  return <div className="dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section className="editor-dialog day-agenda-dialog" role="dialog" aria-modal="true" aria-label={`Agenda for ${title}`}><button className="dialog-close" onClick={onClose} aria-label="Close">×</button><span className="eyebrow">{week ? `Semester week ${week}` : 'Day agenda'}</span><h2>{title}</h2><p className="form-intro">{entries.length} planner and timetable item{entries.length === 1 ? '' : 's'}, ordered by time.</p><div className="day-agenda-list">{entries.map((entry) => <CalendarEventButton key={entry.id} entry={entry} onClick={() => onEntry(entry)} />)}</div></section></div>;
}

function TimetableViewer({ sessions, exams, semester, selectedWeek, loading, message, onWeek, onSession, onExam }: { sessions: ClassSession[]; exams: ExamRecord[]; semester: SemesterWindow | null; selectedWeek: string; loading: boolean; message: string | null; onWeek: (week: string) => void; onSession: (session: ClassSession) => void; onExam: (exam: ExamRecord) => void }) {
  const today = malaysiaDateKey(new Date());
  const days = Array.from({ length: 7 }, (_, index) => addDays(selectedWeek, index));
  const weekSessions = sessions.filter((session) => days.includes(malaysiaDateKey(session.startsAt))).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const weekExams = exams.filter((exam) => days.includes(exam.examDate));
  const end = days[6];
  const semesterWeek = semesterWeekFor(selectedWeek, semester);
  const dateRange = `${new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, day: 'numeric', month: 'short' }).format(dateFromKey(selectedWeek))} – ${new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, day: 'numeric', month: 'short', year: 'numeric' }).format(dateFromKey(end))}`;
  const weekTitle = `${dateRange}${semesterWeek ? ` · Week ${semesterWeek}` : ''}`;
  const hours = Array.from({ length: TIMETABLE_END_HOUR - TIMETABLE_START_HOUR + 1 }, (_, index) => TIMETABLE_START_HOUR + index);
  const gridHeight = (TIMETABLE_END_HOUR - TIMETABLE_START_HOUR) * TIMETABLE_HOUR_HEIGHT;

  return (
    <section className="timetable-viewer">
      <div className="planner-view-heading">
        <div><span className="eyebrow">Semester timetable</span><h2>{weekTitle}</h2><p>Click a class block for course, venue, lecturer, status, and attendance details.</p></div>
        <div className="date-navigation"><button aria-label="Previous week" onClick={() => onWeek(addDays(selectedWeek, -7))}>←</button><button onClick={() => onWeek(mondayOf(today))}>This week</button><button aria-label="Next week" onClick={() => onWeek(addDays(selectedWeek, 7))}>→</button></div>
      </div>
      {message && <div className="cache-banner">{message}</div>}
      <div className="timetable-legend"><span className="lecture">Lecture</span><span className="tutorial">Tutorial</span><span className="practical">Practical</span>{exams.length > 0 && <span className="exam">Official exam</span>}<small>{weekSessions.length} class{weekSessions.length === 1 ? '' : 'es'} this week{weekExams.length ? ` · ${weekExams.length} exam${weekExams.length === 1 ? '' : 's'}` : ''}</small></div>
      {loading ? <div className="large-empty"><strong>Reading your timetable…</strong></div> : (
        <div className="timetable-scroll">
          <div className="timetable-head"><span />{days.map((day, index) => <div key={day} className={day === today ? 'today' : ''}><small>{weekdays[index]}</small><strong>{Number(day.slice(-2))}</strong></div>)}</div>
          <div className="timetable-body">
            <div className="timetable-times" style={{ height: gridHeight }}>{hours.map((hour) => {
              const naturalTop = (hour - TIMETABLE_START_HOUR) * TIMETABLE_HOUR_HEIGHT;
              const top = hour === TIMETABLE_START_HOUR ? 8 : hour === TIMETABLE_END_HOUR ? gridHeight - 8 : naturalTop;
              return <span key={hour} style={{ top }}>{new Intl.DateTimeFormat('en-MY', { hour: 'numeric', timeZone: MALAYSIA_TIMEZONE }).format(new Date(`2026-01-01T${String(hour).padStart(2, '0')}:00:00+08:00`))}</span>;
            })}</div>
            {days.map((day) => <div className={`timetable-day-lane${day === today ? ' today' : ''}`} style={{ height: gridHeight }} key={day}>{weekSessions.filter((session) => malaysiaDateKey(session.startsAt) === day).map((session) => {
              const startMinutes = minutesFromIso(session.startsAt);
              const top = Math.max(0, ((startMinutes - TIMETABLE_START_HOUR * 60) / 60) * TIMETABLE_HOUR_HEIGHT);
              const height = Math.max(58, (session.durationMinutes / 60) * TIMETABLE_HOUR_HEIGHT - 4);
              const style = { top, height } as CSSProperties;
              const density = session.durationMinutes <= 65 ? 'compact' : session.durationMinutes <= 95 ? 'standard' : 'roomy';
              return <button key={session.id} className={`timetable-class ${session.classType} status-${session.status} density-${density}`} style={style} onClick={() => onSession(session)} aria-label={`${session.courseCode} ${session.courseName}, ${timeFromIso(session.startsAt)} to ${timeFromIso(session.endsAt)}, show details`}><span className="timetable-class-meta"><small>{timeFromIso(session.startsAt)}</small><em>{session.classType}</em></span><strong>{session.courseCode}</strong><b>{session.courseName}</b><i>{session.venue}</i></button>;
            })}{weekExams.filter((exam) => exam.examDate === day).map((exam) => {
              const startMinutes = minutesFromTime(exam.startTime);
              const top = Math.max(0, ((startMinutes - TIMETABLE_START_HOUR * 60) / 60) * TIMETABLE_HOUR_HEIGHT);
              const height = Math.max(58, (exam.durationMinutes / 60) * TIMETABLE_HOUR_HEIGHT - 4);
              return <button key={exam.id} className="timetable-class official-exam" style={{ top, height }} onClick={() => onExam(exam)} aria-label={`Official exam ${exam.courseCode} ${exam.courseName}, show details`}><span className="timetable-class-meta"><small>{displayClock(exam.startTime)}</small><em>Exam</em></span><strong>{exam.courseCode}</strong><b>{exam.courseName}</b><i>{exam.venue ?? 'Venue pending'}</i></button>;
            })}</div>)}
          </div>
          {!loading && weekSessions.length === 0 && weekExams.length === 0 && <div className="timetable-empty-week"><strong>No classes in this week.</strong><span>Use the arrows to browse another timetable week.</span></div>}
        </div>
      )}
    </section>
  );
}

function DeadlineDesk({ item, now, index, count, onView, onNext }: { item: PlannerItem | null; now: number; index: number; count: number; onView: () => void; onNext: () => void }) {
  if (!item) {
    return <section className="deadline-desk is-empty"><div><span className="eyebrow">Deadline desk</span><h2>No active deadlines</h2></div><p>Planned and started items will appear here with a live countdown.</p></section>;
  }
  const remaining = plannerDueAt(item) - now;
  const overdue = remaining < 0;
  return (
    <section className={`deadline-desk${overdue ? ' is-overdue' : ''}`}>
      <header>
        <div><span className="eyebrow">Deadline desk</span><h2 aria-live="off">{overdue ? 'Overdue by' : 'Next deadline in'} {countdownClock(remaining)}</h2></div>
        <button className="deadline-desk-switch" type="button" disabled={count < 2} onClick={onNext} aria-label={count < 2 ? 'Only one active planner item' : `Show next planner item, ${index + 1} of ${count}`}>
          <span>{index + 1} / {count}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </button>
      </header>
      <button className="deadline-desk-item" type="button" onClick={onView} aria-label={`View details for ${item.title}`}>
        <span className="deadline-desk-date"><strong>{Number(item.dueDate.slice(-2))}</strong><small>{new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, month: 'short', year: 'numeric' }).format(dateFromKey(item.dueDate))}</small></span>
        <span className="deadline-desk-copy"><small>{item.courseCode ?? typeLabels[item.type]}</small><strong>{item.title}</strong><span>{fullDueLabel(item)}</span></span>
        <span className={`deadline-desk-status status-${item.status}`}>{statusLabelFor(item, item.status)}</span>
      </button>
    </section>
  );
}

function PlannerStatusControl({ item, onStatus }: { item: PlannerItem; onStatus: (status: PlannerStatus) => void }) {
  return (
    <div className={`planner-status-control status-${item.status}${item.type === 'study_session' ? ' is-study-session' : ''}`}>
      <div className="planner-status-steps" role="group" aria-label={`Update status for ${item.title}`}>
        {(Object.entries(statusLabels) as Array<[PlannerStatus, string]>).filter(([value]) => item.type !== 'study_session' || value !== 'graded').map(([value], index) => (
          <button type="button" className={item.status === value ? 'active' : ''} aria-pressed={item.status === value} aria-label={`Set ${item.title} status to ${statusLabelFor(item, value)}`} onClick={() => onStatus(value)} key={value}>
            <strong>{index + 1}</strong><b>{statusLabelFor(item, value)}</b>
          </button>
        ))}
      </div>
    </div>
  );
}

function PlannerItemControls({ item, onStatus, onPin, compact = false }: { item: PlannerItem; onStatus: (status: PlannerStatus) => void; onPin: () => void; compact?: boolean }) {
  return (
    <div className={`planner-item-controls${compact ? ' compact' : ''}`}>
      <PlannerStatusControl item={item} onStatus={onStatus} />
      {isActivePlannerStatus(item.status) && <button className={`planner-pin-button${item.pinnedAt ? ' is-pinned' : ''}`} type="button" aria-pressed={Boolean(item.pinnedAt)} aria-label={`${item.pinnedAt ? 'Unpin' : 'Pin'} ${item.title} ${item.pinnedAt ? 'from' : 'to'} Deadline Desk`} onClick={onPin}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8l-1 6 3 3v2h-5v7l-2-2v-5H6v-2l3-3-1-6Z" /></svg>
          <b>{item.pinnedAt ? 'Pinned' : 'Pin'}</b>
        </button>}
    </div>
  );
}

function DeadlineTimeline({ items, semester, onView, onStatus, onPin }: { items: PlannerItem[]; semester: SemesterWindow | null; onView: (item: PlannerItem) => void; onStatus: (item: PlannerItem, status: PlannerStatus) => void; onPin: (item: PlannerItem) => void }) {
  const today = malaysiaDateKey(new Date());
  const grouped = new Map<string, PlannerItem[]>();
  items.forEach((item) => grouped.set(item.dueDate, [...(grouped.get(item.dueDate) ?? []), item]));
  const stops = [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right));
  const overdue = items.filter((item) => item.dueDate < today).length;
  const sevenDays = items.filter((item) => item.dueDate >= today && item.dueDate <= addDays(today, 7)).length;
  const dueDates = new Set(items.map((item) => item.dueDate)).size;
  return (
    <section className="deadline-timeline">
      <div className="planner-view-heading">
        <div><span className="eyebrow">Deadline runway</span><h2>What lands next</h2><p>Stops show exact due days; the gap labels expose quiet stretches and workload collisions.</p></div>
        <div className="timeline-summary"><span><strong>{overdue}</strong> overdue</span><span><strong>{sevenDays}</strong> within 7 days</span><span><strong>{dueDates}</strong> due dates</span></div>
      </div>
      {stops.length > 0 ? <div className="timeline-runway">
        {stops.map(([date, dateItems], index) => {
          const previousDate = index > 0 ? stops[index - 1][0] : null;
          const gap = previousDate ? daysBetween(previousDate, date) : null;
          const relative = date < today ? 'overdue' : date === today ? 'today' : 'upcoming';
          const week = semesterWeekFor(date, semester);
          return (
            <div className={`timeline-stop ${relative}`} key={date}>
              {gap !== null && gap > 0 && <span className="timeline-gap">{gap === 1 ? 'next day' : `${gap} days later`}</span>}
              <div className="timeline-date-stamp"><small>{new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, weekday: 'short' }).format(dateFromKey(date))}</small><strong>{Number(date.slice(-2))}</strong><span>{new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, month: 'short' }).format(dateFromKey(date))}</span>{week && <i>Week {week}</i>}</div>
              <div className="timeline-stop-body">
                <header><strong>{date === today ? 'Due today' : date < today ? `${Math.abs(daysBetween(date, today))} days overdue` : `${daysBetween(today, date)} days away`}</strong><span>{dateItems.length} item{dateItems.length === 1 ? '' : 's'}</span></header>
                <div className="timeline-ticket-list">
                  {dateItems.map((item) => (
                    <article className={`timeline-ticket priority-${item.priority}`} key={item.id}>
                      <button className="timeline-ticket-main" onClick={() => onView(item)}><span><i>{typeLabels[item.type]}</i>{item.courseCode && <b>{item.courseCode}</b>}</span><strong>{item.title}</strong><small>{item.dueTime ? displayClock(item.dueTime) : 'All day'}{item.priority === 'high' ? ' · high priority' : ''}</small></button>
                      <PlannerItemControls compact item={item} onStatus={(status) => onStatus(item, status)} onPin={() => onPin(item)} />
                    </article>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div> : null}
    </section>
  );
}

function PlannerCard({ item, linkedExamTitle, onView, onStatus, onPin }: { item: PlannerItem; linkedExamTitle: string | null; onView: () => void; onStatus: (status: PlannerStatus) => void; onPin: () => void }) {
  const remaining = daysLeft(item);
  const urgency = remaining < 0 ? 'overdue' : remaining <= 3 ? 'urgent' : remaining <= 7 ? 'soon' : 'calm';
  const attachmentCount = item.attachmentReferences?.length ?? item.attachmentPaths.length;
  const extras = [item.notes ? 'Notes' : null, item.link ? 'Reference' : null, item.submissionUrl ? 'Submission' : null, attachmentCount ? `${attachmentCount} attachment${attachmentCount === 1 ? '' : 's'}` : null].filter(Boolean);
  return (
    <article className={`planner-card priority-${item.priority} ${urgency}`}>
      <button className="planner-card-main" onClick={onView} aria-label={`View details for ${item.title}`}>
        <span className="planner-date"><strong>{Number(item.dueDate.slice(-2))}</strong><span>{new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, month: 'short' }).format(new Date(`${item.dueDate}T00:00:00+08:00`))}</span></span>
        <span className="planner-copy"><span className="planner-card-kickers"><span className="type-chip">{typeLabels[item.type]}</span>{item.courseCode && <span className="course-code">{item.courseCode}</span>}{item.officialExamLink && <span className="official-link-chip">Official</span>}</span><strong className="planner-card-title">{item.title}</strong>{item.revisionForPlannerItemId && <span className="planner-note-preview">For {linkedExamTitle ?? 'a removed Final Exam'} · {item.studyDurationMinutes ?? 60} min</span>}<span className="planner-due-copy">{dueLabel(item)} · {plannerDueState(item)}</span>{item.notes && <span className="planner-note-preview">{item.notes}</span>}{extras.length > 0 && <span className="planner-extra-row">{extras.map((extra) => <i key={extra}>{extra}</i>)}</span>}</span>
      </button>
      <PlannerItemControls item={item} onStatus={onStatus} onPin={onPin} />
    </article>
  );
}

function PlannerDetailDialog({ item, linkedExamTitle, onClose, onEdit, onRemove, onOpenAttachment, onOpenExternalUrl, onStatus, onPin }: { item: PlannerItem; linkedExamTitle: string | null; onClose: () => void; onEdit: () => void; onRemove: () => void | Promise<void>; onOpenAttachment: (path: string) => Promise<string | null>; onOpenExternalUrl: (url: string) => Promise<string | null>; onStatus: (status: PlannerStatus) => void; onPin: () => void }) {
  const attachmentReferences = item.attachmentReferences ?? item.attachmentPaths.map((path, index) => ({ id: `${index}:${path}`, path, filename: path.split(/[\\/]/).at(-1) ?? path, sourceDeviceId: '', sourceDeviceLabel: 'This device', accessible: true }));
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [resourceError, setResourceError] = useState<string | null>(null);
  const dueState = plannerDueState(item);
  return (
    <Dialog className="editor-dialog planner-detail-dialog" titleId="planner-detail-title" descriptionId="planner-detail-description" initialFocusSelector=".dialog-close" onClose={onClose}>
      <button className="dialog-close" onClick={onClose} aria-label="Close">×</button>
      <div className="planner-detail-heading">
        <span className="type-chip">{typeLabels[item.type]}</span>{item.officialExamLink && <span className="official-link-chip">Official exam linked</span>}
        <h2 id="planner-detail-title">{item.title}</h2>
        <p id="planner-detail-description">{item.courseCode ?? 'No course code'} · {item.priority === 'none' ? 'No priority' : `${item.priority} priority`}{item.revisionForPlannerItemId ? ` · ${item.studyDurationMinutes ?? 60} min for ${linkedExamTitle ?? 'removed Final Exam'}` : ''}</p>
      </div>
      <section className="planner-detail-deadline" aria-label="Deadline">
        <span className="planner-detail-date"><strong>{Number(item.dueDate.slice(-2))}</strong><small>{new Intl.DateTimeFormat('en-MY', { timeZone: MALAYSIA_TIMEZONE, month: 'short', year: 'numeric' }).format(dateFromKey(item.dueDate))}</small></span>
        <span><small>Due</small><strong>{fullDueLabel(item)}</strong><b>{dueState}</b></span>
      </section>
      <section className="planner-detail-progress">
        <h3>Progress</h3>
        <PlannerItemControls item={item} onStatus={onStatus} onPin={onPin} />
      </section>
      <dl className="planner-detail-grid">
        <div className="planner-detail-notes"><dt>Notes</dt><dd>{item.officialExamLink && <OfficialExamDetailsBlock details={item.officialExamLink.lastKnownDetails} compact />}<div className="personal-note-copy">{item.notes || 'No personal notes added.'}</div></dd></div>
        <div><dt>Notification text</dt><dd>{item.notificationText || 'No extra notification text.'}</dd></div>
        <div><dt>Reference link</dt><dd className="wrap-value">{item.link ? <a className="planner-resource-link" href={item.link} onClick={async (event) => { event.preventDefault(); setResourceError(await onOpenExternalUrl(item.link!)); }}>{item.link}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5m0-5-8 8M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg></a> : 'Not added'}</dd></div>
        <div><dt>Submission URL</dt><dd className="wrap-value">{item.submissionUrl ? <a className="planner-resource-link" href={item.submissionUrl} onClick={async (event) => { event.preventDefault(); setResourceError(await onOpenExternalUrl(item.submissionUrl!)); }}>{item.submissionUrl}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5m0-5-8 8M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg></a> : 'Not added'}</dd></div>
        <div><dt>Attachments</dt><dd>{attachmentReferences.length ? <ul className="planner-attachment-list">{attachmentReferences.map((reference) => <li key={reference.id}>{reference.accessible ? <button type="button" onClick={async () => setAttachmentError(await onOpenAttachment(reference.path))} aria-label={`Open attachment ${reference.filename}`}>{reference.filename}</button> : <span title={reference.path}><strong>{reference.filename}</strong><small>Unavailable here · from {reference.sourceDeviceLabel}</small></span>}</li>)}</ul> : 'No attachments added.'}{attachmentError && <span className="planner-attachment-error" role="alert">{attachmentError}</span>}</dd></div>
      </dl>
      {resourceError && <div className="planner-attachment-error" role="alert">{resourceError}</div>}
      <footer className="planner-detail-actions">
        <button className="primary-button planner-remove-button" type="button" onClick={() => void onRemove()}>Remove item</button>
        <button className="primary-button" type="button" onClick={onEdit}>Edit item</button>
      </footer>
    </Dialog>
  );
}
