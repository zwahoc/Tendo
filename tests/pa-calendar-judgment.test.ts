import { describe, expect, it, vi } from 'vitest';
import { judgePaCalendarContext, selectPaCalendarContext } from '../src/main/services/pa-calendar-judgment';
import type { PaContextPacket } from '../src/main/services/pa-context';

const context: PaContextPacket = {
  observedAt: '2026-09-24T00:00:00.000Z', timeZone: 'Asia/Kuala_Lumpur', page: 'planner',
  profile: { label: 'Demo' }, planner: [], exams: [], courses: [], classes: [], attendance: [],
  calendarEvents: [
    { id: 'reminder', calendarId: 'personal', summary: 'Cancel grab unlimited', description: null,
      location: null, startsAt: '2026-09-25T09:00:00+08:00', endsAt: '2026-09-25T10:00:00+08:00', transparency: 'opaque' },
    { id: 'exam', calendarId: 'personal', summary: 'Software security exam', description: null,
      location: null, startsAt: '2026-09-29T09:00:00+08:00', endsAt: '2026-09-29T11:00:00+08:00', transparency: 'opaque' },
  ], calendars: [{ id: 'personal', name: 'Personal', writable: true }], calendarLastSyncedAt: null,
  changes: [
    { id: 'reminder-change', entityType: 'pa_calendar_event', entityId: 'reminder',
      title: 'Cancel grab unlimited', kind: 'created', observedAt: '2026-09-24T00:00:00.000Z' },
    { id: 'exam-change', entityType: 'pa_calendar_event', entityId: 'exam',
      title: 'Software security exam', kind: 'created', observedAt: '2026-09-24T00:00:00.000Z' },
  ], catchupLastReadAt: null, memories: [], recentChat: [], archivedSemesters: [],
};

function response(value: unknown) {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] }), { status: 200 });
}

describe('Gemini Calendar judgments', () => {
  const judgment = { kind: 'catch_up', scope: 'academic', clarification: '',
    events: [
      { ref: 'e0', academic: 'unrelated', time: 'reminder' },
      { ref: 'e1', academic: 'related', time: 'busy' },
    ], changes: [
      { ref: 'c0', academic: 'unrelated' }, { ref: 'c1', academic: 'related' },
    ] } as const;

  it('makes independent academic and time judgments, then filters academic context', async () => {
    const request = vi.fn().mockResolvedValue(response(judgment)) as unknown as typeof fetch;
    const result = await judgePaCalendarContext('test-key', 'chat', 'Catch me up', context, request);
    expect(result.events).toMatchObject([{ academic: 'unrelated', time: 'reminder' }, { academic: 'related', time: 'busy' }]);
    const academic = selectPaCalendarContext(context, result, 'academic');
    expect(academic.calendarEvents.map((event) => event.id)).toEqual(['exam']);
    expect(academic.changes.map((change) => change.id)).toEqual(['exam-change']);
    const broad = selectPaCalendarContext(context, result, 'all');
    expect(broad.calendarEvents.map((event) => event.id)).toEqual(['reminder', 'exam']);
  });

  it('rejects invented or missing refs instead of trusting the model output', async () => {
    const request = vi.fn().mockResolvedValue(response({ ...judgment,
      events: [{ ref: 'e0', academic: 'unrelated', time: 'reminder' },
        { ref: 'invented', academic: 'related', time: 'busy' }] })) as unknown as typeof fetch;
    await expect(judgePaCalendarContext('test-key', 'chat', 'Catch me up', context, request))
      .rejects.toMatchObject({ reason: 'invalid_response' });
  });

  it('retries classification with Flash only on daily Flash-Lite exhaustion', async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response('RequestsPerDay exhausted', { status: 429 }))
      .mockResolvedValueOnce(response(judgment)) as unknown as typeof fetch;
    expect(await judgePaCalendarContext('key', 'chat', 'Brief me', context, request)).toMatchObject(judgment);
    expect(String(vi.mocked(request).mock.calls[1][0])).toContain('gemini-3.8-flash');
    vi.mocked(request).mockReset().mockResolvedValue(new Response('RequestsPerMinute exhausted', { status: 429 }));
    await expect(judgePaCalendarContext('key', 'chat', 'Brief me', context, request))
      .rejects.toMatchObject({ reason: 'minute_limit' });
    expect(request).toHaveBeenCalledOnce();
  });
});
