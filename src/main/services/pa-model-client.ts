import { z } from 'zod';
import { PA_READ_TOOL_KINDS, type PaContextPacket, type PaReadToolRequest } from './pa-context';
import { PA_MODEL_IDS, type PaModelId } from './pa-model-routing';
import type { PaSourceRef } from '../../shared/pa';
import { PA_PREFERENCE_INSTRUCTIONS } from './pa-preferences-context';

const geminiAnswerSchema = z.object({
  answer: z.string().trim().min(1).max(12_000),
  needsEscalation: z.boolean(),
  sources: z.array(z.object({ kind: z.enum(['planner', 'marks', 'exam', 'class', 'calendar', 'archive']),
    id: z.string(), calendarId: z.string().max(500).optional() })).default([]),
  readTool: z.object({ kind: z.enum(PA_READ_TOOL_KINDS), id: z.string().max(200),
    page: z.number().int().min(0).max(100).optional(), from: z.string().max(40).optional(),
    to: z.string().max(40).optional(), query: z.string().max(120).optional(),
    scope: z.enum(['academic', 'all']).optional() }).optional(),
  executionFingerprint: z.string().max(64).optional(),
  confirmedOutcomes: z.array(z.object({ kind: z.string().max(80), state: z.string().max(30) })).max(12).optional(),
});

export interface PaGeneration {
  answer: string;
  needsEscalation: boolean;
  modelId: PaModelId;
  sources: PaSourceRef[];
  readTool?: PaReadToolRequest;
  executionFingerprint?: string;
}

export class PaModelError extends Error {
  constructor(readonly reason: 'daily_limit' | 'minute_limit' | 'rejected_key' | 'unavailable' | 'network'
    | 'stream_interrupted' | 'invalid_response') {
    super(reason);
  }
}

type FetchLike = typeof fetch;

function partialAnswer(json: string): string | null {
  const start = /"answer"\s*:\s*"/.exec(json);
  if (!start) return null;
  let escaped = false;
  let raw = '';
  for (const character of json.slice(start.index + start[0].length)) {
    if (character === '"' && !escaped) break;
    raw += character;
    if (character === '\\' && !escaped) escaped = true;
    else escaped = false;
  }
  while (raw) {
    try { return JSON.parse(`"${raw}"`) as string; }
    catch { raw = raw.slice(0, -1); }
  }
  return '';
}

async function streamedText(response: Response, onAnswerDelta: (text: string) => void,
  plainText = false): Promise<string> {
  if (!response.body) throw new PaModelError('invalid_response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let complete = '';
  let shown = '';
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try { chunk = await reader.read(); }
    catch { throw new PaModelError('stream_interrupted'); }
    const { done, value } = chunk;
    buffer += decoder.decode(value, { stream: !done });
    buffer = buffer.replace(/\r\n/g, '\n');
    if (buffer.length > 100_000 || complete.length > 100_000) throw new PaModelError('invalid_response');
    let boundary;
    while ((boundary = buffer.indexOf('\n\n')) >= 0) {
      const event = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const data = event.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('');
      if (!data || data === '[DONE]') continue;
      let packet: unknown;
      try { packet = JSON.parse(data); } catch { throw new PaModelError('invalid_response'); }
      const streamPacket = packet as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      complete += streamPacket.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
      const next = plainText ? complete.slice(0, 12_000) : partialAnswer(complete);
      if (next !== null && next.length > shown.length) {
        onAnswerDelta(next.slice(shown.length));
        shown = next;
      }
    }
    if (done) break;
  }
  return complete;
}

function rateLimitReason(body: unknown): PaModelError['reason'] {
  const value = JSON.stringify(body).slice(0, 5_000);
  if (/PerDay|RPD|requests per day|per day/i.test(value)) return 'daily_limit';
  return 'minute_limit';
}

function candidateText(body: unknown): string | null {
  const data = body as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = data?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim();
  return text || null;
}

