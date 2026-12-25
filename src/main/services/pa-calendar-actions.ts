import { randomBytes, randomUUID } from 'node:crypto';
import type { AppResult } from '../../shared/contracts';
import type { PaCalendarDraftInput, PaCalendarDraftQuestion, PaCalendarProposal, PaGoogleEvent } from '../../shared/pa';
import type { DatabaseService } from '../persistence/database';
import type { PaGoogleCalendarService } from './pa-google-calendar';
import type { PaCredentials } from './pa-credentials';
import { buildPaContext } from './pa-context';
import { judgePaCalendarContext } from './pa-calendar-judgment';
import { truncateCalendarRecurrence } from './pa-calendar-deletion';

const failed = (message: string): AppResult<never> => ({ ok: false, code: 'VALIDATION', message });

export class PaCalendarActions {
  private readonly applying = new Set<string>();

  constructor(private readonly database: DatabaseService, private readonly calendar: PaGoogleCalendarService,
    private readonly onLocalDataChanged: (accountId: string) => void = () => {},
    private readonly credentials?: PaCredentials,
    private readonly judgeCalendar: typeof judgePaCalendarContext = judgePaCalendarContext) {}

  private async overlapStatus(accountId: string, chatId: string, startsAt: string, endsAt: string,
    except?: { calendarId: string; eventId: string }): Promise<{ status: 'free' | 'busy' | 'uncertain'; event?: PaGoogleEvent }> {
    if (!this.credentials) return { status: await this.calendar.hasLiveConflict(accountId, startsAt, endsAt, except) ? 'busy' : 'free' };
    const overlaps = await this.calendar.listLiveOverlaps(accountId, startsAt, endsAt, except);
    const undecided = overlaps.filter((event) => !this.database.getPaCalendarTimeDecision(accountId, event)
      && event.transparency !== 'transparent');
    const decisions = new Map<string, 'busy' | 'reminder' | 'uncertain'>();
    if (undecided.length > 0) {
      const key = this.credentials.getApiKey();
      if (!key) throw new Error('Add a Gemini API key to check Calendar conflicts.');
      for (let start = 0; start < undecided.length; start += 24) {
        const batch = undecided.slice(start, start + 24);
        const context = buildPaContext(this.database, accountId, chatId, 'planner');
        const packet = { ...context, changes: [], calendarEvents: batch.map((event) => ({ id: event.id,
          calendarId: event.calendarId, summary: event.summary, description: event.description?.slice(0, 400) ?? null,
          location: event.location, startsAt: event.startsAt, endsAt: event.endsAt,
          transparency: event.transparency ?? null })) };
        const judgment = await this.judgeCalendar(key, 'planning', 'Does this Calendar event occupy the proposed time?', packet);
        judgment.events.forEach((decision, index) => {
          const event = batch[index];
          decisions.set(`${event.calendarId}\0${event.id}`, decision.time);
        });
      }
    }
    const status = (event: PaGoogleEvent) => this.database.getPaCalendarTimeDecision(accountId, event)
      ?? (event.transparency === 'transparent' ? 'reminder' : decisions.get(`${event.calendarId}\0${event.id}`) ?? 'uncertain');
    const busy = overlaps.find((event) => status(event) === 'busy');
    if (busy) return { status: 'busy', event: busy };
    const uncertain = overlaps.find((event) => status(event) === 'uncertain');
    return uncertain ? { status: 'uncertain', event: uncertain } : { status: 'free' };
  }

  private validChat(accountId: string, chatId: string): boolean {
    return accountId === this.database.getSelectedAccountId() && this.database.getPrivateAccount(accountId) !== null
      && this.database.getPaChat(accountId, chatId) !== null;
  }

  list(accountId: string, chatId: string): AppResult<PaCalendarProposal[]> {
    if (!this.validChat(accountId, chatId)) return failed('Choose a Tendo AI chat for this Profile.');
    return { ok: true, data: this.database.listPaCalendarProposals(accountId, chatId) };
  }

