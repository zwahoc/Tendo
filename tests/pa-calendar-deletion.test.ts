// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { PaCalendarActions } from '../src/main/services/pa-calendar-actions';
import { truncateCalendarRecurrence } from '../src/main/services/pa-calendar-deletion';
import type { GoogleEvent, PaGoogleCalendarService } from '../src/main/services/pa-google-calendar';
import type { PaCalendarDeleteScope } from '../src/shared/pa';

describe('reviewed Google Calendar deletion', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); });
  function setup(guests = false) {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-01T00:00:00Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['primary']);
    const chatId = database.createPaChat(accountId).id;
    const series: GoogleEvent = { id: 'series', iCalUID: 'series@test', summary: 'Study', etag: 'series-v1',
      start: { dateTime: '2026-10-01T09:00:00+08:00' }, end: { dateTime: '2026-10-01T10:00:00+08:00' },
      recurrence: ['RRULE:FREQ=DAILY;COUNT=10'], organizer: { self: true },
      attendees: guests ? [{ email: 'guest@example.test' }] : [] };
    const selected: GoogleEvent = { id: 'selected', recurringEventId: 'series', summary: 'Study', etag: 'selected-v1',
      start: { dateTime: '2026-10-03T09:00:00+08:00' }, end: { dateTime: '2026-10-03T10:00:00+08:00' },
      originalStartTime: { dateTime: '2026-10-03T09:00:00+08:00' } };
    const future: GoogleEvent = { ...selected, id: 'moved-future', etag: 'future-v1',
      start: { dateTime: '2026-09-30T09:00:00+08:00' },
      originalStartTime: { dateTime: '2026-10-04T09:00:00+08:00' } };
    const past: GoogleEvent = { ...selected, id: 'moved-past', etag: 'past-v1',
      start: { dateTime: '2026-10-08T09:00:00+08:00' },
      originalStartTime: { dateTime: '2026-10-02T09:00:00+08:00' } };
    const single: GoogleEvent = { id: 'single', summary: 'Personal appointment', etag: 'single-v1',
      start: { date: '2026-10-03' }, end: { date: '2026-10-04' }, organizer: { self: true } };
    const events = new Map([series, selected, future, past, single].map((event) => [event.id!, structuredClone(event)]));
    const writeDeletion = vi.fn().mockImplementation(async (_account, _calendar, id, _etag, operation, _updates, recurrence) => {
      if (operation === 'delete') events.delete(id);
      else if (operation === 'cancel') events.set(id, { ...events.get(id), id, status: 'cancelled', etag: 'cancelled' });
      else events.set(id, { ...events.get(id), id, recurrence, etag: 'series-v2' });
      return { ok: true, data: null };
    });
    const calendar = { canWrite: vi.fn().mockReturnValue(true),
      getLiveEvent: vi.fn().mockImplementation(async (_account, _calendar, id) => structuredClone(events.get(id) ?? null)),
      listSeriesExceptions: vi.fn().mockImplementation(async () => ['moved-future', 'moved-past']
        .map((id) => events.get(id)!).filter((event) => event && event.status !== 'cancelled')),
      writeDeletion, refreshEvents: vi.fn().mockResolvedValue({ ok: true, data: [] }) };
    const service = new PaCalendarActions(database, calendar as unknown as PaGoogleCalendarService);
    const propose = async (scope: PaCalendarDeleteScope, sendUpdates?: 'all' | 'none') => {
      const result = await service.propose(accountId, chatId, { kind: 'delete', calendarId: 'primary',
        eventId: scope === 'single' ? 'single' : 'selected', startsAt: '', endsAt: '', deleteScope: scope, sendUpdates });
      if (!result.ok || result.data.kind === 'time_clarification') throw new Error(result.ok ? 'Unexpected time question' : result.message);
      return result.data;
    };
    return { accountId, chatId, events, calendar, service, propose };
  }

  it('asks for recurring scope and attendee choice before leaving an Apply proposal', async () => {
    const { accountId, chatId, service, calendar } = setup(true);
    const draft = { kind: 'delete' as const, calendarId: 'primary', eventId: 'selected', startsAt: '', endsAt: '' };
    expect(await service.propose(accountId, chatId, draft)).toMatchObject({ ok: false,
      message: expect.stringContaining('only this occurrence') });
    expect(await service.propose(accountId, chatId, { ...draft, deleteScope: 'series' })).toMatchObject({ ok: false,
      message: expect.stringContaining('notify the guests') });
    expect(database!.listPaCalendarProposals(accountId, chatId)).toHaveLength(0);
    expect(calendar.writeDeletion).not.toHaveBeenCalled();
  });

  it.each(['single', 'occurrence', 'series'] as const)('prepares %s without writing and executes only the approved target once', async (scope) => {
    const { accountId, service, calendar, propose } = setup();
    const proposal = await propose(scope);
    expect(calendar.writeDeletion).not.toHaveBeenCalled();
    expect(proposal.deletion?.scope).toBe(scope);
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(calendar.writeDeletion).toHaveBeenCalledWith(accountId, 'primary', scope === 'series' ? 'series' : scope === 'single' ? 'single' : 'selected',
      scope === 'series' ? 'series-v1' : scope === 'single' ? 'single-v1' : 'selected-v1', scope === 'occurrence' ? 'cancel' : 'delete', 'none', undefined);
    await service.apply(accountId, proposal.id);
    expect(calendar.writeDeletion).toHaveBeenCalledOnce();
  });

  it('shortens a series and removes future moved exceptions using original order, preserving past exceptions', async () => {
    const { accountId, service, calendar, events, propose } = setup();
    const proposal = await propose('following');
    expect(proposal.deletion?.afterRecurrence).toEqual(['RRULE:FREQ=DAILY;UNTIL=20261003T005959Z']);
    expect(proposal.deletion?.exceptions.map((event) => event.id)).toEqual(['moved-future']);
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(calendar.writeDeletion.mock.calls.map((call) => [call[2], call[4]])).toEqual([
      ['series', 'truncate'], ['moved-future', 'cancel'],
    ]);
    expect(events.get('moved-past')?.status).not.toBe('cancelled');
  });

  it('persists partial cleanup and retries without repeating the parent write', async () => {
    const { accountId, service, calendar, propose } = setup();
    const proposal = await propose('following');
    const write = calendar.writeDeletion.getMockImplementation()!;
    let failOnce = true;
    calendar.writeDeletion.mockImplementation(async (...args) => {
      if (args[2] === 'moved-future' && failOnce) { failOnce = false; return { ok: false, code: 'CONNECTIVITY', message: 'Offline' }; }
      return write(...args);
    });
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: false });
    expect(database!.getPaCalendarProposal(accountId, proposal.id)?.deletion).toMatchObject({ parentApplied: true });
    expect(await service.dismiss(accountId, proposal.id)).toMatchObject({ ok: false });
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(calendar.writeDeletion.mock.calls.filter((call) => call[2] === 'series')).toHaveLength(1);
  });

  it('reconciles an unknown result through a fresh GET without repeating the deletion', async () => {
    const { accountId, service, calendar, events, propose } = setup();
    const proposal = await propose('single');
    calendar.writeDeletion.mockImplementationOnce(async () => {
      events.delete('single'); return { ok: false, code: 'CONNECTIVITY', message: 'Response lost' };
    });
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: false });
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: true,
      data: { deletion: { outcome: 'verified_after_attempt' } } });
    expect(calendar.writeDeletion).toHaveBeenCalledOnce();
  });

  it('distinguishes already absent from deletion performed by Tendo', async () => {
    const { accountId, service, calendar, events, propose } = setup();
    const proposal = await propose('single'); events.delete('single');
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: true,
      data: { deletion: { outcome: 'already_absent' } } });
    expect(calendar.writeDeletion).not.toHaveBeenCalled();
  });

  it('rejects changed targets and new exceptions before writing', async () => {
    const { accountId, service, calendar, events, propose } = setup();
    const proposal = await propose('following');
    events.get('moved-future')!.etag = 'changed';
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: false, message: expect.stringContaining('exceptions changed') });
    expect(calendar.writeDeletion).not.toHaveBeenCalled();
    const single = await propose('single'); events.get('single')!.etag = 'changed';
    expect(await service.apply(accountId, single.id)).toMatchObject({ ok: false, message: expect.stringContaining('target changed') });
    expect(calendar.writeDeletion).not.toHaveBeenCalled();
  });

  it('honors explicit notification choice and guards deselection and the selected Profile', async () => {
    const { accountId, service, calendar, propose } = setup(true);
    const proposal = await propose('series', 'all');
    calendar.canWrite.mockReturnValueOnce(false);
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: false });
    expect(calendar.writeDeletion).not.toHaveBeenCalled();
    expect(await service.apply(accountId, proposal.id)).toMatchObject({ ok: true });
    expect(calendar.writeDeletion.mock.calls[0][5]).toBe('all');
    expect(await service.propose('other-profile', proposal.chatId, { kind: 'delete', calendarId: 'primary',
      eventId: 'single', startsAt: '', endsAt: '' })).toMatchObject({ ok: false });
  });

  it('refuses future-only deletion when the selected occurrence has no original position', async () => {
    const { accountId, chatId, service, events, calendar } = setup();
    delete events.get('selected')!.originalStartTime;
    expect(await service.propose(accountId, chatId, { kind: 'delete', calendarId: 'primary', eventId: 'selected',
      startsAt: '', endsAt: '', deleteScope: 'following' })).toMatchObject({ ok: false,
      message: expect.stringContaining('original series position is missing') });
    expect(calendar.writeDeletion).not.toHaveBeenCalled();
    expect(database!.listPaCalendarProposals(accountId, chatId)).toHaveLength(0);
  });
});