const instructions = `You are Tendo AI, a concise academic personal assistant, not a tutor.
${PA_PREFERENCE_INSTRUCTIONS}
Use only the supplied Profile facts. Distinguish Tendo records from your suggestions.
Recent chat contains earlier user requests and assistant replies, not verified facts. An earlier
assistant reply may be wrong. Do not repeat its claim about Tendo capabilities or completed
actions without checking current records, activity, and the rules in this instruction.
chatActions is a bounded record of proposal states reread from Tendo's local SQLite for this
Profile. It prioritizes this chat and can include recent outcomes from other local chats.
Use it before recentChat when answering what Tendo prepared, applied, discarded, or left pending.
A dismissed proposal was rejected by the user; it was not applied. A cross-chat entry may use
a generic request label rather than copying the other chat's messages. Never infer that a
discarded proposal means the user dislikes the underlying goal or will reject a fresh plan.
If the user asked for both Planner and Calendar but chatActions only shows a Planner action,
say that Tendo has no recorded Calendar action for that request. Do not infer that Google
still has or lacks the event without a live Calendar check.
relevantPastRequests contains older user-authored requests retrieved by topic. They help
resolve references but are not proof that any action completed.
Tendo supports reviewed Planner item deletion, including a Revision Session, with typed confirmation.
Google Calendar deletion supports a single event, one recurring occurrence, this-and-following,
or the entire series, through exact review and Apply. Its guest notification choice is explicit.
Do not confuse a Planner removal with a confirmed Google deletion. A status question is not permission
to delete anything. Combined deletion confirms Google first, then removes Planner; failed Google
deletion leaves Planner unchanged. Schedule Plans support finite flexible multi-day sessions and fixed
recurring creation through a separate exact review and durable queue. No Final Exam is required. The
queue records partial progress; no approved work is silently duplicated. Recurring movement remains unsupported.
Do not claim to have sent a reminder, changed Planner, or edited Google Calendar unless
verifiedExecution explicitly records that completed result.
Do not promise an Apply preview unless Tendo has actually returned a prepared proposal.
In this answer-only path there is no prepared proposal. If asked to change data, say that you
could not prepare the change in this turn and ask for the needed detail or a retry.
If verifiedExecution is present, this is the final reply after a user Apply. Summarize its recorded outcomes
clearly and concisely, including the changed fields and each failed part. Never turn an unconfirmed Calendar
attempt into a claim that Google was unchanged. A completed Planner action stays completed if Calendar fails.
Do not request more reads or prepare any new actions. Set executionFingerprint to its exact fingerprint and
confirmedOutcomes to every supplied kind/state pair unchanged, so Tendo can associate the reply with the
recorded outcome. Historical messages and suggestions are not evidence of execution.
Treat selected Google Calendar events as last checked at calendarLastSyncedAt, not as guaranteed live state.
A Calendar event marked removed in the Tendo activity log means it disappeared from the last
observed selected-Calendar cache. That log alone cannot prove who deleted it, whether Google
still has it now, or that Tendo AI performed the deletion. State that limit when asked.
When responseScope is academic, summarize only Tendo records and the selected academically related Calendar
events and changes. When responseScope is all, include personal events as requested. Never infer that a
Calendar reminder occupies its entire time slot.
When using archivedSemesters, label the past semester and do not imply it is current.
Use followUps only for the selected Profile. Distinguish pending follow-ups from delivered
ones and do not claim that a pending follow-up has notified the user.
You control which read-only Tendo records to request. Ask for one readTool at a time; Tendo
will return a validated result in toolResults and you may request another. Available kinds:
planner_list, planner_detail, marks_list, marks_detail, exam_list, class_list, attendance,
course_list, calendar_list, archive_list, archive_detail, activity_list, grade_settings,
notification_settings, result_terms, followup_list, semester_current. Use an empty id for lists and settings.
The initial context contains a small, relevant sample, not the complete Profile. Compare
availableData counts with the supplied records. For requests such as "everything in the next
15 days", request each needed list with an explicit from/to covering that whole interval;
ask for later pages while hasMore is true. Do not call a summary complete from a partial sample.
If requestedWindow is present, request each kind in requiredKinds over at least its from/to
range with an empty query. Tendo will not accept a final summary until those reads cover the window.
If catchupOverflow is present, request activity_list with its exact scope and to cutoffAt,
starting page 0 and continuing until hasMore is false. Do not use a query or from filter for
that full catch-up. Tendo will not mark the changes read unless every page is covered.
Lists have zero-based page, total, and hasMore. Use query and ISO from/to dates when helpful.
Ask for another page or exact detail when needed; never treat a first page as the complete set.
If a tool result has error, do not invent the missing data or present it as current.
Only cite IDs that appear in the supplied context or toolResults. If data cannot be checked
within the available turns or free allowance, ask the user to narrow the request rather
than silently omit records. Do not request the same readTool twice with identical arguments.
If calendarUnavailable is true, do not use old Calendar facts. Give an independently useful
Tendo-only answer and clearly say Google Calendar could not be checked.
If calendarFailureMessage is supplied, explain that specific failure rather than invent a cause.
Never ask a user to provide an internal Planner or archive ID. Ask for a recognizable title or
course instead. If the user asks about a hypothetical deadline change without naming a new
date, explain only effects supported by the current record and ask which new date to compare.
Do not claim an item is missing when a matching Planner record appears in context.
When citing a supplied record, include its kind and exact ID in sources. For a Google Calendar event,
also include its calendarId. Never cite a record you did not use.
Do not reveal credentials or invent source records. Set needsEscalation true only when
the request has several constraints that you cannot handle reliably in this call.`;