  async propose(accountId: string, chatId: string, draft: PaCalendarDraftInput): Promise<AppResult<PaCalendarProposal | PaCalendarDraftQuestion>> {
    if (!this.validChat(accountId, chatId)) return failed('Choose a Tendo AI chat for this Profile.');
    if (!draft || !['create', 'move', 'delete'].includes(draft.kind) || typeof draft.calendarId !== 'string'
      || !this.calendar.canWrite(accountId, draft.calendarId)) return failed('Choose a selected Calendar you can edit.');
    if (draft.kind === 'delete') return this.proposeDeletion(accountId, chatId, draft);
    const start = Date.parse(draft.startsAt);
    const end = Date.parse(draft.endsAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < Date.now() + 60_000
      || end <= start || end - start > 8 * 3_600_000 || start > Date.now() + 90 * 86_400_000) {
      return failed('Choose a future time within 90 days, lasting no more than eight hours.');
    }
    let title = draft.title?.trim() ?? '';
    let previousStartsAt: string | null = null;
    let previousEndsAt: string | null = null;
    let expectedEtag: string | null = null;
    let eventId = randomBytes(16).toString('hex');
    if (draft.kind === 'create') {
      if (!title || title.length > 200) return failed('Enter a short Calendar event title.');
    } else {
      if (typeof draft.eventId !== 'string' || !draft.eventId) return failed('Choose an existing Calendar event.');
      eventId = draft.eventId;
      let current;
      try { current = await this.calendar.getLiveEvent(accountId, draft.calendarId, eventId); }
      catch { return { ok: false, code: 'CONNECTIVITY', message: 'Could not check the latest Calendar event. Try again.' }; }
      if (!current || !current.etag || current.recurringEventId || current.start?.date || current.end?.date
        || !current.start?.dateTime || !current.end?.dateTime) {
        return failed('This event cannot be moved. Choose a single timed event and refresh Calendar.');
      }
      title = (current.summary ?? 'Calendar event').slice(0, 200);
      previousStartsAt = current.start.dateTime;
      previousEndsAt = current.end.dateTime;
      expectedEtag = current.etag;
    }
    try {
      const overlap = await this.overlapStatus(accountId, chatId, draft.startsAt, draft.endsAt,
        draft.kind === 'move' ? { calendarId: draft.calendarId, eventId } : undefined);
      if (overlap.status === 'busy') return failed('That time now overlaps a selected Calendar commitment. Choose another time.');
      if (overlap.status === 'uncertain' && overlap.event) return { ok: true, data: {
        kind: 'time_clarification', event: { calendarId: overlap.event.calendarId, eventId: overlap.event.id,
          summary: overlap.event.summary, startsAt: overlap.event.startsAt, endsAt: overlap.event.endsAt }, draft,
      } };
    } catch {
      return { ok: false, code: 'CONNECTIVITY', message: 'Could not check your current Calendar for overlaps. Try again.' };
    }
    const now = new Date();
    const sourcePlanner = draft.kind === 'create' && draft.sourcePlannerItemId
      ? this.database.getPlannerItem(accountId, draft.sourcePlannerItemId) : null;
    const proposal: PaCalendarProposal = {
      id: randomUUID(), accountId, chatId, kind: draft.kind, calendarId: draft.calendarId, eventId,
      title, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
      previousStartsAt, previousEndsAt, expectedEtag,
      sourcePlannerItemId: sourcePlanner?.id ?? null,
      sourcePlannerUpdatedAt: sourcePlanner?.updatedAt ?? null,
      createdAt: now.toISOString(), expiresAt: new Date(now.valueOf() + 15 * 60_000).toISOString(),
      state: 'pending', appliedEventId: null,
    };
    this.database.savePaCalendarProposal(proposal);
    return { ok: true, data: proposal };
  }

  dismiss(accountId: string, proposalId: string): AppResult<PaCalendarProposal> {
    const proposal = this.database.getPaCalendarProposal(accountId, proposalId);
    if (!proposal || !this.validChat(accountId, proposal.chatId)) return failed('This Calendar proposal is unavailable.');
    if (proposal.state !== 'pending' || this.applying.has(proposalId) || proposal.deletion?.attemptedAt) {
      return failed('This proposal is finished or partly executed. Its completed deletion cannot be discarded.');
    }
    const dismissed = { ...proposal, state: 'dismissed' as const };
    this.database.savePaCalendarProposal(dismissed);
    return { ok: true, data: dismissed };
  }

