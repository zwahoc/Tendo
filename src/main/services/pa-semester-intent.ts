import { z } from 'zod';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';

export const paSemesterIntentSchema = z.object({ clarification: z.string().max(500), nextLabel: z.string().max(80) });
export type PaSemesterIntent = z.infer<typeof paSemesterIntentSchema>;

export async function generatePaSemesterIntent(key: string, prompt: string, currentLabel: string,
  request: typeof fetch = fetch): Promise<PaSemesterIntent> {
  const body = {
    systemInstruction: { parts: [{ text: `Interpret an explicit request to close the current Tendo semester
and begin a new, empty semester workspace. This archives the current academic records read-only.
Only return a nextLabel when the user explicitly names the NEW semester. Do not guess a label from
the date, current semester, or calendar. If they ask to view or switch to an existing archive,
or do not name the new semester, return one short clarification and an empty nextLabel.
Do not claim the semester was closed. The user must review and type a confirmation before Apply.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt, currentSemester: currentLabel }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 384,
      responseSchema: { type: 'OBJECT', properties: {
        clarification: { type: 'STRING' }, nextLabel: { type: 'STRING' },
      }, required: ['clarification', 'nextLabel'] } },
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
  const intent = paSemesterIntentSchema.safeParse(parsed);
  if (!intent.success) throw new PaModelError('invalid_response');
  return intent.data;
}
