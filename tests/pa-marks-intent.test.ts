// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaMarksIntent } from '../src/main/services/pa-marks-intent';
import type { GradeCoursePlan } from '../src/shared/contracts';

const course: GradeCoursePlan = { id: 'course-1', accountId: '00000000-0000-4000-8000-000000000001',
  courseCode: 'BMXX1001', courseName: 'Example subject', creditHours: 3, targetPercent: 80,
  finalExamWeight: 50, projectedFinalPercent: null, manualGradePoint: null,
  componentWeightMode: 'coursework', components: [{ id: 'component-1', name: 'Assignment',
    weight: 100, score: null, expectedScore: null, maximum: 25, confirmed: false }],
  createdAt: '2026-09-24T00:00:00Z', updatedAt: '2026-09-24T00:00:00Z' };

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('Marks intent interpretation boundary', () => {
  it('accepts exact course and component references', async () => {
    const request = vi.fn().mockResolvedValue(response({ clarification: '', actions: [
      { courseId: course.id, componentId: 'component-1', field: 'componentScore', value: '20' },
    ] })) as unknown as typeof fetch;
    const intent = await generatePaMarksIntent('test-key', 'Record 20 out of 25 for the assignment.', [course], [], request);
    expect(intent.actions).toHaveLength(1);
    expect(intent.actions[0].componentId).toBe('component-1');
  });

  it('rejects invented and unsupported targets', async () => {
    const invented = vi.fn().mockResolvedValue(response({ clarification: '', actions: [
      { courseId: course.id, componentId: 'imaginary', field: 'componentScore', value: '20' },
    ] })) as unknown as typeof fetch;
    await expect(generatePaMarksIntent('test-key', 'Record 20', [course], [], invented)).rejects.toThrow();
    const official = vi.fn().mockResolvedValue(response({ clarification: '', actions: [
      { courseId: course.id, componentId: '', field: 'officialGrade', value: 'A' },
    ] })) as unknown as typeof fetch;
    await expect(generatePaMarksIntent('test-key', 'Change official grade', [course], [], official)).rejects.toThrow();
  });
});
