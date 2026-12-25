import { z } from 'zod';
import type { GradeSettings } from '../../shared/contracts';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';

export const paGradeSettingsIntentSchema = z.object({
  clarification: z.string().max(500),
  priorCgpa: z.string().max(30),
  totalEarnedCredits: z.string().max(30),
  transferredCredits: z.string().max(30),
  otherUngradedCredits: z.string().max(30),
});
export type PaGradeSettingsIntent = z.infer<typeof paGradeSettingsIntentSchema>;

export async function generatePaGradeSettingsIntent(key: string, prompt: string, current: GradeSettings,
  request: typeof fetch = fetch): Promise<PaGradeSettingsIntent> {
  const body = {
    systemInstruction: { parts: [{ text: `Interpret an explicit request to change Tendo Marks CGPA baseline settings.
Use a decimal string for each field the user explicitly changes. Leave unrelated fields as
empty strings. An empty string means unchanged, not zero. If "credits" is ambiguous between
earned, transferred, or other ungraded credits, ask a short clarification instead of guessing.
The previous CGPA is from 0 to 4; credits are nonnegative. Do not edit official TARUMT results.
Do not claim any setting changed. Tendo will show an exact Apply review.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt, current }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 384,
      responseSchema: { type: 'OBJECT', properties: {
        clarification: { type: 'STRING' }, priorCgpa: { type: 'STRING' },
        totalEarnedCredits: { type: 'STRING' }, transferredCredits: { type: 'STRING' },
        otherUngradedCredits: { type: 'STRING' },
      }, required: ['clarification', 'priorCgpa', 'totalEarnedCredits', 'transferredCredits', 'otherUngradedCredits'] } },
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
  const intent = paGradeSettingsIntentSchema.safeParse(parsed);
  if (!intent.success) throw new PaModelError('invalid_response');
  return intent.data;
}