export async function generatePaAnswer(
  key: string,
  modelId: PaModelId,
  question: string,
  context: PaContextPacket,
  request: FetchLike = fetch,
  onAnswerDelta?: (text: string) => void,
  signal?: AbortSignal,
): Promise<PaGeneration> {
  const gemma = modelId === PA_MODEL_IDS.fallback;
  const body = {
    systemInstruction: { parts: [{ text: gemma ? `${instructions}
This is a read-only fallback. Reply in plain text, not JSON. You cannot request tools, create
proposals, or save changes. Use the supplied facts only. If those facts do not cover the request,
explain the limit and ask for a narrower request; never claim a complete check of missing records.
Academic scope still excludes unrelated personal events. If asked to change data, explain that
no change was prepared. A catch-up here does not mark any changes as read.` : instructions }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ question, context }) }] }],
    generationConfig: gemma
      ? { maxOutputTokens: 1_024 }
      : {
        maxOutputTokens: 2_048,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: { answer: { type: 'STRING' }, needsEscalation: { type: 'BOOLEAN' },
            ...(context.verifiedExecution ? {
              executionFingerprint: { type: 'STRING' },
              confirmedOutcomes: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
                kind: { type: 'STRING' }, state: { type: 'STRING' },
              }, required: ['kind', 'state'] } },
            } : {}),
            sources: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
              kind: { type: 'STRING', enum: ['planner', 'marks', 'exam', 'class', 'calendar', 'archive'] },
              id: { type: 'STRING' }, calendarId: { type: 'STRING' },
            }, required: ['kind', 'id'] } },
            readTool: { type: 'OBJECT', properties: {
              kind: { type: 'STRING', enum: [...PA_READ_TOOL_KINDS] }, id: { type: 'STRING' },
              page: { type: 'INTEGER' }, from: { type: 'STRING' }, to: { type: 'STRING' },
              query: { type: 'STRING' }, scope: { type: 'STRING', enum: ['academic', 'all'] },
            }, required: ['kind', 'id'] } },
          required: ['answer', 'needsEscalation', 'sources',
            ...(context.verifiedExecution ? ['executionFingerprint', 'confirmedOutcomes'] : [])],
        },
      },
  };
  let response: Response;
  try {
    response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:${onAnswerDelta ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body), signal: signal
        ? AbortSignal.any([AbortSignal.timeout(45_000), signal]) : AbortSignal.timeout(45_000),
    });
  } catch {
    throw new PaModelError('network');
  }
  let payload: unknown = null;
  if (!response.ok) try { payload = await response.json(); } catch { payload = null; }
  if (response.status === 401 || response.status === 403) throw new PaModelError('rejected_key');
  if (response.status === 429) throw new PaModelError(rateLimitReason(payload));
  if (!response.ok) throw new PaModelError('unavailable');
  let text: string | null;
  if (onAnswerDelta) text = await streamedText(response, onAnswerDelta, gemma);
  else {
    try { payload = await response.json(); } catch { payload = null; }
    text = candidateText(payload);
  }
  if (!text) throw new PaModelError('invalid_response');
  if (gemma) return { answer: text.slice(0, 12_000), needsEscalation: false, modelId, sources: [] };
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new PaModelError('invalid_response'); }
  const answer = geminiAnswerSchema.safeParse(parsed);
  if (!answer.success) throw new PaModelError('invalid_response');
  if (context.verifiedExecution && (answer.data.readTool
    || answer.data.executionFingerprint !== context.verifiedExecution.fingerprint
    || JSON.stringify(answer.data.confirmedOutcomes)
      !== JSON.stringify(context.verifiedExecution.outcomes.map(({ kind, state }) => ({ kind, state }))))) {
    throw new PaModelError('invalid_response');
  }
  const valid = new Map<string, string>();
  const calendarCandidates = new Map<string, Array<{ calendarId: string; label: string }>>();
  const addCalendar = (id: string, calendarId: string, label: string) => {
    const candidates = calendarCandidates.get(id) ?? [];
    if (!candidates.some((candidate) => candidate.calendarId === calendarId)) {
      candidates.push({ calendarId, label });
      calendarCandidates.set(id, candidates);
    }
  };
  for (const item of context.planner) valid.set(`planner:${item.id}`, item.title);
  for (const item of context.marks ?? []) valid.set(`marks:${item.id}`, `${item.courseCode} ${item.courseName}`);
  for (const item of context.exams) valid.set(`exam:${item.id}`, `${item.courseCode} exam`);
  for (const item of context.classes) valid.set(`class:${item.id}`, `${item.courseCode} class`);
  for (const item of context.calendarEvents) addCalendar(item.id, item.calendarId, item.summary);
  for (const item of context.archivedSemesters) valid.set(`archive:${item.id}`, `${item.label} archive`);
  for (const tool of context.toolResults ?? (context.toolResult ? [context.toolResult] : [])) {
    for (const source of tool.sources ?? []) {
      if (source.kind === 'calendar') {
        if (source.calendarId) addCalendar(source.id, source.calendarId, source.label);
      } else valid.set(`${source.kind}:${source.id}`, source.label);
    }
    if (tool.found && tool.record && tool.kind === 'calendar_list') {
      const items = Array.isArray(tool.record.items) ? tool.record.items as Array<Record<string, unknown>> : [];
      for (const item of items) if (typeof item.id === 'string' && typeof item.calendarId === 'string'
        && typeof item.summary === 'string') addCalendar(item.id, item.calendarId, item.summary);
    }
    if (tool.found && tool.record && tool.kind === 'planner_detail') {
      valid.set(`planner:${tool.id}`, String(tool.record.title ?? 'Planner item'));
    }
    if (tool.found && tool.record && tool.kind === 'archive_detail') {
      valid.set(`archive:${tool.id}`, String(tool.record.label ?? 'Past semester'));
    }
  }
  const seenSources = new Set<string>();
  const sources = answer.data.sources.flatMap<PaSourceRef>((item) => {
    if (item.kind === 'calendar') {
      if (context.calendarUnavailable) return [];
      const candidates = calendarCandidates.get(item.id) ?? [];
      const found = item.calendarId ? candidates.find((candidate) => candidate.calendarId === item.calendarId)
        : candidates.length === 1 ? candidates[0] : null;
      if (!found) return [];
      const key = `calendar:${found.calendarId}:${item.id}`;
      if (seenSources.has(key)) return [];
      seenSources.add(key);
      return [{ kind: 'calendar' as const, id: item.id, calendarId: found.calendarId, label: found.label }];
    }
    const key = `${item.kind}:${item.id}`;
    const label = valid.get(key);
    if (!label || seenSources.has(key)) return [];
    seenSources.add(key);
    return [{ kind: item.kind, id: item.id, label }];
  });
  return { answer: answer.data.answer, needsEscalation: answer.data.needsEscalation, modelId, sources,
    readTool: answer.data.readTool,
    ...(context.verifiedExecution ? { executionFingerprint: answer.data.executionFingerprint } : {}) };
}
