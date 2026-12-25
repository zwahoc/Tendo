function basicInstant(value: string, timeZone?: string): number {
  const date = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value);
  if (!date) throw new Error('This recurrence date format cannot be safely interpreted.');
  const iso = `${date[1]}-${date[2]}-${date[3]}T${date[4] ?? '00'}:${date[5] ?? '00'}:${date[6] ?? '00'}`;
  const base = Date.parse(`${iso}Z`);
  if (!Number.isFinite(base) || new Date(base).toISOString().slice(0, 19) !== iso) throw new Error('Invalid recurrence date.');
  if (!date[4] || date[7]) return base;
  if (!timeZone) throw new Error('This recurrence date needs an explicit time zone.');
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const wall = (instant: number) => format.format(new Date(instant)).replace(' ', 'T');
  const offsets = new Set([-36, -24, -12, 0, 12, 24, 36].map((hours) => {
    const at = base + hours * 3_600_000;
    return Date.parse(`${wall(at)}Z`) - at;
  }));
  const matches = [...offsets].map((offset) => base - offset).filter((at) => wall(at) === iso);
  if (matches.length !== 1) throw new Error('This recurrence date is ambiguous at a daylight-saving transition.');
  return matches[0];
}

/** Preserve earlier recurrence, removing all positive recurrence dates at/after the original boundary. */
export function truncateCalendarRecurrence(recurrence: string[], originalStartsAt: string, allDay: boolean): string[] {
  const boundary = Date.parse(allDay ? `${originalStartsAt}T00:00:00Z` : originalStartsAt);
  if (!Number.isFinite(boundary) || recurrence.length === 0) throw new Error('The recurrence boundary is unavailable.');
  const cutoff = new Date(Math.floor(boundary / 1_000) * 1_000 - (allDay ? 86_400_000 : 1_000)).toISOString();
  const until = allDay ? cutoff.slice(0, 10).replaceAll('-', '') : cutoff.replace(/[-:]/g, '').replace('.000', '');
  let positive = false;
  const result = recurrence.flatMap((line) => {
    if (line.startsWith('RRULE:')) {
      positive = true;
      const entries = line.slice(6).split(';');
      if (!entries.some((entry) => /^FREQ=(?:SECONDLY|MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(entry))) {
        throw new Error('This recurrence rule cannot be safely shortened.');
      }
      const oldUntil = entries.find((entry) => entry.startsWith('UNTIL='))?.slice(6);
      const useUntil = oldUntil && basicInstant(oldUntil) < boundary ? oldUntil : until;
      return [`RRULE:${entries.filter((entry) => !/^(?:UNTIL|COUNT)=/.test(entry)).join(';')};UNTIL=${useUntil}`];
    }
    if (line.startsWith('RDATE')) {
      positive = true;
      const colon = line.indexOf(':');
      if (colon < 0 || /VALUE=PERIOD/.test(line)) throw new Error('This recurrence uses unsupported period dates.');
      const prefix = line.slice(0, colon);
      const zone = /TZID=([^;:]+)/.exec(prefix)?.[1];
      const values = line.slice(colon + 1).split(',').filter((date) => basicInstant(date, zone) < boundary);
      return values.length ? [`${prefix}:${values.join(',')}`] : [];
    }
    if (/^EX(?:DATE|RULE)(?:[:;])/.test(line)) return [line];
    throw new Error('This recurrence format cannot be safely shortened.');
  });
  if (!positive) throw new Error('No positive recurrence rule was supplied.');
  return result;
}
