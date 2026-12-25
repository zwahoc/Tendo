// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaChatTitle, paTitleExchanges } from '../src/main/services/pa-chat-title';

describe('Small Gemini chat naming task', () => {
  it('uses the latest ten exchanges with associated replies, including an unanswered request', () => {
    const messages = Array.from({ length: 12 }, (_, index) => [{ role: 'user' as const, text: `Request ${index}` },
      { role: 'assistant' as const, text: `Reply ${index}` }, { role: 'assistant' as const, text: `Result ${index}` }]).flat();
    messages.push({ role: 'user', text: 'Latest request' });
    const exchanges = paTitleExchanges(messages);
    expect(exchanges).toHaveLength(10);
    expect(exchanges[0]).toEqual({ request: 'Request 3', replies: ['Reply 3', 'Result 3'] });
    expect(exchanges.at(-1)).toEqual({ request: 'Latest request', replies: [] });
  });

  it('bounds excerpt size while retaining the latest request', () => {
    const messages = Array.from({ length: 10 }, (_, index) => [{ role: 'user' as const, text: `${index}:` + 'x'.repeat(20_000) },
      { role: 'assistant' as const, text: 'y'.repeat(20_000) }]).flat();
    const context = paTitleExchanges(messages);
    expect(context.at(-1)?.request.startsWith('9:')).toBe(true);
    expect(context.reduce((total, item) => total + item.request.length + item.replies.join('').length, 0)).toBeLessThanOrEqual(16_000);
  });

  it('requests only a compact title without tools, Profile data, or a key in the body', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Security exam revision' }] } }] }))) as typeof fetch;
    expect(await generatePaChatTitle('synthetic-key', [{ request: 'Plan revision', replies: [] }], request)).toBe('Security exam revision');
    const [url, init] = vi.mocked(request).mock.calls[0];
    expect(String(url)).toContain('gemini-3.5-flash-lite');
    expect(String(url)).not.toContain('synthetic-key');
    const body = JSON.parse(String(init?.body));
    expect(body.tools).toBeUndefined();
    expect(String(init?.body)).not.toContain('synthetic-key');
    expect(JSON.parse(body.contents[0].parts[0].text)).toEqual({ exchanges: [{ request: 'Plan revision', replies: [] }] });
  });

  it.each(['x'.repeat(61), '', 'Name\nExplanation', '**My title**'])('rejects malformed generated names', async (title) => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: title }] } }] }))) as typeof fetch;
    await expect(generatePaChatTitle('key', [], request)).rejects.toMatchObject({ reason: 'invalid_response' });
  });
});
