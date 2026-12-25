// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generatePaRevisionCorrectionIntent } from '../src/main/services/pa-revision-correction-intent';
import type { PaRevisionBatch } from '../src/shared/pa';
import type { PlannerItem } from '../src/shared/contracts';

const session: PlannerItem = { id: 'session-1', accountId: 'account-1', type: 'study_session',
  title: 'Revision: Security Finals · session 1', courseCode: 'BMXX1001',
  dueDate: '2026-10-02', dueTime: '18:00', priority: 'medium', status: 'planned', notes: '',
  link: null, submissionUrl: null, attachmentPaths: [], revisionForPlannerItemId: 'exam-1',
  studyDurationMinutes: 60, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z' };
const batch: PaRevisionBatch = { id: 'batch-1', accountId: 'account-1', chatId: 'chat-1',
  prompt: 'Plan my revision', createdAt: '2026-10-01T00:00:00Z', state: 'pending', items: [{
    id: session.id, examPlannerItemId: 'exam-1', examTitle: 'Security Finals',
    examUpdatedAt: '2026-10-01T00:00:00Z', plannerItem: session, selected: true,
    copyToCalendar: false, calendarId: null, plannerState: 'pending', calendarState: 'skipped',
    calendarProposalId: null, error: null,
  }] };

function response(value: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] }),
    { status: 200 });
}

describe('Revision Session chat correction intent', () => {
  it('accepts a complete correction for the exact pending session', async () => {
    const request = vi.fn().mockResolvedValue(response({ clarification: '', items: [{
      itemId: 'session-1', title: session.title, dueDate: session.dueDate,
      dueTime: '20:30', durationMinutes: 60, selected: true,
      copyToCalendar: false, calendarId: '',
    }] })) as unknown as typeof fetch;
    const result = await generatePaRevisionCorrectionIntent('key', 'Make it 8:30 PM', batch, [], request);
    expect(result.items).toMatchObject([{ itemId: 'session-1', dueTime: '20:30' }]);
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    expect(body.systemInstruction.parts[0].text).toContain('Return every supplied session exactly once');
  });

  it('rejects invented session IDs or an incomplete replacement', async () => {
    for (const items of [[], [{ itemId: 'invented', title: session.title,
      dueDate: session.dueDate, dueTime: '20:30', durationMinutes: 60,
      selected: true, copyToCalendar: false, calendarId: '' }]]) {
      const request = vi.fn().mockResolvedValue(response({ clarification: '', items })) as unknown as typeof fetch;
      await expect(generatePaRevisionCorrectionIntent('key', 'Change the time', batch, [], request))
        .rejects.toMatchObject({ reason: 'invalid_response' });
    }
  });
});
