import { randomBytes, randomUUID } from 'node:crypto';
import type { PlannerItem, AppResult } from '../../shared/contracts';
import type { PaSchedulePlan, PaScheduleIntent, PaScheduleSession, PaScheduleCalendarJob } from '../../shared/pa';
import type { DatabaseService } from '../persistence/database';
import { scheduleDates, scheduleRecurrence, paScheduleIntentSchema } from './pa-schedule-intent';
import { parseBusyTime, type PaBusyInterval } from './pa-planning';

export interface ScheduleDependencies {
  occupied(accountId: string, from: string, to: string, ownEventIds: string[], prompt: string, ownPlannerIds?: string[]): Promise<PaBusyInterval[]>;
  savePlanner(item: PlannerItem): Promise<AppResult<unknown>>;
  createCalendar(accountId: string, calendarId: string, job: PaScheduleCalendarJob): Promise<AppResult<unknown>>;
  canWrite(accountId: string, calendarId: string): boolean;
  selected(accountId: string): boolean;
  changed(accountId: string): void;
}
const instant = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`).toISOString();
const dayEnd = (date: string) => new Date(Date.parse(`${date}T00:00:00+08:00`) + 86_400_000).toISOString();
const clockMinutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const clockAt = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const collision = (start: string, end: string, busy: PaBusyInterval[], buffer = 15) => busy.some((item) =>
  Date.parse(start) < parseBusyTime(item.endsAt) + buffer * 60_000 && Date.parse(end) > parseBusyTime(item.startsAt) - buffer * 60_000);
const yieldWork = () => new Promise<void>((resolve) => setImmediate(resolve));

export class PaSchedulePlans {
  private readonly active = new Map<string, Promise<void>>();
  constructor(private readonly database: DatabaseService, private readonly dependencies: ScheduleDependencies) {
    // Never silently continue an interrupted approval on startup. Retry rechecks current facts.
  }
  private check(accountId: string, chatId: string) {
    if (!this.dependencies.selected(accountId) || !this.database.getPaChat(accountId, chatId)) throw new Error('Choose the original Profile and chat.');
  }
  async prepare(accountId: string, chatId: string, prompt: string, draft: PaScheduleIntent,
    progress: (text: string) => void = () => {}): Promise<PaSchedulePlan> {
    this.check(accountId, chatId);
    const intent = paScheduleIntentSchema.parse(draft);
    if (intent.clarification || intent.mode === 'clarify') throw new Error(intent.clarification || 'Do you want fixed recurring times or flexible sessions?');
    if (!intent.title || (!intent.planner && !intent.calendar)) throw new Error('Specify a title and whether to save in Planner, Google Calendar, or both.');
    if (intent.earliest >= intent.latest) throw new Error('The daily time window must have a start before its end.');
    if (intent.mode === 'recurring' && (intent.fixedTimes.length !== intent.sessionsPerDay
      || new Set(intent.fixedTimes).size !== intent.fixedTimes.length)) throw new Error('What exact fixed times should the recurring sessions use?');
    if (intent.calendar && !this.dependencies.canWrite(accountId, intent.calendarId)) throw new Error('Choose a selected writable Google Calendar.');
    const dates = scheduleDates(intent);
    if (!dates.length) throw new Error('No dates match this range and repeating pattern. Which dates should I use?');
    const firstPossible = intent.mode === 'recurring' ? intent.fixedTimes.slice().sort()[0] : intent.earliest;
    if (Date.parse(instant(dates[0], firstPossible)) < Date.now() + 60_000 && intent.mode === 'recurring') {
      throw new Error('A fixed session in the first day is already past or too close. Which future start date should I use?');
    }
    const semesterId = this.database.getCurrentSemester(accountId)?.id;
    if (!semesterId) throw new Error('The active semester is unavailable.');
    const id = randomUUID(), now = new Date().toISOString();
    const sessions: PaScheduleSession[] = [], jobs: PaScheduleCalendarJob[] = [];
    const failures: Array<{ date: string; fitted: number }> = [];
    const uncertainTitles = new Set<string>();
    const recurrenceIds = intent.fixedTimes.map(() => randomBytes(16).toString('hex'));
    for (let offset = 0; offset < dates.length; offset += 7) {
      this.check(accountId, chatId);
      const days = dates.slice(offset, offset + 7);
      progress(`Checking ${days[0]} to ${days.at(-1)} · ${offset} of ${dates.length} days`);
      const occupied = await this.dependencies.occupied(accountId, instant(days[0], '00:00'), dayEnd(days.at(-1)!), [], prompt);
      for (const interval of occupied) if (interval.uncertainTitle) uncertainTitles.add(interval.uncertainTitle);
      for (const date of days) {
        const occupiedDay = occupied.slice();
        const excluded = intent.excludedTimes.map((item) => ({ startsAt: instant(date, item.start), endsAt: instant(date, item.end), source: 'planner' as const }));
        const times = intent.mode === 'recurring' ? intent.fixedTimes
          : Array.from({ length: Math.max(0, Math.floor((clockMinutes(intent.latest) - clockMinutes(intent.earliest)) / 15) + 1) },
            (_, index) => clockAt(clockMinutes(intent.earliest) + index * 15));
        let fitted = 0;
        for (const [timeIndex, time] of times.entries()) {
          if (fitted === intent.sessionsPerDay) break;
          const startsAt = instant(date, time), endsAt = new Date(Date.parse(startsAt) + intent.durationMinutes * 60_000).toISOString();
          const endMinutes = clockMinutes(time) + intent.durationMinutes;
          if (Date.parse(startsAt) < Date.now() + 60_000 || endMinutes > clockMinutes(intent.latest)
            || clockMinutes(time) < clockMinutes(intent.earliest) || collision(startsAt, endsAt, occupiedDay)
            || collision(startsAt, endsAt, excluded, 0)) continue;
          const sessionId = randomUUID();
          const eventId = intent.mode === 'recurring' ? recurrenceIds[timeIndex] : randomBytes(16).toString('hex');
          const title = `${intent.title} · ${date} · session ${fitted + 1}`.slice(0, 160);
          const item: PlannerItem = { id: sessionId, accountId, semesterId, type: 'study_session', title, courseCode: null,
            dueDate: date, dueTime: time, status: 'planned', priority: 'medium', notes: '', link: null, submissionUrl: null,
            attachmentPaths: [], studyDurationMinutes: intent.durationMinutes, revisionForPlannerItemId: null,
            remindersEnabled: false, reminders: [], createdAt: now, updatedAt: now,
            scheduleLink: { planId: id, sessionId, mode: intent.mode, calendarId: intent.calendar ? intent.calendarId : null,
              eventId: intent.calendar ? eventId : null, startsAt, endsAt } };
          sessions.push({ id: sessionId, date, startsAt, endsAt, selected: true, plannerItem: item,
            calendarEventId: eventId, seriesIndex: timeIndex, plannerState: intent.planner ? 'pending' : 'skipped', error: null });
          occupiedDay.push({ startsAt, endsAt, source: 'planner' }); fitted += 1;
        }
        if (fitted !== intent.sessionsPerDay) failures.push({ date, fitted });
      }
      await yieldWork();
    }
    if (failures.length && uncertainTitles.size) throw new Error(`I could not fit the full plan while avoiding uncertain Calendar entries: ${[...uncertainTitles].slice(0, 4).join(', ')}. Do those entries take up time or are they just reminders? Nothing was prepared.`);
    if (failures.length) throw new Error(`I could not fit the requested sessions on ${failures.length} day(s): `
      + failures.slice(0, 12).map((day) => `${day.date} (${day.fitted}/${intent.sessionsPerDay} fit)`).join(', ')
      + '. Nothing was prepared. Would you like different hours, shorter/fewer sessions, or to skip specific days?');
    if (intent.calendar) {
      const groups = intent.mode === 'recurring' ? recurrenceIds.map((eventId) => sessions.filter((session) => session.calendarEventId === eventId))
        : sessions.map((session) => [session]);
      for (const group of groups) if (group.length) jobs.push({ id: group[0].calendarEventId,
        title: intent.mode === 'recurring' ? intent.title : group[0].plannerItem.title,
        startsAt: group[0].startsAt, endsAt: group[0].endsAt, recurrence: intent.mode === 'recurring' ? scheduleRecurrence(intent) : [],
        sessionIds: group.map((session) => session.id), state: 'pending', attemptedAt: null, error: null });
    }
    this.check(accountId, chatId);
    if (this.database.getCurrentSemester(accountId)?.id !== semesterId) throw new Error('The active semester changed during planning. Ask again.');
    const plan: PaSchedulePlan = { id, accountId, chatId, semesterId, prompt, intent, sessions, jobs,
      createdAt: now, state: 'pending', approvedAt: null, error: null, calendarChecked: Boolean(intent.calendar), finishedAt: null };
    this.database.savePaSchedulePlan(plan); return plan;
  }

  select(accountId: string, planId: string, sessionId: string, selected: boolean): PaSchedulePlan {
    const plan = this.database.getPaSchedulePlan(accountId, planId);
    if (!plan) throw new Error('The Schedule Plan is unavailable.');
    this.check(accountId, plan.chatId);
    if (plan.state !== 'pending') throw new Error('Only an unapplied plan can change selection.');
    if (plan.intent.mode === 'recurring') throw new Error('A recurring series needs its exact repeat pattern. Correct the plan in chat instead of excluding individual dates.');
    const session = plan.sessions.find((item) => item.id === sessionId);
    if (!session) throw new Error('That session is unavailable.');
    session.selected = selected;
    for (const job of plan.jobs.filter((job) => job.sessionIds.includes(sessionId))) job.state = selected ? 'pending' : 'skipped';
    this.database.savePaSchedulePlan(plan); return plan;
  }
  dismiss(accountId: string, planId: string): PaSchedulePlan {
    const plan = this.database.getPaSchedulePlan(accountId, planId);
    if (!plan) throw new Error('The Schedule Plan is unavailable.');
    this.check(accountId, plan.chatId);
    if (['running', 'queued'].includes(plan.state)) throw new Error('Pause the queue before discarding remaining work.');
    if (plan.state === 'applied') throw new Error('This plan is already saved. Request deletion to remove its records.');
    plan.state = 'dismissed'; plan.error = plan.approvedAt ? 'Remaining work cancelled. Completed records were not undone.' : null;
    this.database.savePaSchedulePlan(plan); return plan;
  }
  pause(accountId: string, planId: string): PaSchedulePlan {
    const plan = this.database.getPaSchedulePlan(accountId, planId);
    if (!plan) throw new Error('The Schedule Plan is unavailable.');
    this.check(accountId, plan.chatId);
    if (!['running', 'queued'].includes(plan.state)) throw new Error('This queue is not running.');
    plan.state = 'paused'; plan.error = 'Paused. An in-flight write may finish; Retry will recheck its result.';
    this.database.savePaSchedulePlan(plan); return plan;
  }
  approve(accountId: string, planId: string): PaSchedulePlan {
    this.recover(accountId);
    const plan = this.database.getPaSchedulePlan(accountId, planId);
    if (!plan) throw new Error('The Schedule Plan is unavailable.');
    this.check(accountId, plan.chatId);
    if (plan.state === 'applied') return plan;
    if (!['pending', 'paused'].includes(plan.state)) throw new Error('This plan is not available for approval/retry.');
    if (!plan.sessions.some((item) => item.selected)) throw new Error('Select at least one session.');
    plan.state = 'queued'; plan.approvedAt ??= new Date().toISOString(); plan.error = null;
    this.database.savePaSchedulePlan(plan); this.kick(accountId); return plan;
  }
  recover(accountId: string): void {
    if (this.active.has(accountId)) return;
    for (const plan of this.database.listPaSchedulePlans(accountId)) if (['queued', 'running'].includes(plan.state)) {
      plan.state = 'paused'; plan.error = 'Execution was interrupted. Retry to recheck and continue remaining work.';
      this.database.savePaSchedulePlan(plan);
    }
  }
  async wait(accountId: string): Promise<void> { await this.active.get(accountId); }
  private kick(accountId: string): void {
    if (this.active.has(accountId)) return;
    const work = Promise.resolve().then(async () => {
      for (;;) {
        const plan = this.database.listPaSchedulePlans(accountId).find((item) => item.state === 'queued');
        if (!plan) break;
        await this.execute(plan);
        if (!this.dependencies.selected(accountId)) break;
      }
    }).finally(() => this.active.delete(accountId));
    this.active.set(accountId, work);
    void work.catch(() => { /* Persisted running jobs become paused on the next read/restart. */ });
  }
  private async execute(initial: PaSchedulePlan): Promise<void> {
    const { accountId, id } = initial;
    let plan = initial;
    const load = () => {
      const latest = this.database.getPaSchedulePlan(accountId, id);
      if (!latest) throw new Error('The plan was removed.');
      if (!this.dependencies.selected(accountId) || this.database.getCurrentSemester(accountId)?.id !== latest.semesterId) {
        throw new Error('The Profile or semester changed. Resume from the original Profile.');
      }
      if (latest.state !== 'running') throw new Error(latest.error ?? 'The queue was paused.');
      return latest;
    };
    const persist = () => {
      const latest = this.database.getPaSchedulePlan(accountId, id);
      if (!latest) return;
      if (latest.state !== 'running') { plan.state = latest.state; plan.error = latest.error; }
      this.database.savePaSchedulePlan(plan); this.dependencies.changed(accountId);
    };
    try {
      plan.state = 'running'; this.database.savePaSchedulePlan(plan);
      const selected = plan.sessions.filter((session) => session.selected);
      // Recheck seven-day chunks before writing. Never schedule partial days outside approval.
      for (let offset = 0; offset < selected.length; offset += 32) {
        plan = load();
        const chunk = selected.slice(offset, offset + 32);
        const ownIds = plan.jobs.filter((job) => job.state === 'applied' || job.attemptedAt).map((job) => job.id);
        const from = new Date(Math.min(...chunk.map((session) => Date.parse(session.startsAt)))).toISOString();
        const to = new Date(Math.max(...chunk.map((session) => Date.parse(session.endsAt)))).toISOString();
        const busy = await this.dependencies.occupied(accountId, from,
          to, ownIds, plan.prompt, selected.map((session) => session.plannerItem.id));
        for (const session of chunk) {
          const current = this.database.getPlannerItem(accountId, session.plannerItem.id);
          if (current && !this.matchesPlanner(current, session.plannerItem)) throw new Error('A saved session changed after review. Correct the remaining plan rather than overwriting it.');
          if (session.plannerState !== 'applied' && !plan.jobs.some((job) => job.state === 'applied' && job.sessionIds.includes(session.id))
            && (Date.parse(session.startsAt) < Date.now() + 60_000 || collision(session.startsAt, session.endsAt, busy))) {
            throw new Error(`The approved slot ${session.date} is now unavailable or past. Nothing further will be saved; correct the remaining plan in chat.`);
          }
        }
        await yieldWork();
      }
      for (const original of selected) {
        plan = load();
        const session = plan.sessions.find((item) => item.id === original.id)!;
        if (session.plannerState !== 'pending') continue;
        const existing = this.database.getPlannerItem(accountId, session.plannerItem.id);
        if (existing && !this.matchesPlanner(existing, session.plannerItem)) {
          throw new Error('A Planner target was edited after an interrupted write. Review the current item rather than overwriting it.');
        }
        if (!existing) {
          const busy = await this.dependencies.occupied(accountId, session.startsAt, session.endsAt,
            plan.jobs.filter((job) => job.state === 'applied' || job.attemptedAt).map((job) => job.id), plan.prompt,
            plan.sessions.map((item) => item.plannerItem.id));
          plan = load();
          if (Date.parse(session.startsAt) < Date.now() + 60_000 || collision(session.startsAt, session.endsAt, busy)) {
            throw new Error('The next session is no longer available. Correct the remaining plan before continuing.');
          }
          const result = await this.dependencies.savePlanner(session.plannerItem);
          if (!result.ok) throw new Error(result.message);
        }
        const updated = plan.sessions.find((item) => item.id === session.id)!;
        updated.plannerState = 'applied'; updated.error = null; persist(); await yieldWork();
      }
      for (const original of initial.jobs) {
        plan = load();
        const job = plan.jobs.find((item) => item.id === original.id)!;
        if (job.state !== 'pending' || !job.sessionIds.some((sessionId) => selected.some((session) => session.id === sessionId))) continue;
        if (!this.dependencies.canWrite(accountId, plan.intent.calendarId)) throw new Error('The selected Calendar is no longer writable. Reconnect and Retry.');
        job.attemptedAt ??= new Date().toISOString(); persist();
        const result = await this.dependencies.createCalendar(accountId, plan.intent.calendarId, job);
        if (!result.ok) { job.error = result.message; persist(); throw new Error(result.message); }
        job.state = 'applied'; job.error = null; persist(); await yieldWork();
      }
      plan = load(); plan.state = 'applied'; plan.error = null; plan.finishedAt = new Date().toISOString();
      this.database.savePaSchedulePlan(plan); this.dependencies.changed(accountId);
    } catch (error) {
      const latest = this.database.getPaSchedulePlan(accountId, id);
      if (latest && latest.state !== 'dismissed') {
        latest.state = 'paused'; latest.error = error instanceof Error ? error.message : 'The execution result could not be confirmed.';
        this.database.savePaSchedulePlan(latest); this.dependencies.changed(accountId);
      }
    }
  }

  private matchesPlanner(current: PlannerItem, expected: PlannerItem): boolean {
    return current.title === expected.title && current.type === expected.type && current.dueDate === expected.dueDate
      && current.dueTime === expected.dueTime && current.studyDurationMinutes === expected.studyDurationMinutes
      && current.status === expected.status && current.notes === expected.notes
      && (current.semesterId ?? expected.semesterId) === expected.semesterId
      && JSON.stringify(current.scheduleLink) === JSON.stringify(expected.scheduleLink);
  }
}
