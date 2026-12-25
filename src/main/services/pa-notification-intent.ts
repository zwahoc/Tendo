import { z } from 'zod';
import type { NotificationPreferences } from '../../shared/contracts';
import type { PaMessage } from '../../shared/pa';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';

export const paNotificationFieldSchema = z.enum(['attendanceEnabled', 'attendanceMinutesBeforeEnd', 'warningEnabled',
  'criticalEnabled', 'customRate', 'healthyEnabled', 'examEnabled', 'examReminders',
  'examPublishedEnabled', 'examDetailsEnabled', 'examChangedEnabled']);

export const paNotificationIntentSchema = z.object({
  clarification: z.string().max(500),
  actions: z.array(z.object({ field: paNotificationFieldSchema, jsonValue: z.string().max(2_000) })).max(11),
});
export type PaNotificationIntent = z.infer<typeof paNotificationIntentSchema>;

export async function generatePaNotificationIntent(key: string, prompt: string,
  current: NotificationPreferences, recentMessages: PaMessage[], request: typeof fetch = fetch): Promise<PaNotificationIntent> {
  const body = {
    systemInstruction: { parts: [{ text: `Interpret a request to change this Profile's device-local Tendo notification settings.
Return only the settings fields that the user explicitly asked to change. Do not infer extra toggles.
Use jsonValue as a JSON string, for example true, [10,0], null, or a reminder-rule array.
attendanceMinutesBeforeEnd is an array of integer minutes before class end; 0 means at class end.
customRate is null, {"mode":"below","threshold":75}, or
{"mode":"between","minimum":70,"maximum":75} with minimum below maximum.
examReminders contains objects with id, amount, unit (minutes/hours/days/weeks), and atTime
as HH:mm for days/weeks or null for minutes/hours. Preserve existing rule IDs when editing.
If the user asks about a specific Planner item, its reminders are not these global settings;
ask a clarification and return no actions. If ambiguous, ask one short question.
This is a proposal only. Do not claim any setting changed.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt, current,
      recentChat: recentMessages.slice(-6).map((message) => ({ role: message.role, text: message.text.slice(0, 600) })) }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 1_536,
      responseSchema: { type: 'OBJECT', properties: {
        clarification: { type: 'STRING' }, actions: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
          field: { type: 'STRING', enum: paNotificationFieldSchema.options }, jsonValue: { type: 'STRING' },
        }, required: ['field', 'jsonValue'] } },
      }, required: ['clarification', 'actions'] } },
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
  const intent = paNotificationIntentSchema.safeParse(parsed);
  if (!intent.success) throw new PaModelError('invalid_response');
  return intent.data;
}
