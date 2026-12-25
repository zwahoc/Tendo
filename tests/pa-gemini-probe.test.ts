import { describe, expect, it, vi } from 'vitest';
import { probeGeminiKey } from '../src/main/services/pa-gemini-probe';

describe('Gemini connection check', () => {
  it('makes a bounded request with the key only in the header', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'OK' }] } }],
    }), { status: 200 })) as unknown as typeof fetch;
    expect(await probeGeminiKey(' test-key ', request)).toEqual({ ok: true, modelId: 'gemini-3.5-flash-lite' });
    const [url, options] = vi.mocked(request).mock.calls[0];
    expect(String(url)).not.toContain('test-key');
    expect(options?.headers).toMatchObject({ 'x-goog-api-key': 'test-key' });
    expect(options?.body).not.toContain('test-key');
  });

  it('reports failures without echoing the key or provider error body', async () => {
    const request = vi.fn().mockResolvedValue(new Response('secret diagnostic', { status: 403 })) as unknown as typeof fetch;
    const result = await probeGeminiKey('test-key', request);
    expect(result).toMatchObject({ ok: false, reason: 'rejected_key' });
    expect(JSON.stringify(result)).not.toMatch(/test-key|secret diagnostic/);
    expect(await probeGeminiKey(null, request)).toMatchObject({ ok: false, reason: 'missing_key' });
  });
});
