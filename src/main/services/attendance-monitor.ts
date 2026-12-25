import { createHash } from 'node:crypto';
import type {
  AttendanceReceipt,
  CourseAttendanceDetails,
  ClassSession,
  CourseAttendance,
  CourseMonitor,
  MonitoringData,
  TodayAttendance,
} from '../../shared/contracts';
import type { AttendanceDetailsResponse, TimetableResponse } from '../../shared/validation';

function classType(value?: string): ClassSession['classType'] {
  const normalized = value?.toUpperCase() ?? '';
  if (normalized.startsWith('L')) return 'lecture';
  if (normalized.startsWith('T')) return 'tutorial';
  if (normalized.startsWith('P')) return 'practical';
  return 'other';
}

function parseDate(date: string): { year: number; month: number; day: number } | null {
  const match = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) return { day: Number(match[1]), month: Number(match[2]), year: Number(match[3]) };
  const iso = date.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  return null;
}

function parseClock(value: string): { hours: number; minutes: number } | null {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?:\s*([AP]M))?$/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const period = match[3]?.toUpperCase();
  if (period === 'PM' && hours < 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return { hours, minutes };
}

function localIso(date: string, time: string): string | null {
  const parsedDate = parseDate(date);
  const parsedTime = parseClock(time);
  if (!parsedDate || !parsedTime) return null;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${parsedDate.year}-${pad(parsedDate.month)}-${pad(parsedDate.day)}T${pad(parsedTime.hours)}:${pad(parsedTime.minutes)}:00+08:00`;
}

function sessionId(parts: string[]): string {
  return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32);
}

export function normalizeTimetable(
  accountId: string,
  responses: TimetableResponse[],
): ClassSession[] {
  const sessions = new Map<string, ClassSession>();
  for (const response of responses) {
    for (const day of response.rec) {
      const date = day.date ?? '';
      for (const item of day.class) {
        const startsAt = localIso(date, item.fstart ?? '');
        const endsAt = localIso(date, item.fend ?? '');
        if (!startsAt || !endsAt) continue;
        const start = new Date(startsAt).valueOf();
        const end = new Date(endsAt).valueOf();
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
        const courseCode = String(item.funits ?? '').trim() || 'Unknown';
        const replacement = item.replace?.toUpperCase() === 'Y';
        const id = sessionId([accountId, courseCode, startsAt, endsAt, item.froom ?? '']);
        sessions.set(id, {
          id,
          accountId,
          courseCode,
          courseName: item.fdesc?.trim() || courseCode,
          classType: classType(item.fclasstype),
          startsAt,
          endsAt,
          venue: item.froom?.trim() || 'Venue unavailable',
          lecturer: item.fstaffname?.trim() || 'Lecturer unavailable',
          status: replacement ? 'replacement' : 'scheduled',
          statusSource: 'upstream',
          durationMinutes: Math.round((end - start) / 60_000),
          replacement,
          takenAt: null,
        });
      }
    }
  }
  return [...sessions.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

function sameMalaysiaDate(left: string, right: string): boolean {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
  const leftDate = new Date(left);
  const rightDate = new Date(right);
  if (Number.isNaN(leftDate.valueOf()) || Number.isNaN(rightDate.valueOf())) return false;
  return format.format(leftDate) === format.format(rightDate);
}

export function correlateSessions(
  sessions: ClassSession[],
  today: TodayAttendance[],
  receipts: AttendanceReceipt[],
  now = new Date(),
): ClassSession[] {
  return sessions.map((session) => {
    if (session.statusSource === 'manual') return session;
    if (session.statusSource === 'upstream' && (session.status === 'attended' || session.status === 'missed' || session.status === 'on_leave')) return session;
    const receipt = receipts.find((item) => {
      if (item.courseCode !== session.courseCode) return false;
      if (!sameMalaysiaDate(item.takenAt, session.startsAt)) return false;
      // When structured class time is available, require time proximity so a
      // Practical receipt does not leak into a Tutorial on the same day.
      if (item.classStartsAt) {
        const delta = Math.abs(new Date(item.classStartsAt).valueOf() - new Date(session.startsAt).valueOf());
        if (delta >= 10 * 60_000) return false;
      }
      return true;
    });
    const observed = today.find((item) => {
      if (item.courseCode !== session.courseCode) return false;
      if (!item.takenAt) return false;
      if (!sameMalaysiaDate(item.takenAt, session.startsAt)) return false;
      // Match by class type to avoid cross-class-type leakage when the same
      // course has multiple classes on the same day (e.g. Practical + Tutorial).
      if (item.classType !== 'other' && session.classType !== 'other' && item.classType !== session.classType) return false;
      return true;
    });
    const takenAt = receipt?.takenAt || observed?.takenAt || null;
    if (takenAt) return { ...session, status: 'attended', statusSource: 'upstream', takenAt };
    if (session.status === 'cancelled' || session.status === 'on_leave') return session;
    if (session.statusSource === 'derived' && session.status === 'missed') return { ...session, status: 'scheduled', takenAt: null };
    return session;
  });
}

export function normalizeAttendanceDetails(courseCode: string, response: AttendanceDetailsResponse): CourseAttendanceDetails {
  const recordStatus = (value?: string): CourseAttendanceDetails['records'][number]['status'] => {
    if (value?.toUpperCase() === 'P') return 'attended';
    if (value?.toUpperCase() === 'A') return 'missed';
    if (value?.toUpperCase() === 'L') return 'on_leave';
    return 'unknown';
  };
  return {
    courseCode,
    totals: response.clist.map((item) => ({ classType: classType(item.type), present: Number(item.present ?? 0) || 0, absent: Number(item.absent ?? 0) || 0, onLeave: Number(item.leave ?? 0) || 0 })),
    records: response.list.map((item) => ({ courseCode, date: item.date ?? '', time: item.time ?? '', classType: classType(item.type), status: recordStatus(item.status), name: item.name ?? '', remark: item.remark ?? '' })),
    updatedAt: new Date().toISOString(),
  };
}

export function applyAttendanceDetails(sessions: ClassSession[], details: CourseAttendanceDetails[], now = new Date()): ClassSession[] {
  return sessions.map((session) => {
    if (session.statusSource === 'manual') return session;
    const courseDetails = details.find((item) => item.courseCode === session.courseCode);
    const match = courseDetails?.records.find((record) => {
      if (record.courseCode !== session.courseCode || record.status === 'unknown') return false;
      const startsAt = localIso(record.date, record.time.split(/\s+-\s+/)[0] ?? '');
      return Boolean(startsAt)
        && Math.abs(new Date(startsAt!).valueOf() - new Date(session.startsAt).valueOf()) < 10 * 60_000
        && (record.classType === 'other' || record.classType === session.classType);
    });
    if (match) return { ...session, status: match.status === 'attended' ? 'attended' : match.status === 'on_leave' ? 'on_leave' : 'missed', statusSource: 'upstream', takenAt: match.status === 'attended' ? session.startsAt : null, attendanceDetail: match };
    const refreshedAt = courseDetails ? new Date(courseDetails.updatedAt).valueOf() : Number.NaN;
    const endedAt = new Date(session.endsAt).valueOf();
    if (Number.isFinite(refreshedAt) && Number.isFinite(endedAt) && refreshedAt >= endedAt && now.valueOf() >= endedAt) {
      return { ...session, status: 'cancelled', statusSource: 'derived', takenAt: null, attendanceDetail: null };
    }
    return { ...session, attendanceDetail: null };
  });
}

function roundedHours(minutes: number): number {
  return Math.round((minutes / 60) * 10) / 10;
}

function typicalDurationMinutes(sessions: ClassSession[]): number {
  const counts = new Map<number, number>();
  sessions.forEach((session) => counts.set(session.durationMinutes, (counts.get(session.durationMinutes) ?? 0) + 1));
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0] - right[0])[0]?.[0] ?? 0;
}

export function buildMonitoringData(
  accountId: string,
  sessions: ClassSession[],
  summaries: CourseAttendance[],
  source: MonitoringData['source'],
  updatedAt: string | null,
  message?: string,
  details: CourseAttendanceDetails[] = [],
): MonitoringData {
  const codes = new Set([...sessions.map((item) => item.courseCode), ...summaries.map((item) => item.courseCode)]);
  const courses: CourseMonitor[] = [...codes].map((courseCode) => {
    const courseSessions = sessions.filter((item) => item.courseCode === courseCode);
    const summary = summaries.find((item) => item.courseCode === courseCode);
    const eligible = courseSessions.filter((item) => item.status !== 'cancelled' && item.status !== 'on_leave');
    const scheduledMinutes = eligible.reduce((sum, item) => sum + item.durationMinutes, 0);
    const attendedMinutes = eligible.filter((item) => item.status === 'attended').reduce((sum, item) => sum + item.durationMinutes, 0);
    const missedMinutes = eligible.filter((item) => item.status === 'missed').reduce((sum, item) => sum + item.durationMinutes, 0);
    const remainingMinutes = eligible.filter((item) => item.status === 'scheduled' || item.status === 'replacement').reduce((sum, item) => sum + item.durationMinutes, 0);
    const allowance = scheduledMinutes * 0.2;
    const absenceMinutesLeft = Math.max(0, allowance - missedMinutes);
    const absenceClassesLeft = (['lecture', 'tutorial', 'practical'] as const).flatMap((type) => {
      const duration = typicalDurationMinutes(courseSessions.filter((item) => item.classType === type && item.durationMinutes > 0));
      return duration > 0 ? [{ classType: type, typicalDurationMinutes: duration, classesLeft: Math.floor(absenceMinutesLeft / duration) }] : [];
    });
    return {
      courseCode,
      courseName: summary?.courseName ?? courseSessions[0]?.courseName ?? courseCode,
      ratePending: !summary && attendedMinutes + missedMinutes === 0,
      rate: summary?.rate ?? (scheduledMinutes > 0 ? Math.round((attendedMinutes / Math.max(attendedMinutes + missedMinutes, 1)) * 100) : 0),
      passesUpstream: summary?.passesUpstream ?? false,
      scheduledHours: roundedHours(scheduledMinutes),
      attendedHours: roundedHours(attendedMinutes),
      missedHours: roundedHours(missedMinutes),
      remainingHours: roundedHours(remainingMinutes),
      absenceHoursLeft: roundedHours(absenceMinutesLeft),
      absenceClassesLeft,
      upstreamTotals: details.find((item) => item.courseCode === courseCode)?.totals ?? [],
      sessions: courseSessions,
    };
  });
  return { accountId, sessions, courses, source, updatedAt, message };
}
