import type { PlannerItem } from './contracts';

export const PLANNER_SYNC_FIELDS = [
  'type', 'title', 'courseCode', 'dueDate', 'dueTime', 'priority',
  'status', 'notes', 'link', 'submissionUrl', 'pinnedAt',
  'remindersEnabled', 'reminders', 'notificationText', 'officialExamLink', 'revisionForPlannerItemId', 'studyDurationMinutes', 'semesterId',
  'updatedAt', 'scheduleLink',
] as const;

export function plannerSyncPayload(item: PlannerItem): Record<string, unknown> {
  return {
    id: item.id,
    semesterId: item.semesterId ?? null,
    type: item.type,
    title: item.title,
    courseCode: item.courseCode,
    dueDate: item.dueDate,
    dueTime: item.dueTime,
    priority: item.priority,
    status: item.status,
    notes: item.notes,
    link: item.link,
    submissionUrl: item.submissionUrl,
    pinnedAt: item.pinnedAt ?? null,
    remindersEnabled: item.remindersEnabled ?? true,
    reminders: item.reminders ?? null,
    notificationText: item.notificationText ?? null,
    officialExamLink: item.officialExamLink ?? null,
    revisionForPlannerItemId: item.revisionForPlannerItemId ?? null,
    studyDurationMinutes: item.studyDurationMinutes ?? null,
    scheduleLink: item.scheduleLink ?? null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

export function changedPlannerFields(previous: PlannerItem | null, next: PlannerItem): string[] {
  if (!previous) return [...PLANNER_SYNC_FIELDS];
  const before = plannerSyncPayload(previous);
  const after = plannerSyncPayload(next);
  return PLANNER_SYNC_FIELDS.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
}

export function plannerItemFromCloud(
  accountId: string,
  payload: Record<string, unknown>,
  existing: PlannerItem | null,
): PlannerItem {
  return {
    id: String(payload.id),
    accountId,
    semesterId: typeof payload.semesterId === 'string' ? payload.semesterId : existing?.semesterId,
    type: payload.type as PlannerItem['type'],
    title: String(payload.title),
    courseCode: payload.courseCode === null || payload.courseCode === undefined ? null : String(payload.courseCode),
    dueDate: String(payload.dueDate),
    dueTime: payload.dueTime === null || payload.dueTime === undefined ? null : String(payload.dueTime).slice(0, 5),
    priority: payload.priority as PlannerItem['priority'],
    status: payload.status as PlannerItem['status'],
    notes: String(payload.notes ?? ''),
    link: payload.link === null || payload.link === undefined ? null : String(payload.link),
    submissionUrl: payload.submissionUrl === null || payload.submissionUrl === undefined ? null : String(payload.submissionUrl),
    attachmentPaths: existing?.attachmentPaths ?? [],
    pinnedAt: payload.pinnedAt === null || payload.pinnedAt === undefined ? null : String(payload.pinnedAt),
    remindersEnabled: payload.remindersEnabled !== false,
    reminders: Array.isArray(payload.reminders) ? payload.reminders as PlannerItem['reminders']
      : payload.reminders === null ? undefined : existing?.reminders,
    notificationText: payload.notificationText === undefined ? existing?.notificationText ?? null
      : typeof payload.notificationText === 'string' ? payload.notificationText : null,
    officialExamLink: payload.officialExamLink && typeof payload.officialExamLink === 'object'
      ? payload.officialExamLink as PlannerItem['officialExamLink']
      : payload.officialExamLink === null ? undefined : existing?.officialExamLink,
    revisionForPlannerItemId: typeof payload.revisionForPlannerItemId === 'string'
      ? payload.revisionForPlannerItemId : payload.revisionForPlannerItemId === null ? null : existing?.revisionForPlannerItemId ?? null,
    studyDurationMinutes: typeof payload.studyDurationMinutes === 'number'
      ? payload.studyDurationMinutes : payload.studyDurationMinutes === null ? null : existing?.studyDurationMinutes ?? null,
    scheduleLink: payload.scheduleLink && typeof payload.scheduleLink === 'object'
      ? payload.scheduleLink as PlannerItem['scheduleLink'] : payload.scheduleLink === null ? null : existing?.scheduleLink ?? null,
    createdAt: String(payload.createdAt),
    updatedAt: String(payload.updatedAt),
  };
}
