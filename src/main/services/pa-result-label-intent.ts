import { z } from 'zod';
import type { OfficialTermResult } from '../../shared/contracts';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';

export const paResultLabelIntentSchema = z.object({ session: z.string().max(30), label: z.string().max(80), clarification: z.string().max(500) });
export type PaResultLabelIntent = z.infer<typeof paResultLabelIntentSchema>;

export async function generatePaResultLabelIntent(key: string, prompt: string,
  terms: OfficialTermResult[], request: typeof fetch = fetch): Promise<PaResultLabelIntent> {
  const choices = terms.map((term) => ({ session: term.session, customLabel: term.customLabel ?? '',
    releaseDate: term.releaseDate, courseCodes: term.courses.map((course) => course.courseCode) }));
  const body = {
    systemInstruction: { parts: [{ text: `Interpret a request to rename ONE displayed Tendo Marks result term.
Use only an exact session from the supplied terms. This changes the user's own label,
never TARUMT grades, GPA, CGPA, dates, or course results. A blank label intentionally
clears an existing custom name. If the target term or new label is unclear,
ask a short clarification and leave session empty. Do not claim the label was saved.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt, terms: choices }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 384,
      responseSchema: { type: 'OBJECT', properties: { session: { type: 'STRING' },
        label: { type: 'STRING' }, clarification: { type: 'STRING' } },
      required: ['session', 'label', 'clarification'] } },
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
  const intent = paResultLabelIntentSchema.safeParse(parsed);
  if (!intent.success || intent.data.session && !choices.some((term) => term.session === intent.data.session)) {
    throw new PaModelError('invalid_response');
  }
  return intent.data;
}
