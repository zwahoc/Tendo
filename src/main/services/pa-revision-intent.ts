import { z } from 'zod';
import type { PlannerItem } from '../../shared/contracts';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';
import { paStudyWindowSchema, paStudyWindowParameters } from './pa-study-intent';

export const paRevisionIntentSchema = z.object({
  examPlannerIds: z.array(z.string().min(1)).min(1).max(4),
  sessionsPerExam: z.number().int().min(1).max(4),
  durationMinutes: z.number().int().min(30).max(180),
  clarification: z.string().max(400),
  window: paStudyWindowSchema.optional(),
});

export type PaRevisionIntent = z.infer<typeof paRevisionIntentSchema>;

export async function generatePaRevisionIntent(key: string, prompt: string, exams: PlannerItem[],
  request: typeof fetch = fetch): Promise<PaRevisionIntent> {
  const choices = exams.filter((item) => item.type === 'final_exam').map((item) => ({
    id: item.id, title: item.title, courseCode: item.courseCode, examDate: item.dueDate,
    examTime: item.dueTime, notes: item.notes.slice(0, 400),
  }));
  if (choices.length === 0) throw new PaModelError('invalid_response');
  const body = {
    systemInstruction: { parts: [{ text: `Interpret a request to schedule revision sessions before Final Exams in Tendo.
Choose only exact exam Planner IDs from the supplied list. If the user names two finals, choose those two.
If the request is ambiguous, return a short clarification question. Do not invent a course, exam,
chapter list, timetable, or Google Calendar permission. Default to two sessions per exam of 60 minutes
when the user gives no amount or duration. Encode explicit dates and applicable saved time preferences
in window. An explicit current exception takes priority. This output is an intent, not a completed schedule.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ prompt, exams: choices }) }] }],
    generationConfig: {
      responseMimeType: 'application/json', maxOutputTokens: 512,
      responseSchema: { type: 'OBJECT', properties: {
        examPlannerIds: { type: 'ARRAY', items: { type: 'STRING' } },
        sessionsPerExam: { type: 'INTEGER' }, durationMinutes: { type: 'INTEGER' },
        clarification: { type: 'STRING' },
        window: paStudyWindowParameters,
      }, required: ['examPlannerIds', 'sessionsPerExam', 'durationMinutes', 'clarification'] },
    },
  };
  let response: Response;
  try {
    response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${PA_MODEL_IDS.ordinary}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body), signal: AbortSignal.timeout(45_000),
    });
  } catch { throw new PaModelError('network'); }
  if (response.status === 401 || response.status === 403) throw new PaModelError('rejected_key');
  if (response.status === 429) throw new PaModelError('minute_limit');
  if (!response.ok) throw new PaModelError('unavailable');
  let parsed: unknown;
  try {
    const json = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    parsed = JSON.parse(json.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? '');
  } catch { throw new PaModelError('invalid_response'); }
  const result = paRevisionIntentSchema.safeParse(parsed);
  if (!result.success || result.data.examPlannerIds.some((id) => !choices.some((item) => item.id === id))
    || new Set(result.data.examPlannerIds).size !== result.data.examPlannerIds.length) {
    throw new PaModelError('invalid_response');
  }
  return result.data;
}
