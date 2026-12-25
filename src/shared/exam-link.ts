import type { ExamRecord, OfficialExamSnapshot, PlannerItem } from './contracts';

export function officialExamSnapshot(record: ExamRecord): OfficialExamSnapshot {
  const { id: _id, accountId: _accountId, ...snapshot } = record;
  return snapshot;
}

function meaningfulSnapshot(snapshot: OfficialExamSnapshot): Omit<OfficialExamSnapshot, 'observedAt'> {
  const { observedAt: _observedAt, ...meaningful } = snapshot;
  return meaningful;
}

export function sameOfficialExamSnapshot(left: OfficialExamSnapshot, right: OfficialExamSnapshot): boolean {
  return JSON.stringify(meaningfulSnapshot(left)) === JSON.stringify(meaningfulSnapshot(right));
}

export function applyOfficialExamToPlannerItem(
  item: PlannerItem,
  record: ExamRecord,
  linkedAt = item.officialExamLink?.linkedAt ?? record.observedAt,
  updatedAt = item.updatedAt,
): PlannerItem {
  const incoming = officialExamSnapshot(record);
  const previous = item.officialExamLink?.examId === record.id ? item.officialExamLink.lastKnownDetails : null;
  return {
    ...item,
    type: 'final_exam',
    courseCode: record.courseCode,
    dueDate: record.examDate,
    dueTime: record.startTime,
    officialExamLink: {
      examId: record.id,
      linkedAt,
      lastKnownDetails: previous && sameOfficialExamSnapshot(previous, incoming) ? previous : incoming,
    },
    updatedAt,
  };
}

export function preserveLinkedExamSchedule(item: PlannerItem): PlannerItem {
  const link = item.officialExamLink;
  if (!link) return item;
  return {
    ...item,
    type: 'final_exam',
    courseCode: link.lastKnownDetails.courseCode,
    dueDate: link.lastKnownDetails.examDate,
    dueTime: link.lastKnownDetails.startTime,
  };
}
