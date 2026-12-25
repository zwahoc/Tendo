// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaMarksPlanIntent } from '../src/main/services/pa-marks-plan-intent';
import type { GradeCoursePlan } from '../src/shared/contracts';

const existing: GradeCoursePlan = { id: 'plan-1', accountId: '00000000-0000-4000-8000-000000000001',
  courseCode: 'BMXX1001', courseName: 'Existing subject', creditHours: 3,
  targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: null, manualGradePoint: null,
  componentWeightMode: 'coursework', components: [],
  createdAt: '2026-09-25T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' };

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('Marks plan intent boundary', () => {
  it('accepts a complete create intent without writing anything', async () => {
    const request = vi.fn().mockResolvedValue(response({ kind: 'create', clarification: '', targetId: '',
      courseCode: 'BMXX1002', courseName: 'New subject', creditHours: 3,
      targetPercent: 80, finalExamWeight: 50, components: [{ name: 'Coursework', weight: 100 }],
    })) as unknown as typeof fetch;
    const result = await generatePaMarksPlanIntent('test-key', 'Create a Marks plan for BMXX1002.', [existing], request);
    expect(result.kind).toBe('create');
    expect(result.courseCode).toBe('BMXX1002');
    expect(vi.mocked(request)).toHaveBeenCalledOnce();
  });

  it('rejects an invented deletion target', async () => {
    const request = vi.fn().mockResolvedValue(response({ kind: 'delete', clarification: '', targetId: 'invented',
      courseCode: '', courseName: '', creditHours: 0,
      targetPercent: 0, finalExamWeight: 0, components: [],
    })) as unknown as typeof fetch;
    await expect(generatePaMarksPlanIntent('test-key', 'Delete a Marks plan.', [existing], request)).rejects.toThrow();
  });
});
