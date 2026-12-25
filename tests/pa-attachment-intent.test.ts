// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaAttachmentIntent } from '../src/main/services/pa-attachment-intent';
import type { PlannerItem } from '../src/shared/contracts';

const planner: PlannerItem = { id: 'item-1', accountId: '00000000-0000-4000-8000-000000000001',
  type: 'assignment', title: 'Example task', courseCode: 'BMXX1001', dueDate: '2026-10-01',
  dueTime: '17:00', priority: 'none', status: 'planned', notes: '', link: null,
  submissionUrl: null, attachmentPaths: [], createdAt: '2026-09-25T00:00:00Z',
  updatedAt: '2026-09-25T00:00:00Z' };

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('Planner attachment target interpretation', () => {
  it('accepts only a listed Planner ID', async () => {
    const request = vi.fn().mockResolvedValue(response({ plannerItemId: planner.id, clarification: '' })) as unknown as typeof fetch;
    const intent = await generatePaAttachmentIntent('test-key', 'Attach a PDF to Example task', [planner], request);
    expect(intent.plannerItemId).toBe(planner.id);
  });

  it('rejects an invented Planner ID', async () => {
    const request = vi.fn().mockResolvedValue(response({ plannerItemId: 'invented', clarification: '' })) as unknown as typeof fetch;
    await expect(generatePaAttachmentIntent('test-key', 'Attach a PDF', [planner], request)).rejects.toThrow();
  });
});
