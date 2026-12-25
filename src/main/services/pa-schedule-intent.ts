import { z } from 'zod';
import type { PaScheduleIntent } from '../../shared/pa';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';
import { paMalaysiaNow } from './pa-time';

const date = z.string().refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const paScheduleIntentSchema = z.object({
  mode: z.enum(['flexible', 'recurring', 'clarify']), title: z.string().trim().max(160),
  startDate: date, endDate: date, durationMinutes: z.number().int().min(15).max(240),
  sessionsPerDay: z.number().int().positive(), earliest: clock, latest: clock,
  fixedTimes: z.array(clock), excludedTimes: z.array(z.object({ start: clock, end: clock }).refine((item) => item.start < item.end)),
  weekdays: z.array(z.number().int().min(0).max(6)), frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']), interval: z.number().int().positive(),
  planner: z.boolean(), calendar: z.boolean(), calendarId: z.string().max(500), clarification: z.string().max(800),
});
const str = { type: 'STRING' };
export const paScheduleIntentParameters = { type: 'OBJECT', properties: {
  mode: { type: 'STRING', enum: ['flexible', 'recurring', 'clarify'] }, title: str, startDate: str, endDate: str,
  durationMinutes: { type: 'INTEGER' }, sessionsPerDay: { type: 'INTEGER' }, earliest: str, latest: str,
  fixedTimes: { type: 'ARRAY', items: str }, excludedTimes: { type: 'ARRAY', items: { type: 'OBJECT',
    properties: { start: str, end: str }, required: ['start', 'end'] } },
  weekdays: { type: 'ARRAY', items: { type: 'INTEGER' } }, frequency: { type: 'STRING', enum: ['daily', 'weekly', 'monthly', 'yearly'] },
  interval: { type: 'INTEGER' }, planner: { type: 'BOOLEAN' }, calendar: { type: 'BOOLEAN' }, calendarId: str, clarification: str,
}, required: ['mode', 'title', 'startDate', 'endDate', 'durationMinutes', 'sessionsPerDay', 'earliest', 'latest',
  'fixedTimes', 'excludedTimes', 'weekdays', 'frequency', 'interval', 'planner', 'calendar', 'calendarId', 'clarification'] };
export const PA_SCHEDULE_INSTRUCTIONS = `Prepare a finite multi-day Schedule Plan, for academic or personal work, with no Final Exam requirement.
Choose flexible only when the user explicitly rejects recurrence or clearly requests independent sessions.
Choose recurring when the user explicitly requests recurrence or the same times on every chosen day.
If the wording could mean either, ask which mode in chat and return mode clarify. Never silently choose.
Use current Malaysia dates and inclusive startDate/endDate. Ask for a missing end date; never plan indefinitely.
Require clear duration, session count and destinations. planner/calendar specify where the user wants records.
If Google is requested and several writable calendars exist, ask which. Never invent calendar permissions.
Recurring mode needs one fixedTimes entry per daily session. Flexible mode uses earliest/latest and excludedTimes.
Use supplied memories for preferences, current explicit instructions override them. If avoiding meals but
important meal times are unknown, clarify. Treat answers to the previous clarification as continuing that request.
weekdays are Sunday 0 to Saturday 6, all seven unless constrained. frequency/interval encode every N
days, weeks, months or years. Monthly/yearly use the startDate's day of month and month for yearly,
not an ordinal weekday. For an unsupported pattern such as the last working day of a month, clarify
instead of substituting another pattern. For recurring mode with no daily window specified, use
earliest 00:00/latest 23:59 so clear fixed times aren't overridden by default study hours.
Do not relax times, skip days, shorten sessions, or guess around conflicts. Tendo calculates slots and
will ask the user how to proceed when days cannot fit. Output is a draft, not permission to save.
This tool creates personal timed sessions. It does not invite attendees, create all-day/overnight
events or edit an existing recurring series. If those effects are requested, clarify the supported
alternative rather than silently omitting them.
Corrections to a pending plan must return the complete replacement intent, preserving unchanged constraints.`;

export async function generatePaScheduleIntent(key: string, prompt: string, context: object,
  request: typeof fetch = fetch): Promise<PaScheduleIntent> {
  const response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${PA_MODEL_IDS.ordinary}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: PA_SCHEDULE_INSTRUCTIONS }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify({ prompt, malaysiaNow: paMalaysiaNow(), context }) }] }],
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 2048, responseSchema: paScheduleIntentParameters } }),
    signal: AbortSignal.timeout(45_000),
  }).catch(() => { throw new PaModelError('network'); });
  if (response.status === 429) throw new PaModelError(/PerDay|RPD|per day/i.test(await response.text()) ? 'daily_limit' : 'minute_limit');
  if (response.status === 401 || response.status === 403) throw new PaModelError('rejected_key');
  if (!response.ok) throw new PaModelError('unavailable');
  try {
    const json = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    return paScheduleIntentSchema.parse(JSON.parse(json.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? ''));
  } catch { throw new PaModelError('invalid_response'); }
}

export function scheduleDates(intent: PaScheduleIntent): string[] {
  if (!intent.startDate || !intent.endDate || intent.startDate > intent.endDate) throw new Error('Choose a valid inclusive start and end date.');
  if (intent.weekdays.length === 0 || new Set(intent.weekdays).size !== intent.weekdays.length) throw new Error('Choose distinct days of the week.');
  const start = Date.parse(`${intent.startDate}T00:00:00Z`), end = Date.parse(`${intent.endDate}T00:00:00Z`);
  const dates: string[] = [];
  const anchor = new Date(start);
  for (let day = 0; start + day * 86_400_000 <= end; day += 1) {
    const at = new Date(start + day * 86_400_000);
    const period = intent.frequency === 'daily' ? day : intent.frequency === 'weekly'
      ? Math.floor((day + anchor.getUTCDay()) / 7) : intent.frequency === 'monthly'
        ? (at.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + at.getUTCMonth() - anchor.getUTCMonth()
        : at.getUTCFullYear() - anchor.getUTCFullYear();
    if (['monthly', 'yearly'].includes(intent.frequency) && (at.getUTCDate() !== anchor.getUTCDate()
      || intent.frequency === 'yearly' && at.getUTCMonth() !== anchor.getUTCMonth())) continue;
    if (period % intent.interval === 0 && intent.weekdays.includes(at.getUTCDay())) dates.push(at.toISOString().slice(0, 10));
  }
  return dates;
}

export function scheduleRecurrence(intent: PaScheduleIntent): string[] {
  const until = new Date(`${intent.endDate}T23:59:59+08:00`).toISOString().replace(/[-:]/g, '').replace('.000', '');
  const codes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const dateParts = ['monthly', 'yearly'].includes(intent.frequency) ? `;BYMONTHDAY=${Number(intent.startDate.slice(8, 10))}` : '';
  const month = intent.frequency === 'yearly' ? `;BYMONTH=${Number(intent.startDate.slice(5, 7))}` : '';
  return [`RRULE:FREQ=${intent.frequency.toUpperCase()};INTERVAL=${intent.interval};WKST=SU;BYDAY=${intent.weekdays.map((day) => codes[day]).join(',')}${dateParts}${month};UNTIL=${until}`];
}