  async apply(accountId: string, proposalId: string): Promise<AppResult<PaCalendarProposal>> {
    const proposal = this.database.getPaCalendarProposal(accountId, proposalId);
    if (!proposal || !this.validChat(accountId, proposal.chatId)) return failed('This Calendar proposal is unavailable.');
    if (proposal.state === 'applied') return { ok: true, data: proposal };
    if (proposal.state !== 'pending') return failed('This proposal is already finished.');
    if (proposal.kind === 'delete') return this.applyDeletion(accountId, proposal);
    const recordFailure = (result: AppResult<never>): AppResult<PaCalendarProposal> => {
      if (!result.ok) this.database.savePaCalendarProposal({ ...proposal, lastApplyError: result.message });
      return result;
    };
    if (Date.parse(proposal.expiresAt) <= Date.now()) return recordFailure(failed('This proposal expired. Review a new one before applying.'));
    if (this.applying.has(proposalId)) return failed('This Calendar change is already being applied.');
    if (!this.calendar.canWrite(accountId, proposal.calendarId) || !proposal.eventId) return recordFailure(failed('The selected Calendar is no longer writable.'));
    this.applying.add(proposalId);
    try {
      if (proposal.kind === 'create' && proposal.sourcePlannerItemId) {
        const item = this.database.getPlannerItem(accountId, proposal.sourcePlannerItemId);
        if (!item || ['submitted', 'graded'].includes(item.status) || item.updatedAt !== proposal.sourcePlannerUpdatedAt) {
          return recordFailure(failed('The Planner item changed. Review a new proposal.'));
        }
      }
      const overlap = await this.overlapStatus(accountId, proposal.chatId, proposal.startsAt, proposal.endsAt,
        { calendarId: proposal.calendarId, eventId: proposal.eventId });
      if (overlap.status !== 'free') return recordFailure(failed('Your Calendar changed or needs a time decision. Review a new proposal.'));
      const result = proposal.kind === 'create'
        ? await this.calendar.createEvent(accountId, proposal.calendarId, proposal.eventId, proposal.title, proposal.startsAt, proposal.endsAt)
        : await this.calendar.moveEvent(accountId, proposal.calendarId, proposal.eventId, proposal.expectedEtag ?? '', proposal.startsAt, proposal.endsAt);
      if (!result.ok) return recordFailure(result);
      const applied = { ...proposal, state: 'applied' as const, lastApplyError: null, appliedEventId: result.data.id };
      this.database.savePaCalendarProposal(applied);
      const refreshed = await this.calendar.refreshEvents(accountId);
      if (!refreshed.ok) this.onLocalDataChanged(accountId);
      return { ok: true, data: applied };
    } catch {
      return recordFailure({ ok: false, code: 'CONNECTIVITY', message: 'Could not confirm the latest Calendar state. Check Google Calendar before retrying.' });
    } finally {
      this.applying.delete(proposalId);
    }
  }

