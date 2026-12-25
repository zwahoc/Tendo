import { randomUUID } from 'node:crypto';
import type { GradeCoursePlan } from '../../shared/contracts';
import type { PaMarksBatch } from '../../shared/pa';
import { gradeCourseSchema } from '../../shared/validation';
import type { PaMarksIntent } from './pa-marks-intent';

function markValue(value: string, maximum: number, optional: boolean): number | null {
  if (optional && value.trim() === '') return null;
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(value.trim())) throw new Error('Enter a numeric mark without a percent sign.');
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > maximum) throw new Error(`The mark must be between 0 and ${maximum}.`);
  return number;
}

export function buildPaMarksBatch(accountId: string, chatId: string, semesterId: string, prompt: string,
  intent: PaMarksIntent, courses: GradeCoursePlan[], now = new Date().toISOString()): PaMarksBatch {
  if (!intent.actions.length) throw new Error('No Marks changes were proposed.');
  const byCourse = new Map<string, GradeCoursePlan>();
  const fieldsSeen = new Set<string>();
  for (const [index, action] of intent.actions.entries()) {
    const original = courses.find((course) => course.id === action.courseId);
    if (!original || original.accountId !== accountId) throw new Error('Choose an existing course plan in this Profile.');
    const componentField = action.field.startsWith('component');
    if (componentField ? action.field === 'componentAdd' ? action.componentId !== ''
      : !original.components.some((component) => component.id === action.componentId)
      : action.componentId !== '') throw new Error('Choose an existing coursework component of this course, or leave its ID empty for a course-level change.');
    const changeKey = `${action.courseId}\0${action.componentId}\0${action.field === 'componentAdd' ? `${action.field}:${index}` : action.field}`;
    if (fieldsSeen.has(changeKey)) throw new Error('One Marks field cannot have two proposed values.');
    fieldsSeen.add(changeKey);
    const current = byCourse.get(original.id) ?? structuredClone(original);
    const components = current.components.map((component) => ({ ...component }));
    let updated: GradeCoursePlan = { ...current, components };
    if (action.field === 'courseName') {
      updated.courseName = action.value.trim();
    } else if (action.field === 'creditHours') {
      updated.creditHours = markValue(action.value, 30, false)!;
    } else if (action.field === 'targetPercent') {
      updated.targetPercent = markValue(action.value, 100, false)!;
    } else if (action.field === 'finalExamWeight') {
      updated.finalExamWeight = markValue(action.value, 100, false)!;
    } else if (action.field === 'projectedFinalPercent') {
      updated.projectedFinalPercent = markValue(action.value, 100, true);
    } else if (action.field === 'manualGradePoint') {
      updated.manualGradePoint = markValue(action.value, 4, true);
    } else if (action.field === 'componentAdd') {
      let parsed: unknown;
      try { parsed = JSON.parse(action.value); } catch { throw new Error('A new coursework component needs a name and weight.'); }
      const candidate = parsed as { name?: unknown; weight?: unknown } | null;
      if (!candidate || typeof candidate.name !== 'string' || !candidate.name.trim()
        || candidate.name.trim().length > 160 || typeof candidate.weight !== 'number'
        || !Number.isFinite(candidate.weight) || candidate.weight < 0 || candidate.weight > 100) {
        throw new Error('A new coursework component needs a name and weight from 0 to 100%.');
      }
      components.push({ id: randomUUID(), name: candidate.name.trim(), weight: candidate.weight,
        score: null, expectedScore: null, maximum: null, confirmed: false });
    } else if (action.field === 'componentRemove') {
      if (action.value.trim()) throw new Error('Remove a coursework component by its exact ID.');
      updated = { ...updated, components: components.filter((component) => component.id !== action.componentId) };
    } else {
      const component = components.find((candidate) => candidate.id === action.componentId);
      if (!component) throw new Error('Choose an existing coursework component.');
      if (action.field === 'componentName') component.name = action.value.trim();
      const value = action.field === 'componentName' ? null : markValue(action.value,
        action.field === 'componentWeight' ? 100 : 10_000, action.field !== 'componentWeight');
      if (action.field === 'componentWeight') component.weight = value!;
      if (action.field === 'componentScore') component.score = value;
      if (action.field === 'componentExpectedScore') component.expectedScore = value;
      if (action.field === 'componentMaximum') {
        if (value !== null && value <= 0) throw new Error('A component maximum must be greater than zero.');
        component.maximum = value;
      }
    }
    updated = { ...updated, updatedAt: now };
    byCourse.set(original.id, updated);
  }
  const items = [...byCourse.values()].map((after) => {
    const before = courses.find((course) => course.id === after.id)!;
    if (after.components.some((component) => (component.score !== null || component.expectedScore != null)
      && component.maximum === null)) throw new Error('A coursework mark needs its Out of value.');
    if (after.components.some((component) => component.maximum !== null
      && ((component.score ?? 0) > component.maximum || (component.expectedScore ?? 0) > component.maximum))) {
      throw new Error('A coursework mark cannot exceed its Out of value.');
    }
    if (after.finalExamWeight === 0 && after.projectedFinalPercent !== null) {
      throw new Error('This course has no final-exam weight, so it cannot have a projected final mark.');
    }
    const weight = after.components.reduce((total, component) => total + component.weight, 0);
    if (new Set(after.components.map((component) => component.name.trim().toLocaleLowerCase())).size !== after.components.length) {
      throw new Error('Coursework component names must be distinct.');
    }
    if (after.componentWeightMode === 'coursework' && 100 - after.finalExamWeight > 0 && Math.abs(weight - 100) > 0.01) {
      throw new Error('Coursework component weights must add up to 100%.');
    }
    if (after.componentWeightMode !== 'coursework' && weight + after.finalExamWeight > 100.01) {
      throw new Error('Coursework and final-exam weights cannot exceed 100%.');
    }
    const parsed = gradeCourseSchema.safeParse(after);
    if (!parsed.success) throw new Error('Check the proposed course plan marks and percentages.');
    return { id: randomUUID(), before, after: parsed.data, selected: true,
      state: 'pending' as const, error: null };
  });
  return { id: randomUUID(), accountId, chatId, semesterId, prompt,
    createdAt: now, state: 'pending', items };
}
