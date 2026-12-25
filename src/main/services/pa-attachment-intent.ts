import { z } from 'zod';
import type { PlannerItem } from '../../shared/contracts';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';

export const paAttachmentIntentSchema = z.object({ plannerItemId: z.string().max(100), clarification: z.string().max(500) });
export type PaAttachmentIntent = z.infer<typeof paAttachmentIntentSchema>;

export async function generatePaAttachmentIntent(key: string, prompt: string, planner: PlannerItem[],
  request: typeof fetch = fetch): Promise<PaAttachmentIntent> {
  const choices = planner.map((item) => ({ id: item.id, title: item.title,
    courseCode: item.courseCode, dueDate: item.dueDate, type: item.type }));
  const body = {
    systemInstruction: { parts: [{ text: `Identify ONE existing Tendo Planner item to receive a local file attachment.
Use only an exact Planner ID from the supplied list. If the target is ambiguous, return an empty
plannerItemId and a short clarification. Do not invent a file path, read local files, or claim
an attachment was added. Tendo will open a native file picker after this response.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt, planner: choices }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 384,
      responseSchema: { type: 'OBJECT', properties: { plannerItemId: { type: 'STRING' },
        clarification: { type: 'STRING' } }, required: ['plannerItemId', 'clarification'] } },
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
  const intent = paAttachmentIntentSchema.safeParse(parsed);
  if (!intent.success || intent.data.plannerItemId && !choices.some((item) => item.id === intent.data.plannerItemId)) {
    throw new PaModelError('invalid_response');
  }
  return intent.data;
}
