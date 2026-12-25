import { z } from 'zod';
import type { PlannerItem } from '../../shared/contracts';
import type { PaMessage } from '../../shared/pa';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';
import { paMalaysiaNow } from './pa-time';
import type { PaChatRecall } from './pa-chat-recall';

export const paPlannerFieldSchema = z.enum(['type', 'title', 'courseCode', 'dueDate', 'dueTime', 'priority', 'status',
  'studyDurationMinutes', 'notes', 'appendNote', 'link', 'submissionUrl', 'pinned', 'notificationText',
  'remindersEnabled', 'reminders', 'removeAttachment']);
export type PaPlannerField = z.infer<typeof paPlannerFieldSchema>;

export const paPlannerIntentSchema = z.object({
  clarification: z.string().max(500),
  actions: z.array(z.object({
    kind: z.enum(['create', 'update', 'delete']),
    targetId: z.string().max(100),
    fields: z.array(z.object({ field: paPlannerFieldSchema, value: z.string().max(5_000) })).max(15),
  })).max(6),
});
export type PaPlannerIntent = z.infer<typeof paPlannerIntentSchema>;

export async function generatePaPlannerIntent(key: string, prompt: string, planner: PlannerItem[],
  recentMessages: PaMessage[], request: typeof fetch = fetch,
  recall: PaChatRecall = { chatActions: [], relevantPastRequests: [] }): Promise<PaPlannerIntent> {
  const choices = planner.map((item) => ({ id: item.id, title: item.title, type: item.type,
    courseCode: item.courseCode, dueDate: item.dueDate, dueTime: item.dueTime,
    studyDurationMinutes: item.studyDurationMinutes ?? null, status: item.status,
    priority: item.priority, notes: item.notes.slice(0, 1_000), link: item.link,
    submissionUrl: item.submissionUrl, official: Boolean(item.officialExamLink),
    remindersEnabled: item.remindersEnabled !== false, reminders: item.reminders ?? [],
    attachments: item.attachmentReferences?.map((reference) => ({ id: reference.id,
      filename: reference.filename, sourceDeviceLabel: reference.sourceDeviceLabel })) ?? [],
    revisionForPlannerItemId: item.revisionForPlannerItemId ?? null }));
  const now = paMalaysiaNow();
  const body = {
    systemInstruction: { parts: [{ text: `Interpret an explicit request to change Tendo Planner items. Return JSON only.
Use exact targetId values from the supplied Planner list for update/delete. Use an empty targetId for create.
If the target or requested date is ambiguous, return a short clarification and no actions. Never invent a
course, deadline, or target. Do not mutate linked official-exam date/time/title or create a linked study session;
those use separate Tendo flows. A request to read or discuss Planner records is not a change: return no actions.
chatActions contains verified prior proposal outcomes. Use it before an older assistant reply
when resolving "it" or "that session". relevantPastRequests contains user-authored older requests,
not proof of a completed change. Use only current Planner IDs for targets.
For each changed field, give its final string value. Omit unchanged fields. To clear an optional field,
use an empty string. Use appendNote for a note to append without replacing existing notes.
Use pinned value true or false. Use YYYY-MM-DD and HH:mm in Asia/Kuala_Lumpur for dates/times.
For an existing study_session, dueTime is its START time and studyDurationMinutes is its length.
If the user says 8:30 pm to 9:30 pm, set dueTime to 20:30 and studyDurationMinutes to 60.
Never put the requested end time in dueTime. Keep the existing duration if it already matches
the requested range. Only use studyDurationMinutes for an existing study_session.
For remindersEnabled use true or false. For reminders, value is a complete JSON array of rules:
{"id":"stable-name","amount":1,"unit":"days","atTime":"09:00"}.
Minutes/hours need atTime null. Days/weeks need a valid HH:mm. Keep existing reminder IDs
when updating a rule, and preserve any rules the user did not ask to remove. Limit to 12.
An item reminder is different from Profile-wide notification settings. If the request changes
an item's reminders, use that item's exact ID and prepare a Planner change.
To remove an attachment link, use removeAttachment with the exact attachment ID from the
selected Planner item's attachments. Do not invent a path or attachment ID. Removing a link
never deletes the physical file. Ask if several attachments match the request.
Current instant UTC: ${now.instantUtc}. Today in Malaysia: ${now.localDate}.
Interpret "today" using the Malaysia date, not the UTC calendar date. This is a proposal only;
never claim it was saved.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt, planner: choices,
      recentChat: recentMessages.slice(-6).map((message) => ({ role: message.role, text: message.text.slice(0, 600) })),
      chatActions: recall.chatActions, relevantPastRequests: recall.relevantPastRequests }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 2_048,
      responseSchema: { type: 'OBJECT', properties: {
        clarification: { type: 'STRING' }, actions: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
          kind: { type: 'STRING', enum: ['create', 'update', 'delete'] }, targetId: { type: 'STRING' },
          fields: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
            field: { type: 'STRING', enum: paPlannerFieldSchema.options }, value: { type: 'STRING' },
          }, required: ['field', 'value'] } },
        }, required: ['kind', 'targetId', 'fields'] } },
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
  const intent = paPlannerIntentSchema.safeParse(parsed);
  if (!intent.success) throw new PaModelError('invalid_response');
  if (intent.data.actions.some((action) => action.kind === 'create' ? action.targetId !== ''
    : !choices.some((item) => item.id === action.targetId))
    || new Set(intent.data.actions.filter((action) => action.kind !== 'create').map((action) => action.targetId)).size
      !== intent.data.actions.filter((action) => action.kind !== 'create').length) throw new PaModelError('invalid_response');
  return intent.data;
}
