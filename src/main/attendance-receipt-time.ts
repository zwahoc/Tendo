const CLOCK_PATTERN = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?\s*$/i;

function malaysiaDateParts(anchor: string): { year: string; month: string; day: string } | null {
  const parsed = new Date(anchor);
  if (Number.isNaN(parsed.valueOf())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(parsed);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  const year = read('year');
  const month = read('month');
  const day = read('day');
  return year && month && day ? { year, month, day } : null;
}

/** Attach a time-only TARUMT value to the receipt's Malaysia calendar date. */
export function normalizeReceiptTimestamp(value: string | null | undefined, anchor: string): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.valueOf())) return value;
  const clock = value.match(CLOCK_PATTERN);
  const date = malaysiaDateParts(anchor);
  if (!clock || !date) return value;
  let hour = Number(clock[1]);
  const minute = Number(clock[2]);
  const second = Number(clock[3] ?? 0);
  const meridiem = clock[4]?.toUpperCase();
  if (meridiem === 'AM' && hour === 12) hour = 0;
  if (meridiem === 'PM' && hour < 12) hour += 12;
  if (hour > 23 || minute > 59 || second > 59) return value;
  return `${date.year}-${date.month}-${date.day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+08:00`;
}
