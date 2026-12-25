// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaGradeSettingsIntent } from '../src/main/services/pa-grade-settings-intent';

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('Marks baseline model boundary', () => {
  const current = { priorCgpa: 3.5, totalEarnedCredits: 60, transferredCredits: 3, otherUngradedCredits: 0 };

  it('keeps unspecified baseline fields unchanged', async () => {
    const request = vi.fn().mockResolvedValue(response({ clarification: '', priorCgpa: '3.6',
      totalEarnedCredits: '', transferredCredits: '', otherUngradedCredits: '' })) as unknown as typeof fetch;
    const result = await generatePaGradeSettingsIntent('test-key', 'Set prior CGPA to 3.6', current, request);
    expect(result).toMatchObject({ priorCgpa: '3.6', totalEarnedCredits: '' });
  });

  it('rejects an unsupported field in place of the required schema', async () => {
    const request = vi.fn().mockResolvedValue(response({ clarification: '', officialGpa: '4.0' })) as unknown as typeof fetch;
    await expect(generatePaGradeSettingsIntent('test-key', 'Edit official GPA', current, request)).rejects.toThrow();
  });
});
