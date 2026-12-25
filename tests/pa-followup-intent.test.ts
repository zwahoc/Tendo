// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaFollowUpIntent } from '../src/main/services/pa-followup-intent';
import type { PlannerItem } from '../src/shared/contracts';

const exam: PlannerItem = { id: 'exam-1', accountId: '00000000-0000-4000-8000-000000000001',
  type: 'final_exam', title: 'Synthetic finals', courseCode: 'BMXX1001', dueDate: '2026-10-07',
  dueTime: '14:00', priority: 'high', status: 'planned', notes: '', link: null,
  submissionUrl: null, attachmentPaths: [], createdAt: '2026-09-25T00:00:00Z',
  updatedAt: '2026-09-25T00:00:00Z' };

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('follow-up interpretation boundary', () => {
  it('accepts a time-based reminder proposal', async () => {
    const request = vi.fn().mockResolvedValue(response({ condition: 'time',
      text: 'Print the exam slip', dueAt: '2026-10-06T18:00:00+08:00',
      courseCode: '', clarification: '' })) as unknown as typeof fetch;
    const result = await generatePaFollowUpIntent('test-key', 'Remind me to print the exam slip on 6 October at 6 PM', [exam], [], request);
    expect(result.condition).toBe('time');
    expect(result.dueAt).toContain('+08:00');
  });

  it('rejects an invented exam course for a release watch', async () => {
    const request = vi.fn().mockResolvedValue(response({ condition: 'exam_seating',
      text: 'Check seating range', dueAt: '', courseCode: 'INVENTED', clarification: '' })) as unknown as typeof fetch;
    await expect(generatePaFollowUpIntent('test-key', 'Notify me when seating is released', [exam], [], request)).rejects.toThrow();
  });
});
