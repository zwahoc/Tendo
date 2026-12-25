// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaFollowUpCancelIntent } from '../src/main/services/pa-followup-cancel-intent';
import type { PaFollowUp } from '../src/shared/pa';

const pending: PaFollowUp = { id: 'followup-1', accountId: 'account-1', text: 'Check my notes',
  condition: 'time', dueAt: '2026-09-27T12:00:00+08:00', courseCode: null, state: 'pending',
  createdAt: '2026-09-27T00:00:00Z', updatedAt: '2026-09-27T00:00:00Z', deliveredAt: null, readAt: null };

function response(payload: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200 });
}

describe('PA follow-up cancellation interpretation', () => {
  it('accepts only one supplied pending follow-up ID', async () => {
    const request = vi.fn().mockResolvedValue(response({ followUpId: 'followup-1', clarification: '' })) as unknown as typeof fetch;
    const intent = await generatePaFollowUpCancelIntent('test-key', 'Cancel my notes reminder', [pending], [], request);
    expect(intent.followUpId).toBe(pending.id);
  });

  it('rejects an invented or cross-Profile follow-up ID', async () => {
    const request = vi.fn().mockResolvedValue(response({ followUpId: 'another-profile', clarification: '' })) as unknown as typeof fetch;
    await expect(generatePaFollowUpCancelIntent('test-key', 'Cancel a reminder', [pending], [], request))
      .rejects.toThrow('invalid_response');
  });
});
