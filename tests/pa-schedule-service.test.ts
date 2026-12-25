// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { PaService } from '../src/main/services/pa-service';
import type { PaGoogleCalendarService } from '../src/main/services/pa-google-calendar';
import type { TendoService } from '../src/main/services/tendo-service';
import type { routePaToolCalls } from '../src/main/services/pa-tool-router';
import type { generatePaAnswer } from '../src/main/services/pa-model-client';
import type { PaScheduleIntent } from '../src/shared/pa';

describe('chat Schedule Plan preparation and journalled execution', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });
  function setup() {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaGoogleConnection(accountId, 'client', 'secret', 'refresh');
    database.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['primary']);
    const credentials = new PaCredentials(database, new TestCredentialCipher()); credentials.saveApiKey('test-key');
    const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const draft: PaScheduleIntent = { mode: 'flexible', title: 'LeetCode', startDate: date, endDate: date,
      durationMinutes: 60, sessionsPerDay: 1, earliest: '14:00', latest: '21:00', fixedTimes: [], excludedTimes: [],
      weekdays: [0, 1, 2, 3, 4, 5, 6], frequency: 'daily', interval: 1, planner: true, calendar: true,
      calendarId: 'primary', clarification: '' };
    const route = vi.fn().mockResolvedValue({ calls: ['prepare_schedule_plan'], drafts: { schedule: draft } }) as typeof routePaToolCalls;
    const generate = vi.fn().mockResolvedValue({ answer: 'Explanation', needsEscalation: false, sources: [], modelId: 'gemini-3.5-flash-lite' }) as typeof generatePaAnswer;
    const existing = new Map<string, object>();
    const calendar = { ensureFreshEvents: vi.fn().mockResolvedValue(true), canWrite: vi.fn().mockReturnValue(true),
      listLiveOverlaps: vi.fn().mockResolvedValue([]), getLiveEvent: vi.fn().mockImplementation(async (_account, _calendar, id) => existing.get(id) ?? null),
      createEvent: vi.fn().mockImplementation(async (_account, _calendar, id, title, startsAt, endsAt, recurrence) => {
        existing.set(id, { id, summary: title, start: { dateTime: startsAt }, end: { dateTime: endsAt }, recurrence });
        return { ok: false, code: 'CONNECTIVITY', message: 'Response lost' };
      }) };
    const planner = { savePlannerItem: vi.fn().mockImplementation(async (item) => {
      database!.savePlannerItem(item); return { ok: true, data: [] };
    }), removePlannerItem: vi.fn() } as unknown as TendoService;
    const pa = new PaService(database, credentials, generate, undefined, calendar as unknown as PaGoogleCalendarService,
      undefined, undefined, undefined, planner, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, route);
    return { accountId, draft, route, calendar, planner, pa };
  }
  it('reconciles a created event after a lost response and records verified chat results without panel polling', async () => {
    const { accountId, pa, calendar, planner } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Flexible LeetCode in Planner and Google.', 'planner');
    expect(prepared.ok).toBe(true);
    if (!prepared.ok || !prepared.data.schedulePlanId) return;
    const id = prepared.data.schedulePlanId;
    expect(pa.scheduleOperation(accountId, id, 'apply')).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(database!.getPaSchedulePlan(accountId, id)?.state).toBe('paused'));
    expect(pa.deleteChat(accountId, prepared.data.chatId)).toMatchObject({ ok: false });
    expect(calendar.createEvent).toHaveBeenCalledOnce();
    expect(pa.scheduleOperation(accountId, id, 'apply')).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(database!.getPaSchedulePlan(accountId, id)?.state).toBe('applied'));
    await vi.waitFor(() => expect(database!.listPaMessages(accountId, prepared.data.chatId).at(-1)?.text).toContain('Google events confirmed'));
    expect(calendar.createEvent).toHaveBeenCalledOnce(); expect(planner.savePlannerItem).toHaveBeenCalledOnce();
    expect(database!.listPaMessages(accountId, prepared.data.chatId).at(-1)?.text).toContain('1/1');
  });
  it('supersedes a pending plan in chat without writing or reviving its old sessions', async () => {
    const { accountId, pa, route, draft, calendar, planner } = setup();
    const first = await pa.sendMessage(accountId, null, 'Flexible plan.', 'planner');
    if (!first.ok || !first.data.schedulePlanId) throw new Error('Expected first plan');
    vi.mocked(route).mockResolvedValue({ calls: ['prepare_schedule_plan'], revisions: { prepare_schedule_plan: first.data.schedulePlanId },
      drafts: { schedule: { ...draft, earliest: '16:00' } } });
    const second = await pa.sendMessage(accountId, first.data.chatId, 'Actually after 4 PM.', 'planner');
    expect(second).toMatchObject({ ok: true, data: { schedulePlanId: expect.any(String) } });
    if (!second.ok) return;
    expect(database!.getPaSchedulePlan(accountId, first.data.schedulePlanId)).toMatchObject({ state: 'dismissed', supersededBy: second.data.schedulePlanId });
    expect(pa.scheduleOperation(accountId, first.data.schedulePlanId, 'apply')).toMatchObject({ ok: false });
    expect(calendar.createEvent).not.toHaveBeenCalled(); expect(planner.savePlannerItem).not.toHaveBeenCalled();
  });
  it('will not prepare from an unavailable Google window or another Profile', async () => {
    const { accountId, pa, calendar } = setup();
    calendar.listLiveOverlaps.mockRejectedValue(new Error('Google unavailable'));
    const result = await pa.sendMessage(accountId, null, 'Flexible plan.', 'planner');
    expect(result.ok).toBe(true);
    if (result.ok) { expect(result.data.schedulePlanId).toBeUndefined(); expect(result.data.messages.at(-1)?.text).toContain('Google unavailable'); }
    expect(database!.listPaSchedulePlans(accountId)).toHaveLength(0);
    expect(pa.scheduleOperation('other-profile', 'anything', 'apply')).toMatchObject({ ok: false });
  });
});
