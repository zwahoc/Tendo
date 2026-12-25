// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaNotificationIntent } from '../src/main/services/pa-notification-intent';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../src/shared/reminder-preferences';

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('notification intent interpretation boundary', () => {
  it('accepts a typed preference patch', async () => {
    const request = vi.fn().mockResolvedValue(response({ clarification: '', actions: [
      { field: 'attendanceEnabled', jsonValue: 'false' },
    ] })) as unknown as typeof fetch;
    const intent = await generatePaNotificationIntent('test-key', 'Turn off missing attendance alerts',
      DEFAULT_NOTIFICATION_PREFERENCES, [], request);
    expect(intent.actions).toEqual([{ field: 'attendanceEnabled', jsonValue: 'false' }]);
  });

  it('rejects an unsupported setting field', async () => {
    const request = vi.fn().mockResolvedValue(response({ clarification: '', actions: [
      { field: 'tarumtPassword', jsonValue: '"secret"' },
    ] })) as unknown as typeof fetch;
    await expect(generatePaNotificationIntent('test-key', 'Change login password',
      DEFAULT_NOTIFICATION_PREFERENCES, [], request)).rejects.toThrow();
  });
});
