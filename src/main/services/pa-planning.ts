export interface PaBusyInterval {
  startsAt: string;
  endsAt: string;
  source: 'class' | 'calendar' | 'exam' | 'planner';
  uncertainTitle?: string;
}

export interface PaStudySlot {
  startsAt: string;
  endsAt: string;
  freeBeforeMinutes: number;
  freeAfterMinutes: number;
}

function malaysiaDateKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

export function parseBusyTime(value: string): number {
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+08:00` : value;
  return new Date(normalized).valueOf();
}

export function suggestPaStudySlots(
  now: Date,
  deadline: Date,
  durationMinutes: number,
  intervals: PaBusyInterval[],
  options: { workStart?: string; workEnd?: string; bufferMinutes?: number; maximum?: number; notBefore?: Date } = {},
): PaStudySlot[] {
  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 240) return [];
  if (!Number.isFinite(deadline.valueOf()) || deadline.valueOf() <= now.valueOf()) return [];
  const workStart = options.workStart ?? '09:00';
  const workEnd = options.workEnd ?? '21:00';
  const buffer = Math.max(0, Math.min(options.bufferMinutes ?? 15, 90)) * 60_000;
  const maximum = Math.max(1, Math.min(options.maximum ?? 3, 500));
  const busy = intervals.map((item) => ({ start: parseBusyTime(item.startsAt), end: parseBusyTime(item.endsAt) }))
    .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start)
    .sort((left, right) => left.start - right.start);
  const results: PaStudySlot[] = [];
  for (let day = 0; day < 14 && results.length < maximum; day += 1) {
    const anchor = new Date(now.valueOf() + day * 86_400_000);
    const date = malaysiaDateKey(anchor);
    const start = new Date(`${date}T${workStart}:00+08:00`).valueOf();
    const end = new Date(`${date}T${workEnd}:00+08:00`).valueOf();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
    for (let candidate = start; candidate + durationMinutes * 60_000 <= end && results.length < maximum; candidate += 30 * 60_000) {
      const candidateEnd = candidate + durationMinutes * 60_000;
      if (candidate < now.valueOf() + 15 * 60_000 || candidate < (options.notBefore?.valueOf() ?? -Infinity)
        || candidateEnd > deadline.valueOf()) continue;
      const collisions = busy.filter((item) => candidate < item.end + buffer && candidateEnd > item.start - buffer);
      if (collisions.length > 0) continue;
      const previous = [...busy].reverse().find((item) => item.end <= candidate);
      const next = busy.find((item) => item.start >= candidateEnd);
      results.push({ startsAt: new Date(candidate).toISOString(), endsAt: new Date(candidateEnd).toISOString(),
        freeBeforeMinutes: previous ? Math.floor((candidate - previous.end) / 60_000) : -1,
        freeAfterMinutes: next ? Math.floor((next.start - candidateEnd) / 60_000) : -1 });
    }
  }
  return results;
}
