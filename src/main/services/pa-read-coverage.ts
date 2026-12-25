import type { PaContextPacket, PaReadToolResult } from './pa-context';

const pagedKinds = new Set<PaReadToolResult['kind']>(['planner_list', 'marks_list', 'exam_list',
  'class_list', 'course_list', 'calendar_list', 'archive_list', 'archive_detail', 'activity_list',
  'followup_list', 'result_terms']);

export function paReadCoverageComplete(results: PaReadToolResult[]): boolean {
  const groups = new Map<string, Map<number, { hasMore: boolean; total: number | null }>>();
  for (const result of results) {
    if (!result.found) return false;
    if (!pagedKinds.has(result.kind)) continue;
    const record = result.record;
    if (!record) return false;
    const page = Number.isInteger(result.page) ? result.page! : 0;
    const key = JSON.stringify({ kind: result.kind, id: result.id,
      query: result.query ?? '', from: result.from ?? '', to: result.to ?? '', scope: result.scope ?? '' });
    const pages = groups.get(key) ?? new Map<number, { hasMore: boolean; total: number | null }>();
    const hasMore = result.kind === 'archive_detail'
      ? ['courses', 'planner', 'exams'].some((section) => {
        const value = record[section];
        return value && typeof value === 'object'
          && (value as Record<string, unknown>).hasMore === true;
      }) : record.hasMore;
    if (typeof hasMore !== 'boolean') return false;
    pages.set(page, { hasMore, total: typeof record.total === 'number' ? record.total : null });
    groups.set(key, pages);
  }
  for (const pages of groups.values()) {
    const last = Math.max(...pages.keys());
    if (last < 0 || pages.get(last)?.hasMore !== false) return false;
    const totals = new Set([...pages.values()].map((item) => item.total).filter((value) => value !== null));
    if (totals.size > 1) return false;
    for (let page = 0; page <= last; page += 1) if (!pages.has(page)) return false;
  }
  return true;
}

export function paRequestedWindowCovered(results: PaReadToolResult[],
  window: NonNullable<PaContextPacket['requestedWindow']>): boolean {
  for (const kind of window.requiredKinds) {
    const covering = results.filter((result) => result.kind === kind && !result.query?.trim()
      && result.from && result.to && Date.parse(result.from) <= Date.parse(window.from)
      && Date.parse(result.to) >= Date.parse(window.to));
    if (!covering.length || !paReadCoverageComplete(covering)) return false;
  }
  return true;
}

export function paCatchupReadCovered(results: PaReadToolResult[],
  catchup: NonNullable<PaContextPacket['catchupOverflow']>): boolean {
  const activity = results.filter((result) => result.kind === 'activity_list'
    && (result.scope ?? 'academic') === catchup.scope
    && result.to === catchup.cutoffAt && !result.from && !result.query?.trim());
  if (!activity.length || !paReadCoverageComplete(activity)) return false;
  return activity.every((result) => result.record?.total === catchup.total);
}
