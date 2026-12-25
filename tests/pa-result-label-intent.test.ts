// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaResultLabelIntent } from '../src/main/services/pa-result-label-intent';
import type { OfficialTermResult } from '../src/shared/contracts';

const term: OfficialTermResult = { id: 'term-1', session: '202605', semesterCredits: '15',
  totalEarnedCredits: '60', examTypeCode: '', upstreamTermCode: '', gpa: '3.50', cgpa: '3.40',
  releaseDate: '2026-09-24', deanList: '', courses: [] };

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('result-term label model boundary', () => {
  it('chooses an exact session and never requests a grade write', async () => {
    const request = vi.fn().mockResolvedValue(response({ session: '202605', label: 'Year 2 Semester 1', clarification: '' })) as unknown as typeof fetch;
    const result = await generatePaResultLabelIntent('test-key', 'Rename my 202605 result term.', [term], request);
    expect(result.session).toBe('202605');
    expect(result.label).toBe('Year 2 Semester 1');
  });

  it('rejects a session not in the official result list', async () => {
    const request = vi.fn().mockResolvedValue(response({ session: 'invented', label: 'New term', clarification: '' })) as unknown as typeof fetch;
    await expect(generatePaResultLabelIntent('test-key', 'Rename results.', [term], request)).rejects.toThrow();
  });
});
