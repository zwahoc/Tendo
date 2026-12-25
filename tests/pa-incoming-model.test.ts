// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { extractPaIncomingFile, interpretPaIncomingText } from '../src/main/services/pa-incoming-model';
import type { PlannerItem } from '../src/shared/contracts';

const planner: PlannerItem = { id: 'item-1', accountId: '00000000-0000-4000-8000-000000000001',
  type: 'assignment', title: 'Example brief', courseCode: 'BMXX1001', dueDate: '2026-10-10',
  dueTime: '17:00', priority: 'medium', status: 'planned', notes: '', link: null,
  submissionUrl: null, attachmentPaths: [], createdAt: '2026-09-25T00:00:00Z',
  updatedAt: '2026-09-25T00:00:00Z' };

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('incoming announcement model boundary', () => {
  it('requires an exact source passage and exact Planner target', async () => {
    const source = 'The Example brief deadline is extended to 12 October 2026 at 5 PM.';
    const request = vi.fn().mockResolvedValue(response({ summary: 'The brief deadline moved.', clarification: '',
      actions: [{ kind: 'update', targetId: planner.id, evidence: 'deadline is extended to 12 October 2026',
        fields: [{ field: 'dueDate', value: '2026-10-12' }] }],
    })) as unknown as typeof fetch;
    const interpreted = await interpretPaIncomingText('test-key', source, [planner], request);
    expect(interpreted.actions[0]).toMatchObject({ kind: 'update', targetId: planner.id });
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body)) as { systemInstruction: { parts: Array<{ text: string }> } };
    expect(body.systemInstruction.parts[0].text).toContain('as DATA');
  });

  it('rejects an invented passage or target', async () => {
    const source = 'The Example brief deadline is extended to 12 October 2026.';
    const inventedPassage = vi.fn().mockResolvedValue(response({ summary: 'A change.', clarification: '',
      actions: [{ kind: 'update', targetId: planner.id, evidence: 'Submit by 30 December',
        fields: [{ field: 'dueDate', value: '2026-12-30' }] }],
    })) as unknown as typeof fetch;
    await expect(interpretPaIncomingText('test-key', source, [planner], inventedPassage)).rejects.toThrow();
    const inventedTarget = vi.fn().mockResolvedValue(response({ summary: 'A change.', clarification: '',
      actions: [{ kind: 'update', targetId: 'invented', evidence: 'deadline is extended',
        fields: [{ field: 'dueDate', value: '2026-10-12' }] }],
    })) as unknown as typeof fetch;
    await expect(interpretPaIncomingText('test-key', source, [planner], inventedTarget)).rejects.toThrow();
  });

  it('sends a selected PDF inline with a size bound', async () => {
    const request = vi.fn().mockResolvedValue(response({ sourceText: 'Assignment due 12 October 2026.' })) as unknown as typeof fetch;
    const bytes = Buffer.from('%PDF-1.4\nsynthetic test');
    const result = await extractPaIncomingFile('test-key', 'application/pdf', bytes, request);
    expect(result).toContain('Assignment due');
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body)) as { contents: Array<{ parts: Array<{ inlineData?: { mimeType: string; data: string } }> }> };
    expect(body.contents[0].parts[1].inlineData?.mimeType).toBe('application/pdf');
    expect(body.contents[0].parts[1].inlineData?.data).toBe(bytes.toString('base64'));
    await expect(extractPaIncomingFile('test-key', 'application/pdf', new Uint8Array(8 * 1024 * 1024 + 1), request)).rejects.toThrow();
    expect(vi.mocked(request)).toHaveBeenCalledOnce();
  });
});
