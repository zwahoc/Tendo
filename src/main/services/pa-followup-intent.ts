import { z } from 'zod';
import type { ExamRecord, PlannerItem } from '../../shared/contracts';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';
import { paMalaysiaNow } from './pa-time';
import type { PaMessage } from '../../shared/pa';
import type { PaChatRecall } from './pa-chat-recall';

export const paFollowUpIntentSchema = z.object({
  condition: z.enum(['time', 'exam_venue', 'exam_seating', 'exam_index', 'clarify']),
  text: z.string().trim().max(300),
  dueAt: z.string().max(80),
  courseCode: z.string().max(30),
  clarification: z.string().max(500),
});
export type PaFollowUpIntent = z.infer<typeof paFollowUpIntentSchema>;

export async function generatePaFollowUpIntent(key: string, prompt: string,
  planner: PlannerItem[], exams: ExamRecord[], request: typeof fetch = fetch,
  recentChat: PaMessage[] = [], recall: PaChatRecall = { chatActions: [], relevantPastRequests: [] }): Promise<PaFollowUpIntent> {
  const choices = planner.filter((item) => item.type === 'final_exam').map((item) => ({
    title: item.title, courseCode: item.courseCode, dueDate: item.dueDate, dueTime: item.dueTime,
  }));
  const official = exams.map((exam) => ({ courseCode: exam.courseCode, title: exam.courseName,
    examDate: exam.examDate, startTime: exam.startTime, venue: exam.venue,
    seatingRange: exam.seatingRange, candidateIndex: exam.candidateIndex }));
  const now = paMalaysiaNow();
  const body = {
    systemInstruction: { parts: [{ text: `Interpret an explicit user request for one Tendo AI follow-up.
For a fixed reminder, use condition time and a precise RFC3339 dueAt with +08:00 Malaysia offset.
If the date, clock time, event, or reminder subject is missing or ambiguous, ask a concise
question with condition clarify. A request such as "give me a follow-up in 5 minutes" supplies
a time but no subject, so ask what to remind the user about. Never invent a generic subject
such as "follow up", "check in", or "remind me" from the request itself.
A concrete requested action after "to", such as "check my notes" in "remind me to check my
notes in 5 minutes", is a complete reminder subject. Set text to that action and condition
to time; do not ask the user to repeat a subject they already supplied.
If recentChat shows Tendo asking for one missing follow-up detail, interpret the user's short
reply together with that earlier request. Preserve its stated time or condition. Ask only if
the reply still leaves a detail missing.
Use relevantPastRequests to recover an older user request by topic; do not treat an older
assistant claim as proof a follow-up was saved.
For "tell me when exam venue/seating/Index No is released", choose exam_venue,
exam_seating, or exam_index and one exact courseCode from listed Planner or official exams.
Do not invent a course code, exam date, or time. A condition follow-up fires once when
TARUMT data actually contains the requested field. Keep text short and useful.
Current instant UTC: ${now.instantUtc}. Current Malaysia local date and time:
${now.localDateTime}. Interpret "today" and relative minutes in Malaysia time.
This is a proposal, not a saved follow-up.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt,
      finalExamPlanner: choices, officialExams: official,
      recentChat: recentChat.slice(-6).map((message) => ({ role: message.role, text: message.text.slice(0, 600) })),
      chatActions: recall.chatActions, relevantPastRequests: recall.relevantPastRequests }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 512,
      responseSchema: { type: 'OBJECT', properties: {
        condition: { type: 'STRING', enum: ['time', 'exam_venue', 'exam_seating', 'exam_index', 'clarify'] },
        text: { type: 'STRING' }, dueAt: { type: 'STRING' }, courseCode: { type: 'STRING' },
        clarification: { type: 'STRING' },
      }, required: ['condition', 'text', 'dueAt', 'courseCode', 'clarification'] } },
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
  const intent = paFollowUpIntentSchema.safeParse(parsed);
  if (!intent.success) throw new PaModelError('invalid_response');
  if (intent.data.condition.startsWith('exam_')) {
    const listed = new Set([...choices.map((item) => item.courseCode), ...official.map((item) => item.courseCode)]
      .filter((code): code is string => Boolean(code)));
    if (!listed.has(intent.data.courseCode)) throw new PaModelError('invalid_response');
  }
  return intent.data;
}
