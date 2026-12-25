// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { withPaPreferenceContext } from '../src/main/services/pa-preferences-context';

describe('Profile preferences at Gemini action boundaries', () => {
  const memories = [{ id: 'preference-1', text: 'Study after 2 PM.' }];
  it.each(['router', 'draft', 'context'])('adds the same memory to %s without replacing the current request or abort signal', async (kind) => {
    const request = vi.fn().mockResolvedValue(new Response('{}')) as unknown as typeof fetch;
    const original = kind === 'context' ? { request: 'Tomorrow morning this time.', context: { planner: [] } }
      : { prompt: 'Tomorrow morning this time.', planner: [] };
    const body = { systemInstruction: { parts: [{ text: 'Interpret the current request.' }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(original) }] }],
      ...(kind === 'router' ? { tools: [{ functionDeclarations: [] }] } : {}) };
    const signal = new AbortController().signal;
    await withPaPreferenceContext(request, memories)('https://generativelanguage.googleapis.com/v1beta/models/test:generateContent',
      { body: JSON.stringify(body), signal });
    const init = vi.mocked(request).mock.calls[0][1]!;
    const sent = JSON.parse(String(init.body));
    const payload = JSON.parse(sent.contents[0].parts[0].text);
    expect(kind === 'context' ? payload.context.memories : payload.memories).toEqual(memories);
    expect(payload).toMatchObject(original);
    expect(sent.systemInstruction.parts[1].text).toContain('Explicit instructions in the current request override saved preferences');
    expect(init.signal).toBe(signal);
    expect(body.contents[0].parts[0].text).toBe(JSON.stringify(original));
  });

  it('does not send Profile preferences to Google Calendar or another host', async () => {
    const request = vi.fn().mockResolvedValue(new Response('{}')) as unknown as typeof fetch;
    const init = { body: '{"event":"Study"}' };
    await withPaPreferenceContext(request, memories)('https://www.googleapis.com/calendar/v3/calendars/primary/events', init);
    expect(request).toHaveBeenCalledWith('https://www.googleapis.com/calendar/v3/calendars/primary/events', init);
  });
});
