import { describe, expect, it, vi } from 'vitest';
import { generatePaAnswer, PaModelError } from '../src/main/services/pa-model-client';
import { PA_MODEL_IDS } from '../src/main/services/pa-model-routing';
import type { PaContextPacket } from '../src/main/services/pa-context';

const context: PaContextPacket = {
  observedAt: '2026-09-24T00:00:00.000Z', timeZone: 'Asia/Kuala_Lumpur', page: 'planner',
  profile: { label: 'Demo' }, planner: [], exams: [], courses: [], classes: [], attendance: [], calendarEvents: [], calendars: [], calendarLastSyncedAt: null,
  changes: [], catchupLastReadAt: null, memories: [], recentChat: [], archivedSemesters: [],
};

function response(text: string, status = 200): Response {
  return new Response(JSON.stringify(status === 200
    ? { candidates: [{ content: { parts: [{ text }] } }] }
    : { error: { message: text } }), { status });
}

describe('Tendo AI model request', () => {
  it('parses a structured Flash-Lite answer and keeps the key out of the URL and body', async () => {
    const request = vi.fn().mockResolvedValue(response('{"answer":"One deadline tomorrow.","needsEscalation":false}')) as unknown as typeof fetch;
    expect(await generatePaAnswer('test-key', PA_MODEL_IDS.ordinary, 'What is due?', context, request)).toEqual({
      answer: 'One deadline tomorrow.', needsEscalation: false, modelId: PA_MODEL_IDS.ordinary, sources: [],
    });
    const [url, options] = vi.mocked(request).mock.calls[0];
    expect(String(url)).not.toContain('test-key');
    expect(String(options?.body)).not.toContain('test-key');
    expect(options?.headers).toMatchObject({ 'x-goog-api-key': 'test-key' });
  });

  it('keeps Gemma responses read-only and rejects invalid Gemini output', async () => {
    const request = vi.fn().mockResolvedValue(response('A short summary.')) as unknown as typeof fetch;
    expect(await generatePaAnswer('key', PA_MODEL_IDS.fallback, 'Summarize', context, request)).toEqual({
      answer: 'A short summary.', needsEscalation: false, modelId: PA_MODEL_IDS.fallback, sources: [],
    });
    await expect(generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'Summarize', context, request))
      .rejects.toMatchObject({ reason: 'invalid_response' } satisfies Partial<PaModelError>);
  });

  it('streams the plain-text Gemma fallback without expecting a Gemini JSON envelope', async () => {
    const packets = ['Your assignment', ' is due tomorrow.'].map((text) =>
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`).join('');
    const request = vi.fn().mockResolvedValue(new Response(packets)) as unknown as typeof fetch;
    const delta = vi.fn();
    const result = await generatePaAnswer('key', PA_MODEL_IDS.fallback, 'What is due?', context, request, delta);
    expect(result.answer).toBe('Your assignment is due tomorrow.');
    expect(delta.mock.calls.flat().join('')).toBe(result.answer);
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    expect(body.systemInstruction.parts[0].text).toContain('You cannot request tools');
    expect(body.generationConfig.responseSchema).toBeUndefined();
  });

  it('drops invented source IDs and keeps only references from the supplied context', async () => {
    const packet = { ...context, planner: [{ id: 'planner-1', title: 'Coursework', courseCode: null,
      dueDate: '2026-09-25', dueTime: null, status: 'planned', priority: 'normal' }] };
    const request = vi.fn().mockResolvedValue(response(JSON.stringify({ answer: 'Coursework is due.', needsEscalation: false,
      sources: [{ kind: 'planner', id: 'planner-1' }, { kind: 'planner', id: 'invented' }] }))) as unknown as typeof fetch;
    expect((await generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'What is due?', packet, request)).sources)
      .toEqual([{ kind: 'planner', id: 'planner-1', label: 'Coursework' }]);
  });

  it('keeps a valid answer when Gemini cites more than eight records', async () => {
    const packet = { ...context, planner: Array.from({ length: 12 }, (_, index) => ({
      id: `planner-${index}`, title: `Assignment ${index}`, courseCode: null,
      dueDate: '2026-10-01', dueTime: '17:00', status: 'planned', priority: 'medium',
    })) };
    const request = vi.fn().mockResolvedValue(response(JSON.stringify({
      answer: 'Here are your assignments.', needsEscalation: false,
      sources: packet.planner.map((item) => ({ kind: 'planner', id: item.id })),
    }))) as unknown as typeof fetch;
    const result = await generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'Brief me', packet, request);
    expect(result.answer).toBe('Here are your assignments.');
    expect(result.sources).toHaveLength(12);
  });

  it('accepts a citation supplied by a later validated read tool', async () => {
    const packet: PaContextPacket = { ...context, toolResults: [{ kind: 'marks_list', id: '',
      found: true, record: { page: 0, total: 1, hasMore: false,
        items: [{ id: 'marks-1', courseCode: 'TEST1001', courseName: 'Synthetic Security' }] },
      sources: [{ kind: 'marks', id: 'marks-1', label: 'TEST1001 Synthetic Security' }] }] };
    const request = vi.fn().mockResolvedValue(response(JSON.stringify({ answer: 'The target is 80%.',
      needsEscalation: false, sources: [{ kind: 'marks', id: 'marks-1' }] }))) as unknown as typeof fetch;
    expect((await generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'Check my grading', packet, request)).sources)
      .toEqual([{ kind: 'marks', id: 'marks-1', label: 'TEST1001 Synthetic Security' }]);
  });

  it('does not present previously fetched Calendar citations after refresh becomes unavailable', async () => {
    const packet: PaContextPacket = { ...context, calendarUnavailable: true,
      toolResults: [{ kind: 'calendar_list', id: '', found: true, record: { items: [] },
        sources: [{ kind: 'calendar', id: 'event-1', label: 'Old event' }] }] };
    const request = vi.fn().mockResolvedValue(response(JSON.stringify({ answer: 'Tendo-only answer.',
      needsEscalation: false, sources: [{ kind: 'calendar', id: 'event-1' }] }))) as unknown as typeof fetch;
    expect((await generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'Brief me', packet, request)).sources)
      .toEqual([]);
  });

  it('keeps two equal event IDs distinct by their selected Calendar IDs', async () => {
    const packet: PaContextPacket = { ...context, calendarEvents: [
      { id: 'same-id', calendarId: 'personal', summary: 'Personal study', description: null,
        startsAt: '2026-10-02T10:00:00+08:00', endsAt: '2026-10-02T11:00:00+08:00',
        location: null, transparency: 'opaque' },
      { id: 'same-id', calendarId: 'work', summary: 'Work meeting', description: null,
        startsAt: '2026-10-03T10:00:00+08:00', endsAt: '2026-10-03T11:00:00+08:00',
        location: null, transparency: 'opaque' },
    ] };
    const request = vi.fn().mockResolvedValue(response(JSON.stringify({ answer: 'Both are on the schedule.',
      needsEscalation: false, sources: [
        { kind: 'calendar', id: 'same-id', calendarId: 'personal' },
        { kind: 'calendar', id: 'same-id', calendarId: 'work' },
        { kind: 'calendar', id: 'same-id' },
      ] }))) as unknown as typeof fetch;
    expect((await generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'What is next?', packet, request)).sources)
      .toEqual([
        { kind: 'calendar', id: 'same-id', calendarId: 'personal', label: 'Personal study' },
        { kind: 'calendar', id: 'same-id', calendarId: 'work', label: 'Work meeting' },
      ]);
  });

  it('associates an Apply reply with its verified outcome and rejects mismatched results', async () => {
    const packet: PaContextPacket = { ...context, verifiedExecution: { fingerprint: 'recorded-outcome', outcomes: [
      { kind: 'plannerBatch', state: 'applied', summary: 'Saved Report' },
      { kind: 'calendarProposal', state: 'failed', summary: 'Calendar move was not confirmed' },
    ] } };
    const body = { answer: 'Report is saved; the Calendar change was not confirmed.', needsEscalation: false,
      sources: [], executionFingerprint: 'recorded-outcome', confirmedOutcomes: [
        { kind: 'plannerBatch', state: 'applied' }, { kind: 'calendarProposal', state: 'failed' },
      ] };
    const request = vi.fn().mockResolvedValue(response(JSON.stringify(body))) as unknown as typeof fetch;
    expect(await generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'Report the Apply outcome', packet, request))
      .toMatchObject({ executionFingerprint: 'recorded-outcome', answer: body.answer });
    vi.mocked(request).mockResolvedValueOnce(response(JSON.stringify({ ...body, confirmedOutcomes: [
      { kind: 'plannerBatch', state: 'applied' }, { kind: 'calendarProposal', state: 'applied' },
    ] })));
    await expect(generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'Report the Apply outcome', packet, request))
      .rejects.toMatchObject({ reason: 'invalid_response' });
  });

  it('accepts a paged Marks read request from Gemini', async () => {
    const request = vi.fn().mockResolvedValue(response(JSON.stringify({
      answer: 'Checking Marks plans.', needsEscalation: false, sources: [],
      readTool: { kind: 'marks_list', id: '', page: 1, query: 'security' },
    }))) as unknown as typeof fetch;
    const result = await generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'Check my security gradings', context, request);
    expect(result.readTool).toEqual({ kind: 'marks_list', id: '', page: 1, query: 'security' });
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    expect(body.generationConfig.responseSchema.properties.readTool.properties.kind.enum).toContain('marks_list');
  });

  it('streams the answer field from real SSE chunks and validates the final JSON', async () => {
    const pieces = [
      '{"answer":"Two ',
      'finals are coming.","needsEscalation":false,"sources":[]}',
    ];
    const encoded = pieces.map((piece) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: piece }] } }] })}\n\n`);
    const request = vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(controller) {
        for (const packet of encoded) controller.enqueue(new TextEncoder().encode(packet));
        controller.close();
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })) as unknown as typeof fetch;
    const chunks: string[] = [];
    const answer = await generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'What is next?', context, request, (chunk) => chunks.push(chunk));
    expect(answer.answer).toBe('Two finals are coming.');
    expect(chunks.join('')).toBe(answer.answer);
    expect(String(vi.mocked(request).mock.calls[0][0])).toContain(':streamGenerateContent?alt=sse');
  });

  it('accepts CRLF-delimited SSE packets split across network reads', async () => {
    const json = JSON.stringify({ candidates: [{ content: { parts: [{
      text: '{"answer":"Ready.","needsEscalation":false,"sources":[]}',
    }] } }] });
    const payload = new TextEncoder().encode(`data: ${json}\r\n\r\n`);
    const request = vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(payload.slice(0, 9));
        controller.enqueue(payload.slice(9, payload.length - 1));
        controller.enqueue(payload.slice(payload.length - 1));
        controller.close();
      },
    }), { status: 200 })) as unknown as typeof fetch;
    const deltas: string[] = [];
    const answer = await generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'Ready?', context, request,
      (delta) => deltas.push(delta));
    expect(answer.answer).toBe('Ready.');
    expect(deltas.join('')).toBe('Ready.');
  });

  it('classifies an interrupted stream after visible text as a network failure', async () => {
    const packet = `data: ${JSON.stringify({ candidates: [{ content: { parts: [
      { text: '{"answer":"Here is a partial reply' },
    ] } }] })}\n\n`;
    let step = 0;
    const request = vi.fn().mockResolvedValue(new Response(new ReadableStream({
      pull(controller) {
        if (step++ === 0) controller.enqueue(new TextEncoder().encode(packet));
        else controller.error(new TypeError('Synthetic stream interruption'));
      },
    }), { status: 200 })) as unknown as typeof fetch;
    const deltas: string[] = [];
    await expect(generatePaAnswer('key', PA_MODEL_IDS.ordinary, 'Brief me', context, request,
      (delta) => deltas.push(delta))).rejects.toMatchObject({ reason: 'stream_interrupted' });
    expect(deltas.join('')).toContain('partial reply');
  });

  it('distinguishes daily exhaustion from transient rate limits without exposing provider errors', async () => {
    const daily = vi.fn().mockResolvedValue(response('GenerateRequestsPerDayPerProjectPerModel test-key', 429)) as unknown as typeof fetch;
    await expect(generatePaAnswer('test-key', PA_MODEL_IDS.ordinary, 'Hi', context, daily))
      .rejects.toMatchObject({ reason: 'daily_limit' });
    const minute = vi.fn().mockResolvedValue(response('GenerateRequestsPerMinutePerProjectPerModel', 429)) as unknown as typeof fetch;
    await expect(generatePaAnswer('test-key', PA_MODEL_IDS.ordinary, 'Hi', context, minute))
      .rejects.toMatchObject({ reason: 'minute_limit' });
  });
});
