import { z } from 'zod';
import type { PaRevisionBatch } from '../../shared/pa';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';
import { paMalaysiaNow } from './pa-time';

const itemSchema = z.object({ itemId: z.string().min(1).max(100), title: z.string().min(1).max(160),
  dueDate: z.string().max(10), dueTime: z.string().max(5), durationMinutes: z.number().int().min(15).max(240),
  selected: z.boolean(), copyToCalendar: z.boolean(), calendarId: z.string().max(500) });
export const paRevisionCorrectionIntentSchema = z.object({ clarification: z.string().max(500), items: z.array(itemSchema).max(16) });
export type PaRevisionCorrectionIntent = z.infer<typeof paRevisionCorrectionIntentSchema>;

export async function generatePaRevisionCorrectionIntent(key: string, correction: string,
  batch: PaRevisionBatch, calendars: Array<{ id: string; name: string; writable: boolean }>,
  request: typeof fetch = fetch): Promise<PaRevisionCorrectionIntent> {
  const now = paMalaysiaNow();
  const sessions = batch.items.map((item) => ({ itemId: item.id, examId: item.examPlannerItemId,
    examTitle: item.examTitle, title: item.plannerItem.title, dueDate: item.plannerItem.dueDate,
    dueTime: item.plannerItem.dueTime, durationMinutes: item.plannerItem.studyDurationMinutes,
    selected: item.selected, copyToCalendar: item.copyToCalendar, calendarId: item.calendarId ?? '' }));
  const body = {
    systemInstruction: { parts: [{ text: `Correct one pending Tendo Revision Session review. Return JSON only.
Return every supplied session exactly once, with its same itemId. Preserve every field the user did not change.
The proposed sessions are not saved Planner items yet. Do not create or delete sessions in this response.
If the user wants more sessions or a different set of exams, ask them to discard this preview and request
a fresh revision plan. If the target session or date is ambiguous, return a clarification and no items.
Use YYYY-MM-DD and HH:mm in Asia/Kuala_Lumpur. Current instant UTC: ${now.instantUtc}.
Today in Malaysia: ${now.localDate}. Use only listed selected writable calendar IDs for optional copies.
Set calendarId to an empty string when copyToCalendar is false. A clear requested time is the session start;
durationMinutes is its length. Do not claim any plan was saved. Tendo validates every item and shows Apply.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ correction, sessions, calendars }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 4_096,
      responseSchema: { type: 'OBJECT', properties: {
        clarification: { type: 'STRING' }, items: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
          itemId: { type: 'STRING' }, title: { type: 'STRING' }, dueDate: { type: 'STRING' },
          dueTime: { type: 'STRING' }, durationMinutes: { type: 'INTEGER' },
          selected: { type: 'BOOLEAN' }, copyToCalendar: { type: 'BOOLEAN' }, calendarId: { type: 'STRING' },
        }, required: ['itemId', 'title', 'dueDate', 'dueTime', 'durationMinutes', 'selected', 'copyToCalendar', 'calendarId'] } },
      }, required: ['clarification', 'items'] } },
  };
  let response: Response;
  try {
    response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${PA_MODEL_IDS.ordinary}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body), signal: AbortSignal.timeout(45_000),
    });
  } catch { throw new PaModelError('network'); }
  if (response.status === 401 || response.status === 403) throw new PaModelError('rejected_key');
  if (response.status === 429) {
    const detail = await response.text();
    throw new PaModelError(/PerDay|RPD|requests per day|per day/i.test(detail) ? 'daily_limit' : 'minute_limit');
  }
  if (!response.ok) throw new PaModelError('unavailable');
  let parsed: unknown;
  try {
    const json = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    parsed = JSON.parse(json.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? '');
  } catch { throw new PaModelError('invalid_response'); }
  const intent = paRevisionCorrectionIntentSchema.safeParse(parsed);
  if (!intent.success) throw new PaModelError('invalid_response');
  if (!intent.data.clarification && (intent.data.items.length !== sessions.length
    || new Set(intent.data.items.map((item) => item.itemId)).size !== sessions.length
    || intent.data.items.some((item) => !sessions.some((session) => session.itemId === item.itemId)))) {
    throw new PaModelError('invalid_response');
  }
  return intent.data;
}
