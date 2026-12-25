// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaGoogleCalendarService, normalizePaGoogleEvent } from '../src/main/services/pa-google-calendar';
import type { receivePaGoogleAuthorizationCode } from '../src/main/services/pa-google-oauth';

describe('Profile-owned Google Calendar connection', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  it('uses conditional writes and explicit guest updates for every deletion operation', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const cipher = new TestCredentialCipher();
    database.savePaGoogleConnection(accountId, 'client', cipher.encrypt('secret'), cipher.encrypt('refresh'));
    database.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['primary']);
    const fetcher = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url).includes('/token')) return new Response(JSON.stringify({ access_token: 'access', expires_in: 3600 }));
      if (options?.method === 'DELETE') return new Response(null, { status: 204 });
      if (options?.method === 'PATCH') return new Response(JSON.stringify({ id: 'target', ...JSON.parse(String(options.body)) }));
      throw new Error('Unexpected test request');
    }) as unknown as typeof fetch;
    const service = new PaGoogleCalendarService(database, cipher, vi.fn(), fetcher);
    expect(await service.writeDeletion(accountId, 'primary', 'target', 'etag-1', 'delete', 'none')).toEqual({ ok: true, data: null });
    expect(await service.writeDeletion(accountId, 'primary', 'target', 'etag-1', 'cancel', 'all')).toEqual({ ok: true, data: null });
    expect(await service.writeDeletion(accountId, 'primary', 'target', 'etag-1', 'truncate', 'all', ['RRULE:FREQ=DAILY;UNTIL=20261003T005959Z']))
      .toEqual({ ok: true, data: null });
    const writes = vi.mocked(fetcher).mock.calls.filter(([, init]) => ['DELETE', 'PATCH'].includes(init?.method ?? ''));
    expect(writes).toHaveLength(3);
    expect(writes[0][1]?.body).toBeUndefined();
    expect(writes[0][0]).toContain('sendUpdates=none');
    expect(writes[1][0]).toContain('sendUpdates=all');
    for (const [, init] of writes) expect(init?.headers).toMatchObject({ 'If-Match': 'etag-1' });
    expect(JSON.parse(String(writes[1][1]?.body))).toEqual({ status: 'cancelled' });
    expect(await service.writeDeletion(accountId, 'unselected', 'target', 'etag-1', 'delete', 'none')).toMatchObject({ ok: false });
    vi.mocked(fetcher).mockResolvedValueOnce(new Response(null, { status: 412 }));
    expect(await service.writeDeletion(accountId, 'primary', 'target', 'etag-1', 'delete', 'none'))
      .toMatchObject({ ok: false, code: 'VALIDATION', message: expect.stringContaining('changed') });
  });

  it('creates a recurring parent with Malaysia expansion and reconciles a duplicate only when the recurrence matches', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const cipher = new TestCredentialCipher();
    database.savePaGoogleConnection(accountId, 'client', cipher.encrypt('secret'), cipher.encrypt('refresh'));
    database.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['primary']);
    const recurrence = ['RRULE:FREQ=DAILY;UNTIL=20261101T155959Z'];
    let existing: object | null = null;
    const request = vi.fn(async (url, init) => {
      if (String(url).includes('/token')) return new Response(JSON.stringify({ access_token: 'access', expires_in: 3600 }));
      if (init?.method === 'POST') {
        if (existing) return new Response(null, { status: 409 });
        existing = { ...JSON.parse(String(init.body)), etag: 'created' }; return new Response(JSON.stringify(existing));
      }
      return new Response(JSON.stringify(existing));
    }) as unknown as typeof fetch;
    const calendar = new PaGoogleCalendarService(database, cipher, vi.fn(), request);
    const from = '2026-10-03T14:00:00+08:00', to = '2026-10-03T15:00:00+08:00';
    expect(await calendar.createEvent(accountId, 'primary', 'stableid', 'LeetCode', from, to, recurrence)).toMatchObject({ ok: true });
    expect(await calendar.createEvent(accountId, 'primary', 'stableid', 'LeetCode', from, to, recurrence)).toMatchObject({ ok: true });
    const post = vi.mocked(request).mock.calls.find(([, init]) => init?.method === 'POST' && String(init.body).includes('LeetCode'));
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ recurrence, start: { timeZone: 'Asia/Kuala_Lumpur' }, end: { timeZone: 'Asia/Kuala_Lumpur' } });
    expect(await calendar.createEvent(accountId, 'primary', 'stableid', 'LeetCode', from, to, ['RRULE:FREQ=WEEKLY']))
      .toMatchObject({ ok: false });
  });

  it('preserves Google available/busy metadata for planning', () => {
    expect(normalizePaGoogleEvent('personal', { id: 'reminder', summary: 'Pay bill', transparency: 'transparent',
      start: { dateTime: '2026-09-25T09:00:00+08:00' }, end: { dateTime: '2026-09-25T10:00:00+08:00' } }))
      .toMatchObject({ transparency: 'transparent' });
  });

  it('stores tokens encrypted, fetches only selected calendars, and disconnects locally', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const tomorrowStart = new Date(Date.now() + 86_400_000).toISOString();
    const tomorrowEnd = new Date(Date.now() + 90_000_000).toISOString();
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const value = String(url);
      if (value.includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'access-secret', refresh_token: 'refresh-secret', expires_in: 3600 }), { status: 200 });
      if (value.includes('/calendarList')) return new Response(JSON.stringify({ items: [
        { id: 'personal@example.test', summary: 'Personal', accessRole: 'owner' },
        { id: 'other@example.test', summary: 'Other', accessRole: 'reader' },
      ] }), { status: 200 });
      if (value.includes('/calendars/personal%40example.test/events')) return new Response(JSON.stringify({ items: [
        { id: 'event-1', summary: 'Study', start: { dateTime: tomorrowStart },
          end: { dateTime: tomorrowEnd }, status: 'confirmed', etag: 'etag-1' },
      ] }), { status: 200 });
      throw new Error(`Unexpected URL ${value}`);
    }) as unknown as typeof fetch;
    const receiveCode = vi.fn().mockResolvedValue({ code: 'oauth-code', verifier: 'verifier', redirectUri: 'http://127.0.0.1:1234/callback' }) as typeof receivePaGoogleAuthorizationCode;
    const onLocalDataChanged = vi.fn();
    const calendar = new PaGoogleCalendarService(database, new TestCredentialCipher(), vi.fn().mockResolvedValue(undefined), fetcher, receiveCode, onLocalDataChanged);
    const client = JSON.stringify({ installed: { client_id: 'test.apps.googleusercontent.com', client_secret: 'client-secret' } });

    expect(await calendar.connect(accountId, client)).toMatchObject({ ok: true, data: { connected: true, calendars: [
      { id: 'other@example.test', selected: false }, { id: 'personal@example.test', selected: false },
    ] } });
    expect(database.getPaGoogleConnection(accountId)?.encryptedRefreshToken).not.toContain('refresh-secret');
    expect(calendar.selectCalendars(accountId, ['personal@example.test'])).toMatchObject({ ok: true });
    expect(await calendar.refreshEvents(accountId)).toMatchObject({ ok: true, data: [{ id: 'event-1' }] });
    expect(onLocalDataChanged).toHaveBeenCalledWith(accountId);
    expect(vi.mocked(fetcher).mock.calls.some(([url]) => String(url).includes('/calendars/other%40example.test/events'))).toBe(false);
    expect((await calendar.disconnect(accountId))).toMatchObject({ ok: true, data: { connected: false } });
    expect(database.listPaGoogleCalendars(accountId)).toHaveLength(2);
    expect(database.listPaGoogleEvents(accountId, '2000', '2100')).toEqual([]);
  });

  it('uses a stable create ID and an ETag guard for a single-event move', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const cipher = new TestCredentialCipher();
    database.savePaGoogleConnection(accountId, 'client', cipher.encrypt('secret'), cipher.encrypt('refresh'));
    database.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['primary']);
    const fetcher = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const address = String(url);
      if (address.includes('/token')) return new Response(JSON.stringify({ access_token: 'access', expires_in: 3600 }), { status: 200 });
      if (address.endsWith('/events') && options?.method === 'POST') return new Response('', { status: 409 });
      if (address.endsWith('/events/abc123')) return new Response(JSON.stringify({ id: 'abc123', summary: 'Study', etag: 'etag-1',
        start: { dateTime: '2026-09-26T10:00:00+08:00' }, end: { dateTime: '2026-09-26T11:00:00+08:00' } }), { status: 200 });
      if (address.endsWith('/events/event-2') && options?.method === 'PATCH') return new Response(JSON.stringify({ id: 'event-2', etag: 'etag-2',
        start: { dateTime: '2026-09-27T10:00:00+08:00' }, end: { dateTime: '2026-09-27T11:00:00+08:00' } }), { status: 200 });
      if (address.endsWith('/events/event-2')) return new Response(JSON.stringify({ id: 'event-2', summary: 'Meeting', etag: 'etag-1',
        htmlLink: 'https://www.google.com/calendar/event?eid=synthetic-event',
        start: { dateTime: '2026-09-26T10:00:00+08:00' }, end: { dateTime: '2026-09-26T11:00:00+08:00' } }), { status: 200 });
      throw new Error(`Unexpected URL ${address}`);
    }) as unknown as typeof fetch;
    const calendar = new PaGoogleCalendarService(database, cipher, vi.fn().mockResolvedValue(undefined), fetcher);
    expect(await calendar.getEventLink(accountId, 'primary', 'event-2'))
      .toMatchObject({ ok: true, data: 'https://www.google.com/calendar/event?eid=synthetic-event' });
    expect(await calendar.getEventLink(accountId, 'unselected', 'event-2'))
      .toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await calendar.createEvent(accountId, 'primary', 'abc123', 'Study', '2026-09-26T02:00:00.000Z', '2026-09-26T03:00:00.000Z'))
      .toMatchObject({ ok: true, data: { id: 'abc123' } });
    expect(await calendar.moveEvent(accountId, 'primary', 'event-2', 'etag-1', '2026-09-27T02:00:00.000Z', '2026-09-27T03:00:00.000Z'))
      .toMatchObject({ ok: true, data: { id: 'event-2', etag: 'etag-2' } });
    const patch = vi.mocked(fetcher).mock.calls.find(([url, options]) => String(url).endsWith('/events/event-2') && options?.method === 'PATCH');
    expect(patch?.[1]?.headers).toMatchObject({ 'If-Match': 'etag-1' });
  });
});
