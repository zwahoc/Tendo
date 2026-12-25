import { describe, expect, it, vi } from 'vitest';
import { generatePaCalendarIntent } from '../src/main/services/pa-action-intent';
import { PA_MODEL_IDS } from '../src/main/services/pa-model-routing';
import type { PaContextPacket } from '../src/main/services/pa-context';

const context: PaContextPacket = {
  observedAt: '2026-09-24T00:00:00.000Z', timeZone: 'Asia/Kuala_Lumpur', page: 'planner',
  profile: { label: 'Demo' }, planner: [], exams: [], courses: [], classes: [], attendance: [],
  calendars: [{ id: 'primary', name: 'Personal', writable: true }], calendarEvents: [], calendarLastSyncedAt: null,
  changes: [], catchupLastReadAt: null, memories: [], recentChat: [], archivedSemesters: [],
};

describe('Calendar action intent', () => {
  it('parses only a typed proposal intent and never sends the key in the payload', async () => {
    const body = { kind: 'create', calendarId: 'primary', eventId: '', title: 'Study',
      startsAt: '2026-09-25T10:00:00+08:00', endsAt: '2026-09-25T11:00:00+08:00',
      clarification: '', needsEscalation: false };
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }), { status: 200 })) as unknown as typeof fetch;
    expect(await generatePaCalendarIntent('test-key', PA_MODEL_IDS.ordinary, 'Create a Calendar event', context, request))
      .toMatchObject({ kind: 'create', calendarId: 'primary', modelId: PA_MODEL_IDS.ordinary });
    expect(String(vi.mocked(request).mock.calls[0][1]?.body)).not.toContain('test-key');
  });

  it('rejects malformed model output', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"kind":"delete"}' }] } }] }), { status: 200 })) as unknown as typeof fetch;
    await expect(generatePaCalendarIntent('test-key', PA_MODEL_IDS.ordinary, 'Delete an event', context, request))
      .rejects.toMatchObject({ reason: 'invalid_response' });
  });
});
