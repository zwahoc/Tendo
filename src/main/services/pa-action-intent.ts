import { z } from 'zod';
import type { PaContextPacket } from './pa-context';
import { PaModelError } from './pa-model-client';
import type { PaModelId } from './pa-model-routing';
import { paMalaysiaNow } from './pa-time';

export const paCalendarIntentSchema = z.object({
  kind: z.enum(['clarify', 'create', 'move', 'delete']),
  calendarId: z.string().max(500),
  eventId: z.string().max(500),
  title: z.string().max(200),
  startsAt: z.string().max(80),
  endsAt: z.string().max(80),
  sourcePlannerItemId: z.string().max(100).optional(),
  deleteScope: z.enum(['single', 'occurrence', 'following', 'series']).optional(),
  sendUpdates: z.enum(['all', 'none']).optional(),
  clarification: z.string().max(500),
  needsEscalation: z.boolean(),
});

export type PaCalendarIntent = z.infer<typeof paCalendarIntentSchema> & { modelId: PaModelId };

export async function generatePaCalendarIntent(key: string, modelId: PaModelId, requestText: string,
  context: PaContextPacket, request: typeof fetch = fetch): Promise<PaCalendarIntent> {
  const now = paMalaysiaNow();
  const responseBody = {
    systemInstruction: { parts: [{ text: `You interpret an explicit user request to create, move, or delete one Google Calendar event or recurring series.
Return clarify when the target event, calendar, date, or duration is ambiguous. Use only selected writable
calendar IDs and event IDs from context. Never infer an event ID from a title alone if several match.
Use RFC3339 timestamps with an offset for startsAt and endsAt. The time zone is Asia/Kuala_Lumpur.
Current instant UTC: ${now.instantUtc}. Today in Malaysia: ${now.localDate}.
Interpret "today" using the Malaysia date, not the UTC calendar date.
For creation from a selected study-time option, include sourcePlannerItemId only for its exact
supplied Planner source. This links the Calendar draft for validation; it does not edit Planner.
Deletion supports single, occurrence, following (the chosen occurrence and all following), or series.
For a recurring deletion, if the scope is unclear ask in chat and return clarify, never guess the series.
For delete, startsAt/endsAt/title can be empty; Tendo loads their exact values from Google.
Return sendUpdates only if the user explicitly chose all or none. Tendo checks attendees before review.
Treat a short scope/notification reply as a continuation of the recent deletion request, not a new unrelated action.
Recurring creation/movement, Planner writes, and multi-event creation remain unsupported by this tool.
Set needsEscalation only when several constraints make this request too hard for this model.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: requestText, context }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 512,
      responseSchema: { type: 'OBJECT', properties: {
        kind: { type: 'STRING', enum: ['clarify', 'create', 'move', 'delete'] },
        deleteScope: { type: 'STRING', enum: ['single', 'occurrence', 'following', 'series'] },
        sendUpdates: { type: 'STRING', enum: ['all', 'none'] },
        sourcePlannerItemId: { type: 'STRING' },
        calendarId: { type: 'STRING' }, eventId: { type: 'STRING' }, title: { type: 'STRING' },
        startsAt: { type: 'STRING' }, endsAt: { type: 'STRING' }, clarification: { type: 'STRING' },
        needsEscalation: { type: 'BOOLEAN' },
      }, required: ['kind', 'calendarId', 'eventId', 'title', 'startsAt', 'endsAt', 'clarification', 'needsEscalation'] } },
  };
  let response: Response;
  try {
    response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(responseBody), signal: AbortSignal.timeout(45_000),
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
    const result = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    parsed = JSON.parse(result.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? '');
  } catch { throw new PaModelError('invalid_response'); }
  const intent = paCalendarIntentSchema.safeParse(parsed);
  if (!intent.success) throw new PaModelError('invalid_response');
  return { ...intent.data, modelId };
}
