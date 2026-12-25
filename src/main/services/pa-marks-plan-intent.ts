import { z } from 'zod';
import type { GradeCoursePlan } from '../../shared/contracts';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';

export const paMarksPlanIntentSchema = z.object({
  kind: z.enum(['create', 'delete', 'clarify']),
  clarification: z.string().max(500),
  targetId: z.string().max(100),
  courseCode: z.string().max(30),
  courseName: z.string().max(160),
  creditHours: z.number().min(0).max(30),
  targetPercent: z.number().min(0).max(100),
  finalExamWeight: z.number().min(0).max(100),
  components: z.array(z.object({ name: z.string().min(1).max(160), weight: z.number().min(0).max(100) })).max(30),
});
export type PaMarksPlanIntent = z.infer<typeof paMarksPlanIntentSchema>;

export async function generatePaMarksPlanIntent(key: string, prompt: string, existing: GradeCoursePlan[],
  request: typeof fetch = fetch): Promise<PaMarksPlanIntent> {
  const choices = existing.map((course) => ({ id: course.id, courseCode: course.courseCode,
    courseName: course.courseName, creditHours: course.creditHours }));
  const body = {
    systemInstruction: { parts: [{ text: `Interpret a request to create or delete ONE user-owned Tendo Marks course plan.
Return clarify if the request concerns official TARUMT results, several plans, or an ambiguous course.
For delete, return the exact targetId from existing plans, and leave create fields empty or zero.
For create, targetId is empty. Require the course code, course name, credit hours, target percentage,
final-exam weight, and coursework component names with percentages of COURSEWORK. If any are missing,
ask one short question and return kind clarify. Do not invent weights or credit hours. Coursework
component weights must sum to 100 when final-exam weight is below 100. If final-exam weight is 100,
components may be empty. Do not include scores yet. Tendo validates every field again before review.
Never claim that a course plan was created or deleted. Official results are always read-only.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt, existing: choices }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 1_024,
      responseSchema: { type: 'OBJECT', properties: {
        kind: { type: 'STRING', enum: ['create', 'delete', 'clarify'] }, clarification: { type: 'STRING' },
        targetId: { type: 'STRING' }, courseCode: { type: 'STRING' }, courseName: { type: 'STRING' },
        creditHours: { type: 'NUMBER' }, targetPercent: { type: 'NUMBER' }, finalExamWeight: { type: 'NUMBER' },
        components: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
          name: { type: 'STRING' }, weight: { type: 'NUMBER' },
        }, required: ['name', 'weight'] } },
      }, required: ['kind', 'clarification', 'targetId', 'courseCode', 'courseName',
        'creditHours', 'targetPercent', 'finalExamWeight', 'components'] } },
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
  const intent = paMarksPlanIntentSchema.safeParse(parsed);
  if (!intent.success) throw new PaModelError('invalid_response');
  if (intent.data.kind === 'delete' && !choices.some((course) => course.id === intent.data.targetId)) {
    throw new PaModelError('invalid_response');
  }
  if (intent.data.kind === 'create' && intent.data.targetId !== '') throw new PaModelError('invalid_response');
  return intent.data;
}
