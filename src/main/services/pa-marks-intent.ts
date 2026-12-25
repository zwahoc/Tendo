import { z } from 'zod';
import type { GradeCoursePlan } from '../../shared/contracts';
import type { PaMessage } from '../../shared/pa';
import { PaModelError } from './pa-model-client';
import { PA_MODEL_IDS } from './pa-model-routing';
import type { PaChatRecall } from './pa-chat-recall';

export const paMarkFieldSchema = z.enum(['courseName', 'creditHours', 'targetPercent', 'finalExamWeight',
  'projectedFinalPercent', 'manualGradePoint', 'componentName', 'componentWeight',
  'componentScore', 'componentExpectedScore', 'componentMaximum', 'componentAdd', 'componentRemove']);

export const paMarksIntentSchema = z.object({
  clarification: z.string().max(500),
  actions: z.array(z.object({
    courseId: z.string().max(100),
    componentId: z.string().max(100),
    field: paMarkFieldSchema,
    value: z.string().max(500),
  })).max(20),
});
export type PaMarksIntent = z.infer<typeof paMarksIntentSchema>;

export async function generatePaMarksIntent(key: string, prompt: string, courses: GradeCoursePlan[],
  recentMessages: PaMessage[], request: typeof fetch = fetch,
  recall: PaChatRecall = { chatActions: [], relevantPastRequests: [] }): Promise<PaMarksIntent> {
  const choices = courses.map((course) => ({ id: course.id, courseCode: course.courseCode,
    courseName: course.courseName, creditHours: course.creditHours,
    targetPercent: course.targetPercent, finalExamWeight: course.finalExamWeight,
    componentWeightMode: course.componentWeightMode ?? 'subject',
    projectedFinalPercent: course.projectedFinalPercent, manualGradePoint: course.manualGradePoint,
    components: course.components.map((component) => ({ id: component.id, name: component.name,
      weight: component.weight,
      score: component.score, expectedScore: component.expectedScore ?? null,
      maximum: component.maximum })) }));
  const body = {
    systemInstruction: { parts: [{ text: `Interpret an explicit request to edit an existing Tendo Marks course plan.
Return only exact courseId and componentId values from the supplied list. A course-level field uses an
empty componentId. Component fields require an exact componentId belonging to that course.
If the course, component, score scale, or requested value is ambiguous, ask a short clarification
and return no actions. A read-only question has no actions. Never edit official TARUMT results.
chatActions contains verified prior outcomes for references to an older change. Use only current
course and component IDs as targets; do not treat older assistant claims as verified facts.
Do not create or delete whole course plans or official records. This path can edit a course name,
credit hours, target, final-exam weight, and named coursework components. For componentAdd,
The course-level projectedFinalPercent field is the editable UI field labeled "Expected final mark".
Requests such as "finals expected mark to 70%" or "expected final exam mark to 70%" refer to
projectedFinalPercent, not finalExamWeight and not a separate coursework component. The
finalExamWeight field is the percentage weighting of the exam, not the expected score.
use an empty componentId and a JSON value such as {"name":"Quiz","weight":20}.
For componentRemove, use an exact componentId and empty value. For other component fields,
use the exact componentId. After all changes, coursework component weights must total 100%
when componentWeightMode is coursework and the final exam is less than 100%.
Use a numeric string for marks/percentages/credit hours, and an empty string to clear optional marks.
These are proposals, not saved changes.` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ request: prompt, courses: choices,
      recentChat: recentMessages.slice(-6).map((message) => ({ role: message.role, text: message.text.slice(0, 600) })),
      chatActions: recall.chatActions, relevantPastRequests: recall.relevantPastRequests }) }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 1_536,
      responseSchema: { type: 'OBJECT', properties: {
        clarification: { type: 'STRING' }, actions: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
          courseId: { type: 'STRING' }, componentId: { type: 'STRING' },
          field: { type: 'STRING', enum: paMarkFieldSchema.options }, value: { type: 'STRING' },
        }, required: ['courseId', 'componentId', 'field', 'value'] } },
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
  const intent = paMarksIntentSchema.safeParse(parsed);
  if (!intent.success || intent.data.actions.some((action) => {
    const course = choices.find((candidate) => candidate.id === action.courseId);
    const componentField = action.field.startsWith('component');
    return !course || (componentField
      ? action.field === 'componentAdd' ? action.componentId !== ''
        : !course.components.some((component) => component.id === action.componentId)
      : action.componentId !== '');
  })) throw new PaModelError('invalid_response');
  return intent.data;
}
