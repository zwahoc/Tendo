import { z } from 'zod';
import type { PlannerItem } from '../../shared/contracts';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';
import { paMalaysiaNow } from './pa-time';

const instant = z.string().max(40).refine((value) => value === ''
  || /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)), 'Use an offset timestamp.');
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const paStudyWindowSchema = z.object({
  from: instant.default(''), to: instant.default(''),
  workStart: clock.default('09:00'), workEnd: clock.default('21:00'),
}).refine((window) => window.workStart < window.workEnd, 'The daily start must precede the end.')
  .refine((window) => !window.from || !window.to || Date.parse(window.from) < Date.parse(window.to),
    'The requested window must have a positive length.');
export type PaStudyWindow = z.infer<typeof paStudyWindowSchema>;
export const paStudyWindowParameters = { type: 'OBJECT', properties: {
  from: { type: 'STRING', description: 'Earliest permitted instant with offset, or empty for now.' },
  to: { type: 'STRING', description: 'Latest permitted end instant with offset, or empty for the item deadline.' },
  workStart: { type: 'STRING', description: 'Daily earliest start in Malaysia HH:mm, default 09:00.' },
  workEnd: { type: 'STRING', description: 'Daily latest end in Malaysia HH:mm, default 21:00.' },
}, required: ['from', 'to', 'workStart', 'workEnd'] };

export const paStudyIntentSchema = z.object({
  plannerItemId: z.string().max(100), durationMinutes: z.number().int().min(15).max(240),
  clarification: z.string().max(500), window: paStudyWindowSchema.optional(),
});
export type PaStudyIntent = z.infer<typeof paStudyIntentSchema>;

export async function generatePaStudyIntent(key: string, prompt: string, planner: PlannerItem[],
  request: typeof fetch = fetch): Promise<PaStudyIntent> {
  const body = {
    systemInstruction: { parts: [{ text: `Interpret a request to FIND free study-time alternatives for one existing unfinished Planner item.
This does not save a session or Calendar event. Use an exact supplied plannerItemId. If the target,
date, duration, or preference is ambiguous, return clarification. Default duration to 60 minutes only
if unspecified. Encode explicit dates and applicable saved time preferences in window. Current Malaysia
time is ${JSON.stringify(paMalaysiaNow())}. Dates use offset timestamps, daily hours use HH:mm.
The single-item finder searches the next 14 days before the item deadline. Do not silently relax
constraints or claim support for a long multi-day/recurring plan. Treat options as alternatives, not
sessions to save together. A current explicit exception overrides a saved preference.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ prompt, planner: planner.map((item) => ({
      id: item.id, title: item.title, dueDate: item.dueDate, dueTime: item.dueTime, status: item.status,
    })) }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 768,
      responseSchema: { type: 'OBJECT', properties: { plannerItemId: { type: 'STRING' },
        durationMinutes: { type: 'INTEGER' }, clarification: { type: 'STRING' }, window: paStudyWindowParameters },
      required: ['plannerItemId', 'durationMinutes', 'clarification'] } },
  };
  const response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${PA_MODEL_IDS.ordinary}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body), signal: AbortSignal.timeout(45_000),
  }).catch(() => { throw new PaModelError('network'); });
  if (response.status === 401 || response.status === 403) throw new PaModelError('rejected_key');
  if (response.status === 429) throw new PaModelError(/PerDay|RPD|per day/i.test(await response.text()) ? 'daily_limit' : 'minute_limit');
  if (!response.ok) throw new PaModelError('unavailable');
  try {
    const data = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    return paStudyIntentSchema.parse(JSON.parse(data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? ''));
  } catch { throw new PaModelError('invalid_response'); }
}
