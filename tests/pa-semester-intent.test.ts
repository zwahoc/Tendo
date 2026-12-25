// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaSemesterIntent } from '../src/main/services/pa-semester-intent';

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('semester-closure intent boundary', () => {
  it('accepts a named new semester but does not close anything', async () => {
    const request = vi.fn().mockResolvedValue(response({ clarification: '', nextLabel: 'January 2027' })) as unknown as typeof fetch;
    const result = await generatePaSemesterIntent('test-key',
      'Close the current semester and start January 2027.', 'September 2026', request);
    expect(result).toEqual({ clarification: '', nextLabel: 'January 2027' });
    expect(vi.mocked(request)).toHaveBeenCalledOnce();
  });

  it('rejects an unstructured or overlong response', async () => {
    const request = vi.fn().mockResolvedValue(response({ clarification: '', nextLabel: 'a'.repeat(81) })) as unknown as typeof fetch;
    await expect(generatePaSemesterIntent('test-key', 'Close this semester.', 'September 2026', request)).rejects.toThrow();
  });
});