  private async proposeDeletion(accountId: string, chatId: string, draft: PaCalendarDraftInput): Promise<AppResult<PaCalendarProposal>> {
    if (!draft.eventId) return failed('Which Google Calendar event do you want to delete?');
    try {
      const selected = await this.calendar.getLiveEvent(accountId, draft.calendarId, draft.eventId);
      if (!selected || selected.status === 'cancelled') return failed('That event is already absent from Google Calendar. No deletion was prepared.');
      if (selected.id !== draft.eventId || !selected.etag) return failed('The exact Calendar event version could not be checked.');
      const recurring = Boolean(selected.recurringEventId || selected.recurrence?.length);
      const scope = draft.deleteScope ?? (recurring ? undefined : 'single');
      if (!scope || !['single', 'occurrence', 'following', 'series'].includes(scope)
        || recurring && scope === 'single') return failed(`"${selected.summary ?? 'This event'}" is recurring. Delete only this occurrence, this and following occurrences, or the entire series?`);
      if (!recurring && scope !== 'single') return failed('This is a single event, not a recurring series. Do you want to delete this event only?');
      if (['occurrence', 'following'].includes(scope) && !selected.recurringEventId) return failed('Which occurrence should be the deletion target or starting point?');
      const series = selected.recurringEventId
        ? await this.calendar.getLiveEvent(accountId, draft.calendarId, selected.recurringEventId) : selected;
      if (!series || !series.id || !series.etag || series.status === 'cancelled') return failed('The recurring series is no longer available.');
      const original = selected.originalStartTime?.dateTime ?? selected.originalStartTime?.date
        ?? selected.start?.dateTime ?? selected.start?.date;
      if (scope === 'following' && !selected.originalStartTime?.dateTime && !selected.originalStartTime?.date) {
        return failed('The selected occurrence’s original series position is missing. Refresh Google Calendar before choosing this-and-following deletion.');
      }
      const startsAt = selected.start?.dateTime ?? selected.start?.date;
      const endsAt = selected.end?.dateTime ?? selected.end?.date;
      if (!original || !startsAt || !endsAt) return failed('The event time and original occurrence boundary could not be checked.');
      const allDay = Boolean(selected.originalStartTime?.date ?? selected.start?.date);
      const at = (value: string) => Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
      if (!Number.isFinite(at(original)) || !allDay && !/(?:Z|[+-]\d{2}:\d{2})$/.test(original)) {
        return failed('The occurrence needs an unambiguous original start time with a time zone offset.');
      }
      const exceptions = ['following', 'series'].includes(scope) ? (await this.calendar.listSeriesExceptions(accountId, draft.calendarId, series))
        .filter((event) => {
          const boundary = event.originalStartTime?.dateTime ?? event.originalStartTime?.date;
          if (!boundary || !event.id || !event.etag || !Number.isFinite(at(boundary))) throw new Error('A moved occurrence could not be checked.');
          return scope === 'series' || at(boundary) >= at(original);
        }) : [];
      const relevant = [selected, series, ...exceptions];
      const guests = new Set(relevant.flatMap((event) => event.attendees ?? [])
        .filter((guest) => !guest.self && !guest.organizer).map((guest) => guest.email ?? 'Invited guest'));
      const hasGuests = guests.size > 0 || relevant.some((event) => event.attendeesOmitted);
      if (hasGuests && !draft.sendUpdates) return failed(`"${selected.summary ?? 'This event'}" has invited attendees. Should Google notify the guests about this deletion, or request no guest notifications?`);
      if (draft.sendUpdates && !['all', 'none'].includes(draft.sendUpdates)) return failed('Choose whether Google should notify guests.');
      const organizerIsSelf = series.organizer?.self !== false;
      if (relevant.some((event) => event.locked) || !organizerIsSelf && (scope === 'following' || draft.sendUpdates === 'all')) {
        return failed('You are not this meeting’s organizer. Tendo cannot change its repeat rule or send cancellation notices for the organizer. You can remove your own event copy without guest notifications.');
      }
      const target = scope === 'series' || scope === 'following' ? series : selected;
      const first = series.start?.dateTime ?? series.start?.date;
      if (scope === 'following' && (!first || !Number.isFinite(at(first)) || at(original) < at(first))) {
        return failed('The original recurrence boundary could not be verified against the series start.');
      }
      const afterRecurrence = scope === 'following' && first && at(original) > at(first)
        ? truncateCalendarRecurrence(series.recurrence ?? [], original, allDay) : null;
      const now = new Date();
      const proposal: PaCalendarProposal = { id: randomUUID(), accountId, chatId, kind: 'delete',
        calendarId: draft.calendarId, eventId: selected.id, title: (selected.summary ?? 'Calendar event').slice(0, 200),
        startsAt, endsAt, previousStartsAt: startsAt, previousEndsAt: endsAt,
        expectedEtag: target.etag!, sourcePlannerItemId: null, sourcePlannerUpdatedAt: null,
        createdAt: now.toISOString(), expiresAt: new Date(now.valueOf() + 15 * 60_000).toISOString(),
        state: 'pending', appliedEventId: null, deletion: {
          scope, targetId: target.id!, selectedEtag: selected.etag, originalStartsAt: original,
          calendarName: this.database.listPaGoogleCalendars(accountId).find((calendar) => calendar.id === draft.calendarId)?.name ?? draft.calendarId,
          sendUpdates: draft.sendUpdates ?? 'none', guestCount: guests.size || (hasGuests ? 1 : 0), organizerIsSelf,
          ...(recurring ? { seriesId: series.id, seriesEtag: series.etag,
            inspectedExceptions: exceptions.map((event) => ({ id: event.id!, etag: event.etag! })) } : {}),
          beforeRecurrence: series.recurrence ?? [], afterRecurrence,
          exceptions: (scope === 'following' ? exceptions : []).map((event) => ({ id: event.id!, etag: event.etag!, title: event.summary ?? 'Moved occurrence',
            originalStartsAt: event.originalStartTime!.dateTime ?? event.originalStartTime!.date!, applied: false })),
        } };
      if (!this.validChat(accountId, chatId) || !this.calendar.canWrite(accountId, draft.calendarId)) return failed('The selected Profile or Calendar changed. Ask again.');
      this.database.savePaCalendarProposal(proposal);
      return { ok: true, data: proposal };
    } catch (error) {
      return { ok: false, code: 'CONNECTIVITY', message: error instanceof Error
        ? `Could not safely prepare the deletion: ${error.message}` : 'Could not inspect the exact deletion scope.' };
    }
  }

