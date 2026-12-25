import type { ClassSession } from '../shared/contracts';

export interface SemesterWindow {
  startsOn: string;
  weekCount: number;
}

export const MALAYSIA_TIMEZONE = 'Asia/Kuala_Lumpur';

export function malaysiaDateKey(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: MALAYSIA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function dateFromKey(value: string): Date {
  return new Date(`${value}T12:00:00Z`);
}

export function addDays(value: string, days: number): string {
  const date = dateFromKey(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(left: string, right: string): number {
  return Math.round((dateFromKey(right).valueOf() - dateFromKey(left).valueOf()) / 86_400_000);
}

export function mondayOf(value: string): string {
  const day = dateFromKey(value).getUTCDay();
  return addDays(value, -((day + 6) % 7));
}

export function semesterWindowFor(sessions: ClassSession[], demo: boolean): SemesterWindow | null {
  if (demo) return { startsOn: '2026-06-15', weekCount: 14 };
  if (sessions.length === 0) return null;
  const weeks = sessions.map((session) => mondayOf(malaysiaDateKey(session.startsAt))).sort();
  const startsOn = weeks[0];
  const span = Math.floor((dateFromKey(weeks.at(-1)!).valueOf() - dateFromKey(startsOn).valueOf()) / (7 * 86_400_000)) + 1;
  return { startsOn, weekCount: span <= 7 ? 7 : span <= 14 ? 14 : span };
}

export function semesterWeekFor(value: string, semester: SemesterWindow | null): number | null {
  if (!semester) return null;
  const difference = Math.floor((dateFromKey(mondayOf(value)).valueOf() - dateFromKey(semester.startsOn).valueOf()) / (7 * 86_400_000));
  const week = difference + 1;
  if (week < 1 || week > semester.weekCount) return null;
  return week;
}
