// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { PaSchedulePlans, type ScheduleDependencies } from '../src/main/services/pa-schedule-plans';
import { scheduleDates, scheduleRecurrence } from '../src/main/services/pa-schedule-intent';
import type { PaScheduleIntent } from '../src/shared/pa';
import { plannerSyncPayload, plannerItemFromCloud } from '../src/shared/planner-sync';

describe('finite Schedule Plans and durable execution', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); });
  function setup() {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const chatId = database.createPaChat(accountId).id;
    const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const intent: PaScheduleIntent = { mode: 'flexible', title: 'LeetCode', startDate: date, endDate: date,
      durationMinutes: 60, sessionsPerDay: 2, earliest: '12:00', latest: '21:00', fixedTimes: [],
      excludedTimes: [{ start: '12:00', end: '14:00' }, { start: '18:00', end: '19:00' }],
      weekdays: [0, 1, 2, 3, 4, 5, 6], frequency: 'daily', interval: 1, planner: true, calendar: true,
      calendarId: 'primary', clarification: '' };
    const dependencies: ScheduleDependencies = { occupied: vi.fn().mockResolvedValue([]),
      savePlanner: vi.fn().mockImplementation(async (item) => { database!.savePlannerItem(item); return { ok: true, data: [] }; }),
      createCalendar: vi.fn().mockResolvedValue({ ok: true, data: null }), canWrite: vi.fn().mockReturnValue(true),
      selected: vi.fn().mockImplementation((id) => database!.getSelectedAccountId() === id), changed: vi.fn() };
    const engine = new PaSchedulePlans(database, dependencies);
    return { accountId, chatId, intent, dependencies, engine };
  }
  it('prepares flexible alternatives around meals and commitments without writes', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    vi.mocked(dependencies.occupied).mockResolvedValue([{ startsAt: `${intent.startDate}T14:00:00+08:00`,
      endsAt: `${intent.startDate}T15:00:00+08:00`, source: 'calendar' }]);
    const plan = await engine.prepare(accountId, chatId, 'Plan flexible sessions.', intent);
    expect(plan.sessions.map((session) => session.plannerItem.dueTime)).toEqual(['15:15', '16:30']);
    expect(plan.jobs).toHaveLength(2);
    expect(plan.sessions[0].plannerItem.revisionForPlannerItemId).toBeNull();
    expect(dependencies.savePlanner).not.toHaveBeenCalled();
    expect(dependencies.createCalendar).not.toHaveBeenCalled();
  });
  it('prepares more than ninety days and five hundred sessions without a total cap', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const endDate = new Date(Date.parse(`${intent.startDate}T00:00:00Z`) + 179 * 86_400_000).toISOString().slice(0, 10);
    const plan = await engine.prepare(accountId, chatId, 'Plan 180 days.', { ...intent, endDate, sessionsPerDay: 3 });
    expect(plan.sessions).toHaveLength(540);
    expect(plan.jobs).toHaveLength(540);
    expect(dependencies.occupied).toHaveBeenCalledTimes(26);
  });
  it('asks how to proceed on insufficient days, with no partial proposal or invented times', async () => {
    const { accountId, chatId, intent, engine } = setup();
    await expect(engine.prepare(accountId, chatId, 'Fit two sessions.', { ...intent, earliest: '16:00', latest: '17:00' }))
      .rejects.toThrow('Would you like');
    expect(database!.listPaSchedulePlans(accountId)).toHaveLength(0);
  });
  it('uses two real recurring parents while retaining every Planner occurrence', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const endDate = new Date(Date.parse(`${intent.startDate}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
    const plan = await engine.prepare(accountId, chatId, 'Same times every day.', { ...intent,
      endDate, mode: 'recurring', fixedTimes: ['15:00', '20:00'] });
    expect(plan.sessions).toHaveLength(6); expect(plan.jobs).toHaveLength(2);
    expect(plan.jobs[0].recurrence[0]).toContain('FREQ=DAILY');
    engine.approve(accountId, plan.id); await engine.wait(accountId);
    expect(database!.getPaSchedulePlan(accountId, plan.id)?.state).toBe('applied');
    expect(dependencies.savePlanner).toHaveBeenCalledTimes(6);
    expect(dependencies.createCalendar).toHaveBeenCalledTimes(2);
  });
  it('persists partial Calendar failure and retries without repeating Planner or completed Google work', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const plan = await engine.prepare(accountId, chatId, 'Save both.', intent);
    vi.mocked(dependencies.createCalendar).mockResolvedValueOnce({ ok: true, data: null })
      .mockResolvedValueOnce({ ok: false, code: 'CONNECTIVITY', message: 'Response unknown' });
    engine.approve(accountId, plan.id); await engine.wait(accountId);
    expect(database!.getPaSchedulePlan(accountId, plan.id)).toMatchObject({ state: 'paused', jobs: [
      { state: 'applied' }, { state: 'pending', attemptedAt: expect.any(String) },
    ] });
    const recovered = new PaSchedulePlans(database!, dependencies);
    recovered.approve(accountId, plan.id); await recovered.wait(accountId);
    expect(dependencies.savePlanner).toHaveBeenCalledTimes(2);
    expect(dependencies.createCalendar).toHaveBeenCalledTimes(3);
    expect(database!.getPaSchedulePlan(accountId, plan.id)?.state).toBe('applied');
    expect(engine.approve(accountId, plan.id).state).toBe('applied');
  });
  it('queues approvals FIFO and blocks repeated approval while running', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const first = await engine.prepare(accountId, chatId, 'First', intent);
    const second = await engine.prepare(accountId, chatId, 'Second', intent);
    const jobs: string[] = [];
    vi.mocked(dependencies.createCalendar).mockImplementation(async (_account, _calendar, job) => {
      jobs.push(job.id); return { ok: true, data: null };
    });
    engine.approve(accountId, first.id); engine.approve(accountId, second.id);
    expect(() => engine.approve(accountId, first.id)).toThrow();
    await engine.wait(accountId);
    expect(jobs).toEqual([...first.jobs, ...second.jobs].map((job) => job.id));
  });
  it('pauses before any writes when availability changed after review', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const plan = await engine.prepare(accountId, chatId, 'Save plan.', intent);
    vi.mocked(dependencies.occupied).mockResolvedValue([{ startsAt: plan.sessions[0].startsAt,
      endsAt: plan.sessions[0].endsAt, source: 'calendar' }]);
    engine.approve(accountId, plan.id); await engine.wait(accountId);
    expect(database!.getPaSchedulePlan(accountId, plan.id)?.state).toBe('paused');
    expect(dependencies.savePlanner).not.toHaveBeenCalled(); expect(dependencies.createCalendar).not.toHaveBeenCalled();
  });
  it('recovers interrupted execution as paused and preserves completed effects when cancelling remaining work', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const plan = await engine.prepare(accountId, chatId, 'Save plan.', intent);
    plan.state = 'running'; plan.approvedAt = new Date().toISOString(); plan.sessions[0].plannerState = 'applied';
    database!.savePlannerItem(plan.sessions[0].plannerItem); database!.savePaSchedulePlan(plan);
    engine.recover(accountId);
    expect(database!.getPaSchedulePlan(accountId, plan.id)?.state).toBe('paused');
    engine.dismiss(accountId, plan.id);
    expect(database!.getPlannerItem(accountId, plan.sessions[0].id)).not.toBeNull();
    expect(dependencies.createCalendar).not.toHaveBeenCalled();
  });
  it('keeps group and Google identifiers in the ordinary Planner sync payload', async () => {
    const { accountId, chatId, intent, engine } = setup();
    const plan = await engine.prepare(accountId, chatId, 'Save both.', intent);
    const item = plan.sessions[0].plannerItem;
    expect(plannerItemFromCloud(accountId, plannerSyncPayload(item), null).scheduleLink).toEqual(item.scheduleLink);
    expect(item.scheduleLink).toMatchObject({ planId: plan.id, sessionId: item.id, eventId: plan.jobs[0].id });
  });

  it('excludes an unselected session and its Calendar job from execution', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const plan = await engine.prepare(accountId, chatId, 'Save both.', intent);
    engine.select(accountId, plan.id, plan.sessions[1].id, false);
    engine.approve(accountId, plan.id); await engine.wait(accountId);
    expect(dependencies.savePlanner).toHaveBeenCalledOnce(); expect(dependencies.createCalendar).toHaveBeenCalledOnce();
    expect(database!.getPaSchedulePlan(accountId, plan.id)?.jobs[1].state).toBe('skipped');
  });

  it('does not overwrite a manual edit while reconciling an interrupted Planner write', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const plan = await engine.prepare(accountId, chatId, 'Save both.', intent);
    database!.savePlannerItem({ ...plan.sessions[0].plannerItem, title: 'Manually changed' });
    engine.approve(accountId, plan.id); await engine.wait(accountId);
    expect(database!.getPaSchedulePlan(accountId, plan.id)?.error).toContain('changed after review');
    expect(dependencies.savePlanner).not.toHaveBeenCalled(); expect(dependencies.createCalendar).not.toHaveBeenCalled();
  });

  it('pauses safely during a pending write and does not undo the completed effect', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const plan = await engine.prepare(accountId, chatId, 'Save both.', intent);
    let finish!: () => void;
    vi.mocked(dependencies.savePlanner).mockImplementationOnce(async (item) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      database!.savePlannerItem(item); return { ok: true, data: [] };
    });
    engine.approve(accountId, plan.id);
    await vi.waitFor(() => expect(finish).toBeDefined());
    engine.pause(accountId, plan.id); finish(); await engine.wait(accountId);
    expect(database!.getPaSchedulePlan(accountId, plan.id)).toMatchObject({ state: 'paused', sessions: [
      { plannerState: 'applied' }, { plannerState: 'pending' },
    ] });
    expect(dependencies.createCalendar).not.toHaveBeenCalled();
    engine.approve(accountId, plan.id); await engine.wait(accountId);
    expect(dependencies.savePlanner).toHaveBeenCalledTimes(2);
  });
  it('will not silently move conflicting fixed times or choose an ambiguous mode', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    await expect(engine.prepare(accountId, chatId, 'Ambiguous', { ...intent, mode: 'clarify' })).rejects.toThrow('fixed recurring');
    vi.mocked(dependencies.occupied).mockResolvedValue([{ startsAt: `${intent.startDate}T15:00:00+08:00`,
      endsAt: `${intent.startDate}T16:00:00+08:00`, source: 'calendar' }]);
    await expect(engine.prepare(accountId, chatId, 'Fixed', { ...intent, mode: 'recurring', fixedTimes: ['15:00', '20:00'] }))
      .rejects.toThrow('Nothing was prepared');
  });

  it('avoids uncertain commitments when possible and clarifies them only if the full plan cannot fit', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    vi.mocked(dependencies.occupied).mockResolvedValue([{ startsAt: `${intent.startDate}T14:00:00+08:00`,
      endsAt: `${intent.startDate}T15:00:00+08:00`, source: 'calendar', uncertainTitle: 'Project reminder' }]);
    const clear = await engine.prepare(accountId, chatId, 'Plan around commitments.', intent);
    expect(clear.sessions[0].plannerItem.dueTime).toBe('15:15');
    await expect(engine.prepare(accountId, chatId, 'Only afternoon.', { ...intent, earliest: '14:00', latest: '15:00', sessionsPerDay: 1 }))
      .rejects.toThrow('Do those entries take up time');
  });

  it('uses Malaysia midnight for all-day Calendar commitments', async () => {
    const { accountId, chatId, intent, dependencies, engine } = setup();
    const next = new Date(Date.parse(`${intent.startDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    vi.mocked(dependencies.occupied).mockResolvedValue([{ startsAt: intent.startDate, endsAt: next, source: 'calendar' }]);
    await expect(engine.prepare(accountId, chatId, 'Early session.', { ...intent, earliest: '02:00', latest: '04:00', sessionsPerDay: 1 }))
      .rejects.toThrow('Nothing was prepared');
  });
  it('uses inclusive dates and preserves weekly repeat phase', () => {
    const { intent } = setup();
    const weekly = { ...intent, startDate: '2026-10-06', endDate: '2026-11-02', weekdays: [1], frequency: 'weekly' as const, interval: 2 };
    expect(scheduleDates(weekly)).toEqual(['2026-10-19', '2026-11-02']);
    expect(scheduleRecurrence(weekly)).toEqual(['RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=MO;UNTIL=20261102T155959Z']);
  });

  it('matches monthly/yearly same-date expansion to the Calendar rule', () => {
    const { intent } = setup();
    const monthly = { ...intent, startDate: '2026-01-31', endDate: '2026-05-31', frequency: 'monthly' as const };
    expect(scheduleDates(monthly)).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
    expect(scheduleRecurrence(monthly)[0]).toContain('BYMONTHDAY=31');
    const yearly = { ...intent, startDate: '2028-02-29', endDate: '2032-02-29', frequency: 'yearly' as const };
    expect(scheduleDates(yearly)).toEqual(['2028-02-29', '2032-02-29']);
    expect(scheduleRecurrence(yearly)[0]).toContain('BYMONTHDAY=29;BYMONTH=2');
  });
});
