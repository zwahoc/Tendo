import { z } from 'zod';
import type { PaFollowUp, PaMessage } from '../../shared/pa';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';

export const paFollowUpCancelIntentSchema = z.object({ followUpId: z.string().max(100), clarification: z.string().max(400) });
export type PaFollowUpCancelIntent = z.infer<typeof paFollowUpCancelIntentSchema>;

export async function generatePaFollowUpCancelIntent(key: string, prompt: string,
  pending: PaFollowUp[], recentChat: PaMessage[], request: typeof fetch = fetch): Promise<PaFollowUpCancelIntent> {
  const choices = pending.slice(0, 40).map((item) => ({ id: item.id, text: item.text,
    condition: item.condition, dueAt: item.dueAt, courseCode: item.courseCode,
    createdAt: item.createdAt }));
  const body = {
    systemInstruction: { parts: [{ text: `Choose one pending Tendo PA follow-up to cancel.
Use only an exact id from the supplied followUps. A Calendar event or Planner-item reminder
is not a PA follow-up. If more than one follow-up could match, ask which one and leave
followUpId empty. Use recentChat to resolve "that reminder" only if it clearly refers to
one pending follow-up. Do not claim cancellation has happened; Tendo validates the choice.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt, followUps: choices,
      recentChat: recentChat.slice(-6).map((message) => ({ role: message.role, text: message.text.slice(0, 600) })) }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 512,
      responseSchema: { type: 'OBJECT', properties: {
        followUpId: { type: 'STRING' }, clarification: { type: 'STRING' },
      }, required: ['followUpId', 'clarification'] } },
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
  const intent = paFollowUpCancelIntentSchema.safeParse(parsed);
  if (!intent.success || intent.data.followUpId && !choices.some((item) => item.id === intent.data.followUpId)) {
    throw new PaModelError('invalid_response');
  }
  return intent.data;
}
