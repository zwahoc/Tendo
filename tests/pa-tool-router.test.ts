// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { routePaToolCalls } from '../src/main/services/pa-tool-router';

describe('Tendo AI Gemini function routing', () => {
  it('declares the grouped schedule preparation tool and preserves a complete mode choice', async () => {
    const draft = { mode: 'flexible', title: 'LeetCode', startDate: '2026-10-03', endDate: '2026-11-01', durationMinutes: 60,
      sessionsPerDay: 2, earliest: '14:00', latest: '21:00', fixedTimes: [], excludedTimes: [],
      weekdays: [0, 1, 2, 3, 4, 5, 6], frequency: 'daily', interval: 1, planner: true, calendar: true,
      calendarId: 'primary', clarification: '' };
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'prepare_schedule_plan', args: { draft } } },
    ] } }] }))) as unknown as typeof fetch;
    const routed = await routePaToolCalls('key', 'Flexible sessions every day.', 'planner',
      { planner: true, marks: true, calendar: true }, request);
    expect(routed).toMatchObject({ calls: ['prepare_schedule_plan'], drafts: { schedule: draft } });
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    expect(body.systemInstruction.parts[0].text).toContain('Never silently choose');
  });
  it('retains deletion scope and explicit guest choices without executing a write', async () => {
    const calendarDraft = { kind: 'delete', calendarId: 'primary', eventId: 'instance-1', title: '',
      startsAt: '', endsAt: '', clarification: '', deleteScope: 'following', sendUpdates: 'all' };
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'prepare_calendar_change', args: { calendarDraft } } },
    ] } }] }))) as unknown as typeof fetch;
    expect(await routePaToolCalls('key', 'Delete this and following and notify guests.', 'planner',
      { planner: true, marks: true, calendar: true }, request)).toMatchObject({ calls: ['prepare_calendar_change'],
      drafts: { calendar: calendarDraft } });
  });
  it('exposes study options for any Planner item with typed constraints', async () => {
    const draft = { plannerItemId: 'assignment-1', durationMinutes: 120, clarification: '',
      window: { from: '', to: '', workStart: '14:00', workEnd: '21:00' } };
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'find_study_time', args: { draft } } },
    ] } }] }))) as unknown as typeof fetch;
    expect(await routePaToolCalls('key', 'Find study time for my assignment after 2 PM.', 'planner',
      { planner: true, marks: false, calendar: true }, request)).toMatchObject({ calls: ['find_study_time'], drafts: { study: draft } });
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    expect(body.tools[0].functionDeclarations.find((tool: { name: string }) => tool.name === 'find_study_time')
      .description).toContain('ANY type');
  });

  it('keeps a clarification even without an existing pending review', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'respond_without_action', args: { clarification: 'Which Planner item do you mean?' } } },
    ] } }] }))) as unknown as typeof fetch;
    expect(await routePaToolCalls('key', 'Do that again', 'planner', { planner: true, marks: true, calendar: true }, request))
      .toMatchObject({ clarification: 'Which Planner item do you mean?' });
  });

  it('accepts one bounded read request before action selection', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'inspect_tendo_records', args: { kind: 'planner_list', id: '', query: 'security', page: 0 } } },
    ] } }] }), { status: 200 })) as unknown as typeof fetch;
    const routed = await routePaToolCalls('test-key', 'Move my security deadline', 'planner',
      { planner: true, marks: true, calendar: false }, request);
    expect(routed).toEqual({ calls: [], readTool: { kind: 'planner_list', id: '', query: 'security', page: 0 } });
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    expect(body.tools[0].functionDeclarations.map((tool: { name: string }) => tool.name))
      .toContain('inspect_tendo_records');
  });

  it('accepts parallel Planner and Calendar function calls without executing either', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'prepare_planner_change', args: { reason: 'Move the session' } } },
      { functionCall: { name: 'prepare_calendar_change', args: { reason: 'Move its event' } } },
    ] } }] }), { status: 200 })) as unknown as typeof fetch;
    const result = await routePaToolCalls('test-key', 'can u move my revision and calendar event', 'planner',
      { planner: true, marks: true, calendar: true }, request);
    expect(result.calls).toEqual(['prepare_planner_change', 'prepare_calendar_change']);
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    expect(body.tools[0].functionDeclarations.map((tool: { name: string }) => tool.name)).toContain('prepare_calendar_change');
    expect(body.toolConfig.functionCallingConfig.mode).toBe('ANY');
  });

  it('keeps validated action arguments returned with Planner, Marks, and Calendar calls', async () => {
    const planner = { clarification: '', actions: [{ kind: 'update', targetId: 'planner-1',
      fields: [{ field: 'dueTime', value: '20:30' }] }] };
    const marks = { clarification: '', actions: [{ courseId: 'marks-1', componentId: '',
      field: 'projectedFinalPercent', value: '75' }] };
    const calendar = { kind: 'move', calendarId: 'personal', eventId: 'event-1', title: 'Study',
      startsAt: '2026-10-03T20:30:00+08:00', endsAt: '2026-10-03T21:30:00+08:00', clarification: '' };
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'prepare_planner_change', args: planner } },
      { functionCall: { name: 'prepare_marks_change', args: marks } },
      { functionCall: { name: 'prepare_calendar_change', args: { calendarDraft: calendar } } },
    ] } }] }), { status: 200 })) as unknown as typeof fetch;
    const routed = await routePaToolCalls('key', 'Prepare all three changes', 'planner',
      { planner: true, marks: true, calendar: true }, request);
    expect(routed.drafts).toEqual({ planner, marks, calendar: { ...calendar,
      needsEscalation: false, modelId: 'gemini-3.5-flash-lite' } });
  });

  it('keeps Calendar preparation callable so Tendo can explain a missing connection', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'respond_without_action', args: {} } },
    ] } }] }), { status: 200 })) as unknown as typeof fetch;
    await routePaToolCalls('test-key', 'What is due?', 'planner', { planner: true, marks: false, calendar: false }, request);
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    expect(body.tools[0].functionDeclarations.map((tool: { name: string }) => tool.name))
      .toContain('prepare_calendar_change');
    expect(JSON.parse(body.contents[0].parts[0].text).capabilities.calendar).toBe(false);
  });

  it('rejects model calls to undeclared functions', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'delete_all_records', args: {} } },
    ] } }] }), { status: 200 })) as unknown as typeof fetch;
    await expect(routePaToolCalls('test-key', 'hi', 'planner',
      { planner: true, marks: true, calendar: true }, request)).rejects.toThrow('invalid_response');
  });

  it('receives verified prior outcomes for a follow-up status question', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'respond_without_action', args: {} } },
    ] } }] }), { status: 200 })) as unknown as typeof fetch;
    const recall = { chatActions: [{ request: 'Remove session 1 from Tendo and Google Calendar.', actions: [
      { kind: 'plannerBatch' as const, state: 'applied', summary: 'Removed session 1' },
    ] }], relevantPastRequests: [] };
    await routePaToolCalls('test-key', 'Did you delete it from Google?', 'planner',
      { planner: true, marks: true, calendar: true }, request, [], recall);
    const body = JSON.parse(String(vi.mocked(request).mock.calls[0][1]?.body));
    const payload = JSON.parse(body.contents[0].parts[0].text);
    expect(payload.chatActions).toMatchObject(recall.chatActions);
    expect(payload.chatActions[0].actions).not.toContainEqual(expect.objectContaining({ kind: 'calendarProposal' }));
  });

  it('lets Gemini target an exact pending review or ask which one', async () => {
    const pending = [{ id: 'planner-1', kind: 'plannerBatch' as const,
      originalRequest: 'Move my revision session to Monday.', preview: 'Revision session on Monday' },
    { id: 'planner-2', kind: 'plannerBatch' as const,
      originalRequest: 'Move my assignment to Tuesday.', preview: 'Assignment on Tuesday' }];
    const targeted = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'prepare_planner_change', args: { revisesActionId: 'planner-1' } } },
    ] } }] }), { status: 200 })) as unknown as typeof fetch;
    const result = await routePaToolCalls('test-key', 'Actually make the revision Wednesday', 'planner',
      { planner: true, marks: true, calendar: false }, targeted, [], undefined, pending);
    expect(result.revisions).toEqual({ prepare_planner_change: 'planner-1' });
    const body = JSON.parse(String(vi.mocked(targeted).mock.calls[0][1]?.body));
    expect(JSON.parse(body.contents[0].parts[0].text).pendingReviews).toEqual(pending);

    const ambiguous = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'respond_without_action', args: { clarification: 'Which Planner change do you mean?' } } },
    ] } }] }), { status: 200 })) as unknown as typeof fetch;
    expect(await routePaToolCalls('test-key', 'Make it Wednesday', 'planner',
      { planner: true, marks: true, calendar: false }, ambiguous, [], undefined, pending))
      .toMatchObject({ clarification: 'Which Planner change do you mean?' });
  });

  it('routes a Marks baseline correction to its pending review only', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { functionCall: { name: 'prepare_grade_settings', args: { revisesActionId: 'baseline-1' } } },
    ] } }] }), { status: 200 })) as unknown as typeof fetch;
    const pending = [{ id: 'baseline-1', kind: 'gradeSettingsProposal' as const,
      originalRequest: 'Set my prior CGPA to 3.2', preview: 'Prior CGPA 3.2' }];
    expect(await routePaToolCalls('key', 'Actually make it 3.3', 'marks',
      { planner: true, marks: true, calendar: false }, request, [], undefined, pending))
      .toMatchObject({ calls: ['prepare_grade_settings'],
        revisions: { prepare_grade_settings: 'baseline-1' } });
  });
});