  private async applyDeletion(accountId: string, initial: PaCalendarProposal): Promise<AppResult<PaCalendarProposal>> {
    if (!initial.deletion || !initial.eventId || !initial.expectedEtag) return failed('This deletion preview is incomplete.');
    if (this.applying.has(initial.id)) return failed('This deletion is already running.');
    let proposal = structuredClone(initial);
    const save = () => this.database.savePaCalendarProposal(proposal);
    const fail = (message: string, code: 'VALIDATION' | 'CONNECTIVITY' = 'VALIDATION'): AppResult<never> => {
      proposal.lastApplyError = message; save(); return { ok: false, code, message };
    };
    if (!initial.deletion.attemptedAt && Date.parse(initial.expiresAt) <= Date.now()) return fail('This deletion review expired. Prepare a fresh review.');
    if (!this.calendar.canWrite(accountId, initial.calendarId)) return fail('The selected Calendar is no longer writable.');
    this.applying.add(initial.id);
    try {
      const deletion = proposal.deletion!;
      const live = await this.calendar.getLiveEvent(accountId, proposal.calendarId, deletion.targetId);
      const absent = !live || live.status === 'cancelled';
      const desired = deletion.afterRecurrence && live
        && JSON.stringify(live.recurrence ?? []) === JSON.stringify(deletion.afterRecurrence);
      if (!deletion.parentApplied && (absent || desired && deletion.attemptedAt)) {
        deletion.parentApplied = true;
        deletion.outcome = deletion.attemptedAt ? 'verified_after_attempt' : 'already_absent'; save();
      }
      if (!deletion.parentApplied) {
        if (!live || live.etag !== proposal.expectedEtag) return fail('The Calendar target changed. Review a fresh deletion proposal.');
        if (deletion.seriesId && deletion.seriesId !== deletion.targetId) {
          const series = await this.calendar.getLiveEvent(accountId, proposal.calendarId, deletion.seriesId);
          if (!series || series.etag !== deletion.seriesEtag || series.status === 'cancelled') {
            return fail('The recurring series or its attendees changed. Review a fresh deletion proposal.');
          }
        }
        if (deletion.targetId !== proposal.eventId) {
          const selected = await this.calendar.getLiveEvent(accountId, proposal.calendarId, proposal.eventId!);
          if (!selected || selected.etag !== deletion.selectedEtag) return fail('The selected occurrence changed. Review a fresh deletion proposal.');
        }
        if (deletion.scope === 'following' || deletion.scope === 'series') {
          const currentExceptions = await this.calendar.listSeriesExceptions(accountId, proposal.calendarId, live);
          const cutoff = Date.parse(deletion.originalStartsAt.includes('T') ? deletion.originalStartsAt : `${deletion.originalStartsAt}T00:00:00Z`);
          const future = currentExceptions.filter((event) => {
            const original = event.originalStartTime?.dateTime ?? event.originalStartTime?.date;
            if (!original) throw new Error('A recurring exception has no original boundary.');
            const at = Date.parse(original.includes('T') ? original : `${original}T00:00:00Z`);
            if (!Number.isFinite(at)) throw new Error('An occurrence boundary could not be checked.');
            return deletion.scope === 'series' || at >= cutoff;
          });
          const inspected = deletion.inspectedExceptions ?? deletion.exceptions;
          if (future.length !== inspected.length || future.some((event) =>
            !inspected.some((checked) => checked.id === event.id && checked.etag === event.etag))) {
            return fail('Recurring exceptions changed after review. Prepare a fresh deletion preview.');
          }
        }
        deletion.attemptedAt = new Date().toISOString(); save();
        const operation = deletion.afterRecurrence ? 'truncate' : deletion.scope === 'occurrence' ? 'cancel' : 'delete';
        const written = await this.calendar.writeDeletion(accountId, proposal.calendarId, deletion.targetId,
          proposal.expectedEtag!, operation, deletion.sendUpdates, deletion.afterRecurrence ?? undefined);
        if (!written.ok) {
          if (written.code === 'VALIDATION') { delete deletion.attemptedAt; save(); }
          return fail(written.message, written.code === 'VALIDATION' ? 'VALIDATION' : 'CONNECTIVITY');
        }
        deletion.parentApplied = true; deletion.outcome = 'deleted'; save();
      } else if (!absent && deletion.afterRecurrence && !desired) {
        return fail('The series changed after a partial deletion. Review its current state before retrying.');
      }
      for (const exception of deletion.exceptions) {
        if (exception.applied) continue;
        const current = await this.calendar.getLiveEvent(accountId, proposal.calendarId, exception.id);
        if (current && current.status !== 'cancelled') {
          if (current.etag !== exception.etag) return fail('A moved future occurrence changed. The series was shortened, but this occurrence needs a fresh review.');
          const written = await this.calendar.writeDeletion(accountId, proposal.calendarId, exception.id,
            exception.etag, 'cancel', deletion.sendUpdates);
          if (!written.ok) return fail(`The series was shortened, but a moved occurrence was not confirmed: ${written.message}`, 'CONNECTIVITY');
        }
        exception.applied = true; save();
      }
      if (deletion.afterRecurrence) {
        const currentSeries = await this.calendar.getLiveEvent(accountId, proposal.calendarId, deletion.targetId);
        if (currentSeries && currentSeries.status !== 'cancelled') {
          if (JSON.stringify(currentSeries.recurrence ?? []) !== JSON.stringify(deletion.afterRecurrence)) {
            return fail('The recurrence changed during deletion. Its final scope is not confirmed.');
          }
          const originalAt = (value: string) => Date.parse(value.includes('T') ? value : `${value}T00:00:00Z`);
          const remaining = await this.calendar.listSeriesExceptions(accountId, proposal.calendarId, currentSeries);
          if (remaining.some((event) => {
            const original = event.originalStartTime?.dateTime ?? event.originalStartTime?.date;
            if (!original || !Number.isFinite(originalAt(original))) throw new Error('An exception could not be verified.');
            return originalAt(original) >= originalAt(deletion.originalStartsAt);
          })) return fail('A future exception remains or was added during deletion. Review the remaining occurrence before continuing.');
        }
      }
      proposal = { ...proposal, state: 'applied', lastApplyError: null, appliedEventId: deletion.targetId }; save();
      await this.calendar.refreshEvents(accountId).catch(() => undefined);
      this.onLocalDataChanged(accountId);
      return { ok: true, data: proposal };
    } catch {
      return fail('Could not confirm the deletion state. Google will be checked before retrying; Planner remains unchanged.', 'CONNECTIVITY');
    } finally { this.applying.delete(initial.id); }
  }
}