describe('recurrence cutoffs', () => {
  it('handles date-only UNTIL and RDATE without extending prior rules', () => {
    expect(truncateCalendarRecurrence(['RRULE:FREQ=DAILY;COUNT=20', 'RDATE;VALUE=DATE:20261001,20261005',
      'EXDATE;VALUE=DATE:20261002'], '2026-10-03', true)).toEqual([
      'RRULE:FREQ=DAILY;UNTIL=20261002', 'RDATE;VALUE=DATE:20261001', 'EXDATE;VALUE=DATE:20261002',
    ]);
    expect(truncateCalendarRecurrence(['RRULE:FREQ=DAILY;UNTIL=20261001T000000Z'], '2026-10-03T01:00:00Z', false))
      .toEqual(['RRULE:FREQ=DAILY;UNTIL=20261001T000000Z']);
  });
  it('handles explicit RDATE zones and refuses ambiguous or unsupported formats', () => {
    expect(truncateCalendarRecurrence(['RRULE:FREQ=DAILY', 'RDATE;TZID=Asia/Kuala_Lumpur:20261002T090000,20261004T090000'],
      '2026-10-03T09:00:00+08:00', false)[1]).toBe('RDATE;TZID=Asia/Kuala_Lumpur:20261002T090000');
    expect(() => truncateCalendarRecurrence(['RDATE;VALUE=PERIOD:20261001T090000Z/PT1H'], '2026-10-03T01:00:00Z', false)).toThrow();
    expect(() => truncateCalendarRecurrence(['RDATE;TZID=America/New_York:20261101T013000'], '2026-11-02T01:00:00Z', false)).toThrow('ambiguous');
  });
});
