import type { AppResult } from '../../shared/contracts';
import type { PaSourceCheck, PaSourceRef } from '../../shared/pa';
import type { DatabaseService } from '../persistence/database';
import { normalizePaGoogleEvent, type PaGoogleCalendarService } from './pa-google-calendar';

type Fields = PaSourceCheck['fields'];

function field(label: string, value: string | number | null | undefined): Fields {
  return value === null || value === undefined || value === '' ? [] : [{ label, value: String(value) }];
}

export async function checkPaSource(database: DatabaseService, accountId: string, source: PaSourceRef,
  calendar?: Pick<PaGoogleCalendarService, 'getLiveEvent'>): Promise<AppResult<PaSourceCheck>> {
  if (!database.getPrivateAccount(accountId) || database.getSelectedAccountId() !== accountId) {
    return { ok: false, code: 'VALIDATION', message: 'Select this TARUMT Profile first.' };
  }
  if (!source || !['planner', 'marks', 'exam', 'class', 'calendar', 'archive'].includes(source.kind)
    || typeof source.id !== 'string' || source.id.length > 300 || !source.id) {
    return { ok: false, code: 'VALIDATION', message: 'This source reference is invalid.' };
  }
  let fields: Fields | null = null;
  if (source.kind === 'planner') {
    const item = database.getPlannerItem(accountId, source.id);
    if (item) fields = [...field('Title', item.title), ...field('Course', item.courseCode),
      ...field('Due date', item.dueDate), ...field('Due time', item.dueTime),
      ...field('Status', item.status), ...field('Priority', item.priority), ...field('Notes', item.notes.slice(0, 3_000))];
  } else if (source.kind === 'marks') {
    const item = database.listGradeCourses(accountId).find((candidate) => candidate.id === source.id);
    if (item) fields = [...field('Course', `${item.courseCode} ${item.courseName}`),
      ...field('Credits', item.creditHours), ...field('Target', item.targetPercent),
      ...field('Expected final mark', item.projectedFinalPercent),
      ...field('Final exam weight', item.finalExamWeight),
      ...field('Components', item.components.map((component) => `${component.name}: ${component.score ?? 'not entered'}`).join('; '))];
  } else if (source.kind === 'exam') {
    const item = database.getExamTimetable(accountId).records.find((candidate) => candidate.id === source.id);
    if (item) fields = [...field('Course', `${item.courseCode} ${item.courseName}`),
      ...field('Date', item.examDate), ...field('Time', item.startTime), ...field('Venue', item.venue),
      ...field('Seating', item.seatingRange)];
  } else if (source.kind === 'class') {
    const item = database.listSessions(accountId).find((candidate) => candidate.id === source.id);
    if (item) fields = [...field('Course', `${item.courseCode} ${item.courseName}`),
      ...field('Starts', item.startsAt), ...field('Ends', item.endsAt),
      ...field('Venue', item.venue), ...field('Status', item.status)];
  } else if (source.kind === 'archive') {
    const item = database.listSemesters(accountId).find((candidate) => candidate.id === source.id && candidate.status === 'closed');
    if (item) fields = [...field('Semester', item.label), ...field('Closed', item.closedAt)];
  } else {
    const calendarId = source.snapshot?.calendarId ?? source.calendarId;
    if (!calendar || !calendarId || !database.getPaGoogleConnection(accountId)
      || !database.listPaGoogleCalendars(accountId).some((item) => item.id === calendarId && item.selected)) {
      return { ok: true, data: { status: 'unavailable', checkedAt: new Date().toISOString(), fields: [] } };
    }
    try {
      const live = await calendar.getLiveEvent(accountId, calendarId, source.id);
      const item = live && live.status !== 'cancelled' ? normalizePaGoogleEvent(calendarId, live) : null;
      if (item) fields = [...field('Event', item.summary), ...field('Starts', item.startsAt),
        ...field('Ends', item.endsAt), ...field('Location', item.location),
        ...field('Details', item.description?.slice(0, 400))];
    } catch {
      return { ok: true, data: { status: 'unavailable', checkedAt: new Date().toISOString(), fields: [] } };
    }
  }
  const checkedAt = new Date().toISOString();
  if (!fields) return { ok: true, data: { status: 'removed', checkedAt, fields: [] } };
  const original = source.snapshot?.fields;
  if (!original?.length) return { ok: true, data: { status: 'unknown', checkedAt, fields } };
  const current = new Map(fields.map((entry) => [entry.label, entry.value]));
  const truncatedAt: Record<string, number> = { Title: 160, Event: 160, Location: 120,
    Details: 400, Notes: 3_000 };
  return { ok: true, data: { status: original.some((entry) => {
    const now = current.get(entry.label);
    return now !== entry.value && !(now && entry.value.length >= (truncatedAt[entry.label] ?? Infinity)
      && now.startsWith(entry.value));
  })
    ? 'changed' : 'current', checkedAt, fields } };
}
