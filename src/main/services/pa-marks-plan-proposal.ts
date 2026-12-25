import { randomUUID } from 'node:crypto';
import type { GradeCoursePlan } from '../../shared/contracts';
import type { PaMarksPlanProposal } from '../../shared/pa';
import { gradeCourseSchema } from '../../shared/validation';
import type { PaMarksPlanIntent } from './pa-marks-plan-intent';

export function buildPaMarksPlanProposal(accountId: string, chatId: string, semesterId: string,
  prompt: string, intent: PaMarksPlanIntent, existing: GradeCoursePlan[],
  now = new Date().toISOString()): PaMarksPlanProposal {
  if (intent.kind === 'clarify') throw new Error('The course plan needs another detail.');
  if (intent.kind === 'delete') {
    const before = existing.find((course) => course.id === intent.targetId && course.accountId === accountId);
    if (!before) throw new Error('Choose an existing Marks plan in this Profile.');
    return { id: randomUUID(), accountId, chatId, semesterId, prompt, createdAt: now,
      kind: 'delete', before, after: null, state: 'pending', applyStartedAt: null, error: null };
  }
  if (intent.targetId !== '') throw new Error('A new Marks plan cannot reuse an existing target ID.');
  const courseCode = intent.courseCode.trim().toUpperCase();
  const courseName = intent.courseName.trim();
  if (!courseCode || !courseName || intent.creditHours <= 0) {
    throw new Error('Provide the course code, name, and credit hours.');
  }
  if (existing.some((course) => course.courseCode.trim().toUpperCase() === courseCode)) {
    throw new Error('A Marks plan for this course already exists. Ask to update it instead.');
  }
  const componentWeight = intent.components.reduce((sum, component) => sum + component.weight, 0);
  if (intent.finalExamWeight < 100 && (intent.components.length === 0 || Math.abs(componentWeight - 100) > 0.01)) {
    throw new Error('Coursework components must add up to 100% of coursework.');
  }
  if (intent.finalExamWeight === 100 && intent.components.length > 0) {
    throw new Error('A course with 100% final exam weight has no coursework components.');
  }
  if (new Set(intent.components.map((component) => component.name.trim().toLocaleLowerCase())).size !== intent.components.length) {
    throw new Error('Coursework component names must be distinct.');
  }
  const after: GradeCoursePlan = {
    id: randomUUID(), accountId, courseCode, courseName,
    creditHours: intent.creditHours, targetPercent: intent.targetPercent,
    finalExamWeight: intent.finalExamWeight, projectedFinalPercent: null,
    manualGradePoint: null, componentWeightMode: 'coursework',
    components: intent.components.map((component) => ({ id: randomUUID(),
      name: component.name.trim(), weight: component.weight,
      score: null, expectedScore: null, maximum: null, confirmed: false })),
    createdAt: now, updatedAt: now,
  };
  const parsed = gradeCourseSchema.safeParse(after);
  if (!parsed.success) throw new Error('Check the course plan name, credits, target, and assessment split.');
  return { id: randomUUID(), accountId, chatId, semesterId, prompt, createdAt: now,
    kind: 'create', before: null, after: parsed.data, state: 'pending', applyStartedAt: null, error: null };
}
