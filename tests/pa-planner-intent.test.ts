// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaPlannerIntent } from '../src/main/services/pa-planner-intent';
import type { PlannerItem } from '../src/shared/contracts';

const planner: PlannerItem = { id: 'item-1', accountId: '00000000-0000-4000-8000-000000000001',
  type: 'assignment', title: 'Example task', courseCode: null, dueDate: '2026-10-01', dueTime: null,
  priority: 'none', status: 'planned', notes: '', link: null, submissionUrl: null, attachmentPaths: [],
  createdAt: '2026-09-24T00:00:00Z', updatedAt: '2026-09-24T00:00:00Z' };

function modelResponse(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('Planner intent interpretation boundary', () => {
  it('accepts a structured change to an exact listed Planner ID', async () => {
    const request = vi.fn().mockResolvedValue(modelResponse({ clarification: '', actions: [
      { kind: 'update', targetId: planner.id, fields: [{ field: 'dueDate', value: '2026-10-02' }] },
    ] })) as unknown as typeof fetch;
    const intent = await generatePaPlannerIntent('test-key', 'Move my task to October 2', [planner], [], request);
    expect(intent.actions).toHaveLength(1);
    expect(intent.actions[0].targetId).toBe(planner.id);
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body)) as { generationConfig: { responseSchema: unknown } };
    expect(body.generationConfig.responseSchema).toBeTruthy();
  });

  it('rejects invented targets and unsupported fields', async () => {
    const invented = vi.fn().mockResolvedValue(modelResponse({ clarification: '', actions: [
      { kind: 'delete', targetId: 'invented', fields: [] },
    ] })) as unknown as typeof fetch;
    await expect(generatePaPlannerIntent('test-key', 'Delete my task', [planner], [], invented)).rejects.toThrow();
    const unsupported = vi.fn().mockResolvedValue(modelResponse({ clarification: '', actions: [
      { kind: 'update', targetId: planner.id, fields: [{ field: 'attendance', value: 'present' }] },
    ] })) as unknown as typeof fetch;
    await expect(generatePaPlannerIntent('test-key', 'Mark attendance', [planner], [], unsupported)).rejects.toThrow();
  });

  it('passes verified older action context separately from recent chat', async () => {
    const request = vi.fn().mockResolvedValue(modelResponse({ clarification: 'Which time?', actions: [] })) as unknown as typeof fetch;
    const recall = { chatActions: [{ request: 'Move Example task and its Calendar event.', actions: [
      { kind: 'plannerBatch' as const, state: 'applied', summary: 'Saved Example task' },
    ] }], relevantPastRequests: ['Move Example task and its Calendar event.'] };
    await generatePaPlannerIntent('test-key', 'Move it again', [planner], [], request, recall);
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    expect(JSON.parse(body.contents[0].parts[0].text).chatActions).toMatchObject(recall.chatActions);
  });
});
