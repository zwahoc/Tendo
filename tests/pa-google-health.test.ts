// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaGoogleCalendarService } from '../src/main/services/pa-google-calendar';
import type { receivePaGoogleAuthorizationCode } from '../src/main/services/pa-google-oauth';

describe('Google Calendar health and saved-client reconnect', () => {
  let db: DatabaseService;
  afterEach(() => { db?.close(); vi.useRealTimers(); });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  function setup() {
    db = new DatabaseService(':memory:');
    const id = '00000000-0000-4000-8000-000000000001';
    const other = '00000000-0000-4000-8000-000000000002';
    for (const accountId of [id, other]) db.upsertAccount({ id: accountId, label: 'Synthetic', studentId: accountId,
      fullName: null, email: null, campusCode: null, deviceId: 'test', deviceModel: 'Mac',
      encryptedPassword: '', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    db.setSelectedAccount(id);
    const cipher = new TestCredentialCipher();
    db.savePaGoogleConnection(id, 'synthetic.apps.googleusercontent.com', cipher.encrypt('secret'), cipher.encrypt('old-refresh'));
    db.savePaGoogleCalendars(id, [{ id: 'personal', name: 'Personal', accessRole: 'owner' }]);
    db.setPaSelectedCalendars(id, ['personal']);
    const request = vi.fn(async (url: string | URL | Request) => String(url).includes('/token')
      ? json({ access_token: 'access', refresh_token: 'new-refresh', expires_in: 3600 })
      : String(url).includes('/calendarList') ? json({ items: [{ id: 'personal', summary: 'Personal', accessRole: 'owner', primary: true }] })
        : json({ items: [] })) as unknown as typeof fetch;
    const receiver = vi.fn().mockResolvedValue({ code: 'test-code', verifier: 'test-verifier', redirectUri: 'http://127.0.0.1:1234/callback' }) as typeof receivePaGoogleAuthorizationCode;
    const changed = vi.fn();
    const calendar = new PaGoogleCalendarService(db, cipher, vi.fn(), request, receiver, undefined, changed);
    return { id, other, calendar, request, receiver, cipher, changed };
  }

  it('detects invalid_grant, retains configuration/selection, and does not hammer a rejected token', async () => {
    const { id, calendar, request } = setup();
    const saved = db.getPaGoogleConnection(id);
    vi.mocked(request).mockResolvedValue(json({ error: 'invalid_grant', error_description: 'secret response must not leak' }, 400));
    expect(await calendar.checkHealth(id)).toMatchObject({ ok: true, data: { connected: true,
      health: { state: 'reconnect_required', reason: 'authorization_rejected' } } });
    expect(await calendar.refreshEvents(id)).toMatchObject({ ok: false, code: 'AUTHENTICATION', message: expect.stringContaining('expired or was revoked') });
    await calendar.checkHealth(id);
    expect(request).toHaveBeenCalledOnce();
    expect(db.getPaGoogleConnection(id)).toEqual(saved);
    expect(db.listPaGoogleCalendars(id)[0].selected).toBe(true);
    expect(JSON.stringify(calendar.status(id))).not.toContain('secret response');
  });

  it.each([['timeout', null], ['server error', 503], ['rate limit', 429], ['403 rate limit', 403]])(
    'does not request reconnect on %s', async (_label, code) => {
      const { id, calendar, request } = setup();
      if (code === null) vi.mocked(request).mockRejectedValue(new Error('fetch failed'));
      else vi.mocked(request).mockResolvedValue(json({ error: { errors: [{ reason: 'rateLimitExceeded' }] } }, code));
      expect(await calendar.checkHealth(id)).toMatchObject({ ok: true, data: { health: { state: 'temporarily_unavailable' } } });
    });

  it('distinguishes invalid client and denied Calendar permission from revocation', async () => {
    const { id, calendar, request } = setup();
    vi.mocked(request).mockResolvedValueOnce(json({ error: 'invalid_client' }, 400));
    expect(await calendar.checkHealth(id)).toMatchObject({ ok: true, data: { health: { state: 'setup_problem', reason: 'oauth_client_rejected' } } });
    vi.mocked(request).mockResolvedValueOnce(json({ access_token: 'access' }))
      .mockResolvedValueOnce(json({ error: { errors: [{ reason: 'insufficientPermissions' }] } }, 403));
    expect(await calendar.checkHealth(id, true)).toMatchObject({ ok: true, data: { health: { state: 'setup_problem', reason: 'calendar_access_rejected' } } });
  });

  it('coalesces health checks, throttles foreground checks, and checks the token again after five minutes', async () => {
    const { id, calendar, request } = setup();
    vi.useFakeTimers();
    await Promise.all([calendar.checkHealth(id), calendar.checkHealth(id), calendar.checkHealth(id)]);
    expect(request).toHaveBeenCalledTimes(2);
    await calendar.checkHealth(id);
    expect(request).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(300_001);
    await calendar.checkHealth(id);
    expect(request).toHaveBeenCalledTimes(4);
    expect(vi.mocked(request).mock.calls[1][0]).toContain('maxResults=1');
  });

  it('refreshes and retries a 401 read once without requiring a new sign-in', async () => {
    const { id, calendar, request, receiver } = setup();
    vi.mocked(request).mockResolvedValueOnce(json({ access_token: 'first' }))
      .mockResolvedValueOnce(json({ error: {} }, 401)).mockResolvedValueOnce(json({ access_token: 'second' }))
      .mockResolvedValueOnce(json({ items: [] }));
    expect(await calendar.refreshEvents(id)).toMatchObject({ ok: true });
    expect(request).toHaveBeenCalledTimes(4);
    expect(receiver).not.toHaveBeenCalled();
    expect(calendar.status(id)).toMatchObject({ ok: true, data: { health: { state: 'healthy' } } });
  });

  it('reconnects with the saved client, preserves matching selection and refreshes events without writing any event', async () => {
    const { id, calendar, request, receiver, cipher } = setup();
    expect(await calendar.reconnect(id)).toMatchObject({ ok: true, data: { health: { state: 'healthy', selectionRequired: false } } });
    expect(receiver).toHaveBeenCalledWith('synthetic.apps.googleusercontent.com', expect.any(Function), expect.any(AbortSignal));
    const body = vi.mocked(request).mock.calls[0][1]?.body as URLSearchParams;
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('client_secret')).toBe('secret');
    expect(cipher.decrypt(db.getPaGoogleConnection(id)!.encryptedRefreshToken)).toBe('new-refresh');
    expect(db.listPaGoogleCalendars(id)[0].selected).toBe(true);
    expect(vi.mocked(request).mock.calls.some(([url]) => String(url).includes('/events'))).toBe(true);
    expect(vi.mocked(request).mock.calls.filter(([url]) => String(url).includes('/events')).every(([, init]) => !init?.method)).toBe(true);
  });

  it('keeps old credentials if consent is declined or the new grant cannot list calendars', async () => {
    const { id, calendar, request, receiver } = setup();
    const saved = db.getPaGoogleConnection(id);
    vi.mocked(receiver).mockRejectedValueOnce(new Error('Google Calendar authorization was declined.'));
    expect(await calendar.reconnect(id)).toMatchObject({ ok: false });
    expect(db.getPaGoogleConnection(id)).toEqual(saved);
    vi.mocked(request).mockResolvedValueOnce(json({ access_token: 'new-access', refresh_token: 'new-refresh' }))
      .mockResolvedValueOnce(json({ error: {} }, 403));
    expect(await calendar.reconnect(id)).toMatchObject({ ok: false });
    expect(db.getPaGoogleConnection(id)).toEqual(saved);
    expect(db.listPaGoogleCalendars(id)[0].selected).toBe(true);
  });

  it('requires explicit selection after a Google account change even when a shared calendar still matches', async () => {
    const { id, calendar } = setup();
    db.setPaGooglePrimaryCalendarId(id, 'old-primary');
    expect(await calendar.reconnect(id)).toMatchObject({ ok: true, data: { health: { selectionRequired: true } } });
    expect(db.listPaGoogleCalendars(id)[0].selected).toBe(false);
    expect(calendar.selectCalendars(id, ['personal'])).toMatchObject({ ok: true, data: { health: { selectionRequired: false } } });
  });

  it('cancels an OAuth wait and keeps the old grant', async () => {
    const { id, calendar, receiver } = setup();
    const saved = db.getPaGoogleConnection(id);
    vi.mocked(receiver).mockImplementation((_client, _browser, signal) => new Promise((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    }));
    const reconnect = calendar.reconnect(id);
    calendar.cancelReconnect(id);
    expect(await reconnect).toMatchObject({ ok: false, message: expect.stringContaining('cancelled') });
    expect(db.getPaGoogleConnection(id)).toEqual(saved);
  });

  it('does not save authorization after switching Profiles during consent', async () => {
    const { id, other, calendar, receiver } = setup();
    const saved = db.getPaGoogleConnection(id);
    let finish!: (value: { code: string; verifier: string; redirectUri: string }) => void;
    vi.mocked(receiver).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const pending = calendar.reconnect(id);
    db.setSelectedAccount(other); calendar.profileChanged();
    finish({ code: 'test', verifier: 'test', redirectUri: 'http://127.0.0.1:1234/callback' });
    expect(await pending).toMatchObject({ ok: false });
    expect(db.getPaGoogleConnection(id)).toEqual(saved);
    expect(db.getPaGoogleConnection(other)).toBeNull();
  });

  it('never restores tokens after disconnect during an in-flight health check', async () => {
    const { id, calendar, request } = setup();
    let finish!: (response: Response) => void;
    vi.mocked(request).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = calendar.checkHealth(id);
    await calendar.disconnect(id);
    finish(json({ access_token: 'late', refresh_token: 'late-refresh' }));
    await pending;
    expect(calendar.status(id)).toMatchObject({ ok: true, data: { connected: false, health: { state: 'disconnected' } } });
    expect(db.getPaGoogleConnection(id)).toBeNull();
  });

  it('does not overwrite fresh health when an old grant rejection arrives after reconnect', async () => {
    const { id, calendar, request } = setup();
    let finish!: (response: Response) => void;
    vi.mocked(request).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const old = calendar.refreshEvents(id);
    expect(await calendar.reconnect(id)).toMatchObject({ ok: true });
    finish(json({ error: 'invalid_grant' }, 400));
    expect(await old).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(calendar.status(id)).toMatchObject({ ok: true, data: { health: { state: 'healthy' } } });
  });
});
