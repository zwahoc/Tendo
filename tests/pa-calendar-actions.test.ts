// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { PaCalendarActions } from '../src/main/services/pa-calendar-actions';
import type { PaGoogleCalendarService } from '../src/main/services/pa-google-calendar';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import type { judgePaCalendarContext } from '../src/main/services/pa-calendar-judgment';

describe('reviewed Calendar actions', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  function setup() {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const chatId = database.createPaChat(accountId).id;
    const calendar = {
      canWrite: vi.fn().mockReturnValue(true),
      hasLiveConflict: vi.fn().mockResolvedValue(false),
      getLiveEvent: vi.fn(),
      createEvent: vi.fn().mockResolvedValue({ ok: true, data: { id: 'created', etag: 'new', startsAt: '', endsAt: '' } }),
      moveEvent: vi.fn().mockResolvedValue({ ok: true, data: { id: 'moved', etag: 'new', startsAt: '', endsAt: '' } }),
      refreshEvents: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    };
    const service = new PaCalendarActions(database, calendar as unknown as PaGoogleCalendarService);
    const startsAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const endsAt = new Date(Date.now() + 2 * 86_400_000 + 3_600_000).toISOString();
    return { accountId, chatId, calendar, service, startsAt, endsAt };
  }

  it('does not write until Apply and applies a create only once', async () => {
    const { accountId, chatId, calendar, service, startsAt, endsAt } = setup();
    const proposed = await service.propose(accountId, chatId, { kind: 'create', calendarId: 'primary', title: 'Study', startsAt, endsAt });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok || proposed.data.kind === 'time_clarification') return;
    expect(calendar.createEvent).not.toHaveBeenCalled();
    expect(proposed.data.eventId).toMatch(/^[a-f0-9]{32}$/);
    const applied = await service.apply(accountId, proposed.data.id);
    expect(applied).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(calendar.createEvent).toHaveBeenCalledTimes(1);
    expect(await service.apply(accountId, proposed.data.id)).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(calendar.createEvent).toHaveBeenCalledTimes(1);
  });

  it('rejects an overlapping time at Apply without a write', async () => {
    const { accountId, chatId, calendar, service, startsAt, endsAt } = setup();
    const proposed = await service.propose(accountId, chatId, { kind: 'create', calendarId: 'primary', title: 'Study', startsAt, endsAt });
    if (!proposed.ok || proposed.data.kind === 'time_clarification') throw new Error('Expected proposal');
    calendar.hasLiveConflict.mockResolvedValueOnce(true);
    expect(await service.apply(accountId, proposed.data.id)).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(calendar.createEvent).not.toHaveBeenCalled();
    expect(database!.getPaCalendarProposal(accountId, proposed.data.id)?.lastApplyError)
      .toContain('Calendar changed');
  });

  it('records an unconfirmed Calendar attempt and clears it after a successful retry', async () => {
    const { accountId, chatId, calendar, service, startsAt, endsAt } = setup();
    const proposed = await service.propose(accountId, chatId, { kind: 'create', calendarId: 'primary',
      title: 'Study', startsAt, endsAt });
    if (!proposed.ok || proposed.data.kind === 'time_clarification') throw new Error('Expected proposal');
    calendar.createEvent.mockResolvedValueOnce({ ok: false, code: 'CONNECTIVITY',
      message: 'Could not confirm the Calendar event. Check Google Calendar.' });
    expect(await service.apply(accountId, proposed.data.id)).toMatchObject({ ok: false });
    expect(database!.getPaCalendarProposal(accountId, proposed.data.id)).toMatchObject({
      state: 'pending', lastApplyError: expect.stringContaining('Could not confirm'),
    });
    expect(await service.apply(accountId, proposed.data.id)).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.getPaCalendarProposal(accountId, proposed.data.id)?.lastApplyError).toBeNull();
  });

  it('keeps a move tied to the original ETag and rejects recurring events', async () => {
    const { accountId, chatId, calendar, service, startsAt, endsAt } = setup();
    calendar.getLiveEvent.mockResolvedValueOnce({ id: 'event', etag: 'old-etag', summary: 'Meeting',
      start: { dateTime: startsAt }, end: { dateTime: endsAt } });
    const proposed = await service.propose(accountId, chatId, { kind: 'move', calendarId: 'primary', eventId: 'event', startsAt, endsAt });
    if (!proposed.ok || proposed.data.kind === 'time_clarification') throw new Error('Expected proposal');
    expect(proposed.data.expectedEtag).toBe('old-etag');
    await service.apply(accountId, proposed.data.id);
    expect(calendar.moveEvent).toHaveBeenCalledWith(accountId, 'primary', 'event', 'old-etag', startsAt, endsAt);
    calendar.getLiveEvent.mockResolvedValueOnce({ id: 'series', etag: 'etag', recurringEventId: 'parent',
      start: { dateTime: startsAt }, end: { dateTime: endsAt } });
    expect(await service.propose(accountId, chatId, { kind: 'move', calendarId: 'primary', eventId: 'series', startsAt, endsAt }))
      .toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('rejects a dismissed proposal', async () => {
    const { accountId, chatId, calendar, service, startsAt, endsAt } = setup();
    const proposed = await service.propose(accountId, chatId, { kind: 'create', calendarId: 'primary', title: 'Study', startsAt, endsAt });
    if (!proposed.ok || proposed.data.kind === 'time_clarification') throw new Error('Expected proposal');
    expect(service.dismiss(accountId, proposed.data.id)).toMatchObject({ ok: true, data: { state: 'dismissed' } });
    expect(await service.apply(accountId, proposed.data.id)).toMatchObject({ ok: false });
    expect(calendar.createEvent).not.toHaveBeenCalled();
  });

  it('does not apply a study event after its Planner item changes', async () => {
    const { accountId, chatId, calendar, service, startsAt, endsAt } = setup();
    const item = { id: 'task-1', accountId, type: 'assignment' as const, title: 'Report', courseCode: null,
      dueDate: '2099-09-30', dueTime: '17:00', priority: 'medium' as const, status: 'planned' as const,
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z' };
    database!.savePlannerItem(item);
    const proposed = await service.propose(accountId, chatId, { kind: 'create', calendarId: 'primary', title: 'Study',
      startsAt, endsAt, sourcePlannerItemId: item.id });
    if (!proposed.ok || proposed.data.kind === 'time_clarification') throw new Error('Expected proposal');
    database!.savePlannerItem({ ...item, updatedAt: '2026-09-24T01:00:00.000Z' });
    expect(await service.apply(accountId, proposed.data.id)).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(calendar.createEvent).not.toHaveBeenCalled();
  });

  it('lets a reviewed event overlap a Gemini-classified reminder', async () => {
    const { accountId, chatId, calendar, startsAt, endsAt } = setup();
    const credentials = new PaCredentials(database!, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const reminder = { id: 'reminder', calendarId: 'primary', summary: 'Cancel grab unlimited',
      description: null, location: null, startsAt, endsAt, etag: 'etag', status: 'confirmed',
      recurringEventId: null, updatedAt: new Date().toISOString(), transparency: 'opaque' as const };
    const live = { ...calendar, listLiveOverlaps: vi.fn().mockResolvedValue([reminder]) };
    const judge = vi.fn().mockResolvedValue({ kind: 'planning', scope: 'academic', clarification: '',
      events: [{ ref: 'e0', academic: 'unrelated', time: 'reminder' }], changes: [] }) as typeof judgePaCalendarContext;
    const service = new PaCalendarActions(database!, live as unknown as PaGoogleCalendarService, undefined, credentials, judge);
    const proposed = await service.propose(accountId, chatId, { kind: 'create', calendarId: 'primary',
      title: 'Study', startsAt, endsAt });
    expect(proposed).toMatchObject({ ok: true, data: { kind: 'create' } });
    if (!proposed.ok || proposed.data.kind === 'time_clarification') return;
    expect(await service.apply(accountId, proposed.data.id)).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(live.createEvent).toHaveBeenCalledTimes(1);
  });

  it('asks before proposing an exact time when Gemini is genuinely uncertain', async () => {
    const { accountId, chatId, calendar, startsAt, endsAt } = setup();
    const credentials = new PaCredentials(database!, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const live = { ...calendar, listLiveOverlaps: vi.fn().mockResolvedValue([{ id: 'ambiguous',
      calendarId: 'primary', summary: 'Project catch-up', description: null, location: null,
      startsAt, endsAt, etag: 'etag', status: 'confirmed', recurringEventId: null,
      updatedAt: new Date().toISOString(), transparency: 'opaque' }]) };
    const judge = vi.fn().mockResolvedValue({ kind: 'planning', scope: 'academic', clarification: '',
      events: [{ ref: 'e0', academic: 'unrelated', time: 'uncertain' }], changes: [] }) as typeof judgePaCalendarContext;
    const service = new PaCalendarActions(database!, live as unknown as PaGoogleCalendarService, undefined, credentials, judge);
    expect(await service.propose(accountId, chatId, { kind: 'create', calendarId: 'primary',
      title: 'Study', startsAt, endsAt })).toMatchObject({ ok: true, data: { kind: 'time_clarification',
        event: { summary: 'Project catch-up' } } });
    expect(live.createEvent).not.toHaveBeenCalled();
  });
});
