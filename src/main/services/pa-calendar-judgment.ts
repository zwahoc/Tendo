import { z } from 'zod';
import type { PaContextPacket } from './pa-context';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS, type PaModelId } from './pa-model-routing';

const eventJudgmentSchema = z.object({
  ref: z.string(),
  academic: z.enum(['related', 'unrelated', 'uncertain']),
  time: z.enum(['busy', 'reminder', 'uncertain']),
});
const changeJudgmentSchema = z.object({
  ref: z.string(),
  academic: z.enum(['related', 'unrelated', 'uncertain']),
});
const judgmentSchema = z.object({
  kind: z.enum(['brief', 'catch_up', 'planning', 'other']),
  scope: z.enum(['academic', 'all', 'ask']),
  clarification: z.string().max(300),
  events: z.array(eventJudgmentSchema),
  changes: z.array(changeJudgmentSchema),
});

export type PaCalendarJudgment = z.infer<typeof judgmentSchema>;
export type PaCalendarPurpose = 'chat' | 'scheduled_brief' | 'planning';

function candidateText(body: unknown): string | null {
  const data = body as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return data?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim() || null;
}

export async function judgePaCalendarContext(
  key: string,
  purpose: PaCalendarPurpose,
  question: string,
  context: PaContextPacket,
  request: typeof fetch = fetch,
  modelId: PaModelId = PA_MODEL_IDS.ordinary,
): Promise<PaCalendarJudgment> {
  const eventRefs = context.calendarEvents.map((event, index) => ({ ref: `e${index}`, ...event }));
  const changeRefs = context.changes.filter((change) => change.entityType === 'pa_calendar_event')
    .map((change, index) => ({ ref: `c${index}`, ...change }));
  const instructions = `You are making two independent judgments about Google Calendar data for Tendo AI.
Academic relevance: related means a class, exam, coursework, study session, university event, or another
academic commitment, even when it is in a personal Calendar. Unrelated personal events are excluded from
an academic brief or catch-up. Time occupancy: busy means the user must reserve the event's time; reminder
means a notification, deadline marker, birthday, or task that does not occupy that entire slot. "Cancel grab
unlimited" is a reminder, not a busy appointment. A dentist appointment is busy. Academic relevance does
not imply busy, and an unrelated personal appointment can still be busy. Use uncertain for time occupancy
only if the title, details, and Calendar metadata genuinely do not resolve it. Do not mark every event
uncertain. Google transparency=transparent is a strong signal of free time; opaque is often a default,
so a clearly worded reminder can still be nonblocking.
For chat scope, interpret the user's request and recent chat: ordinary "brief me" and "catch me up" are
academic by default; "everything happening next week" and explicit personal Calendar requests include
personal events. Ask only when the intended scope genuinely cannot be inferred. For scheduled_brief,
scope is always academic. For planning, focus on time occupancy. Label every supplied event and change
exactly once using the provided refs. Do not invent refs or omit one.`;
  const body = {
    systemInstruction: { parts: [{ text: instructions }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({
      purpose, question, recentChat: context.recentChat.slice(-4), memories: context.memories,
      academicRecords: { courses: context.courses, planner: context.planner, exams: context.exams },
      events: eventRefs.map((event) => ({ ref: event.ref, summary: event.summary,
        description: event.description, location: event.location, startsAt: event.startsAt,
        endsAt: event.endsAt, transparency: event.transparency })),
      changes: changeRefs.map((change) => ({ ref: change.ref, title: change.title,
        kind: change.kind, observedAt: change.observedAt })),
    }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 2_048,
      responseSchema: { type: 'OBJECT', properties: {
        kind: { type: 'STRING', enum: ['brief', 'catch_up', 'planning', 'other'] },
        scope: { type: 'STRING', enum: ['academic', 'all', 'ask'] }, clarification: { type: 'STRING' },
        events: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
          ref: { type: 'STRING' }, academic: { type: 'STRING', enum: ['related', 'unrelated', 'uncertain'] },
          time: { type: 'STRING', enum: ['busy', 'reminder', 'uncertain'] },
        }, required: ['ref', 'academic', 'time'] } },
        changes: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
          ref: { type: 'STRING' }, academic: { type: 'STRING', enum: ['related', 'unrelated', 'uncertain'] },
        }, required: ['ref', 'academic'] } },
      }, required: ['kind', 'scope', 'clarification', 'events', 'changes'] } },
  };
  let response: Response;
  try {
    response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body), signal: AbortSignal.timeout(45_000),
    });
  } catch { throw new PaModelError('network'); }
  if (response.status === 401 || response.status === 403) throw new PaModelError('rejected_key');
  if (response.status === 429) {
    const detail = await response.text();
    const reason = /PerDay|RPD|requests per day|per day/i.test(detail) ? 'daily_limit' : 'minute_limit';
    if (reason === 'daily_limit' && modelId === PA_MODEL_IDS.ordinary) {
      return judgePaCalendarContext(key, purpose, question, context, request, PA_MODEL_IDS.complex);
    }
    throw new PaModelError(reason);
  }
  if (!response.ok) throw new PaModelError('unavailable');
  let parsed: unknown;
  try { parsed = JSON.parse(candidateText(await response.json()) ?? ''); }
  catch { throw new PaModelError('invalid_response'); }
  const judgment = judgmentSchema.safeParse(parsed);
  if (!judgment.success) throw new PaModelError('invalid_response');
  const expectedEvents = new Set(eventRefs.map((event) => event.ref));
  const expectedChanges = new Set(changeRefs.map((change) => change.ref));
  if (judgment.data.events.length !== expectedEvents.size || judgment.data.changes.length !== expectedChanges.size
    || judgment.data.events.some((item) => !expectedEvents.delete(item.ref))
    || judgment.data.changes.some((item) => !expectedChanges.delete(item.ref))) {
    throw new PaModelError('invalid_response');
  }
  return judgment.data;
}

export function selectPaCalendarContext(context: PaContextPacket, judgment: PaCalendarJudgment,
  scope: 'academic' | 'all'): PaContextPacket {
  if (scope === 'all') return { ...context, responseScope: scope, recentChat: [] };
  const includedEvents = new Set(judgment.events.flatMap((item) => item.academic === 'related' ? [item.ref] : []));
  const includedChanges = new Set(judgment.changes.flatMap((item) => item.academic === 'related' ? [item.ref] : []));
  let calendarChangeIndex = 0;
  return { ...context, responseScope: scope,
    calendarEvents: context.calendarEvents.filter((_event, index) => includedEvents.has(`e${index}`)),
    changes: context.changes.filter((change) => change.entityType !== 'pa_calendar_event'
      || includedChanges.has(`c${calendarChangeIndex++}`)),
    recentChat: [],
  };
}
