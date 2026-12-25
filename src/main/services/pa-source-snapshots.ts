import type { PaSourceRef } from '../../shared/pa';
import type { PaContextPacket } from './pa-context';

type Fact = { label: string; value: string };

function fact(label: string, value: string | number | null | undefined): Fact[] {
  return value === null || value === undefined || value === '' ? [] : [{ label, value: String(value) }];
}

export function capturePaSourceSnapshots(context: PaContextPacket, sources: PaSourceRef[]): PaSourceRef[] {
  return sources.map((source) => {
    let fields: Fact[] = [];
    let calendarId: string | undefined;
    let checkedAt = context.observedAt;
    const detailTool = [...(context.toolResults ?? (context.toolResult ? [context.toolResult] : []))].reverse()
      .find((candidate) => candidate.found && candidate.id === source.id
        && candidate.kind === `${source.kind}_detail`);
    const detailRecord = detailTool?.record;
    if (source.kind === 'planner') {
      const item = context.planner.find((candidate) => candidate.id === source.id);
      if (item || detailRecord) fields = [
        ...fact('Title', typeof detailRecord?.title === 'string' ? detailRecord.title : item?.title),
        ...fact('Course', typeof detailRecord?.courseCode === 'string' ? detailRecord.courseCode : item?.courseCode),
        ...fact('Due date', typeof detailRecord?.dueDate === 'string' ? detailRecord.dueDate : item?.dueDate),
        ...fact('Due time', typeof detailRecord?.dueTime === 'string' ? detailRecord.dueTime : item?.dueTime),
        ...fact('Status', typeof detailRecord?.status === 'string' ? detailRecord.status : item?.status),
        ...fact('Priority', typeof detailRecord?.priority === 'string' ? detailRecord.priority : item?.priority),
        ...fact('Notes', typeof detailRecord?.notes === 'string' ? detailRecord.notes : null),
      ];
    } else if (source.kind === 'marks') {
      const item = context.marks?.find((candidate) => candidate.id === source.id);
      if (item) fields = [
        ...fact('Course', `${item.courseCode} ${item.courseName}`), ...fact('Credits', item.creditHours),
        ...fact('Target', item.targetPercent), ...fact('Expected final mark', item.projectedFinalPercent),
        ...fact('Final exam weight', item.finalExamWeight),
        ...fact('Components', item.components.map((component) => `${component.name}: ${component.score ?? 'not entered'}`).join('; ')),
      ];
    } else if (source.kind === 'exam') {
      const item = context.exams.find((candidate) => candidate.id === source.id);
      if (item) fields = [...fact('Course', `${item.courseCode} ${item.courseName}`),
        ...fact('Date', item.examDate), ...fact('Time', item.startTime), ...fact('Venue', item.venue),
        ...fact('Seating', item.seatingRange)];
    } else if (source.kind === 'class') {
      const item = context.classes.find((candidate) => candidate.id === source.id);
      if (item) fields = [...fact('Course', `${item.courseCode} ${item.courseName}`),
        ...fact('Starts', item.startsAt), ...fact('Ends', item.endsAt), ...fact('Venue', item.venue),
        ...fact('Status', item.status)];
    } else if (source.kind === 'calendar') {
      const item = context.calendarEvents.find((candidate) => candidate.id === source.id
        && (!source.calendarId || candidate.calendarId === source.calendarId));
      if (item) {
        calendarId = item.calendarId;
        checkedAt = context.calendarLastSyncedAt ?? context.observedAt;
        fields = [...fact('Event', item.summary), ...fact('Starts', item.startsAt),
          ...fact('Ends', item.endsAt), ...fact('Location', item.location), ...fact('Details', item.description)];
      }
    } else {
      const item = context.archivedSemesters.find((candidate) => candidate.id === source.id);
      if (item) fields = [...fact('Semester', item.label), ...fact('Closed', item.closedAt)];
    }
    if (!fields.length) {
      const tool = [...(context.toolResults ?? [])].reverse().find((candidate) => candidate.sources
        ?.some((item) => item.kind === source.kind && item.id === source.id
          && (source.kind !== 'calendar' || !source.calendarId || item.calendarId === source.calendarId)));
      const record = tool?.record;
      const items = Array.isArray(record?.items) ? record.items as Array<Record<string, unknown>> : [];
      const detail = items.find((item) => item.id === source.id
        && (source.kind !== 'calendar' || !source.calendarId || item.calendarId === source.calendarId))
        ?? (record?.id === source.id ? record : null);
      if (detail) {
        const labels: Record<string, string> = { title: 'Title', courseCode: 'Course', courseName: 'Course name',
          dueDate: 'Due date', dueTime: 'Due time', examDate: 'Exam date', startTime: 'Exam time',
          startsAt: 'Starts', endsAt: 'Ends', venue: 'Venue', seatingRange: 'Seating',
          status: 'Status', priority: 'Priority', notes: 'Notes', summary: 'Event',
          location: 'Location', description: 'Details', targetPercent: 'Target',
          projectedFinalPercent: 'Expected final mark', finalExamWeight: 'Final exam weight' };
        fields = Object.entries(labels).flatMap(([key, label]) => {
          const value = detail[key];
          return typeof value === 'string' || typeof value === 'number'
            ? fact(label, String(value).slice(0, 3_000)) : [];
        });
        if (typeof detail.calendarId === 'string') calendarId = detail.calendarId;
        if (typeof record?.checkedAt === 'string') checkedAt = record.checkedAt;
      }
    }
    return { ...source, snapshot: { checkedAt, fields,
      ...((calendarId ?? source.calendarId) ? { calendarId: calendarId ?? source.calendarId } : {}) } };
  });
}
