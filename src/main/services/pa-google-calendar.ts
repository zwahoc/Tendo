import type { AppResult } from '../../shared/contracts';
import type { PaGoogleCalendar, PaGoogleEvent, PaGoogleHealth, PaGoogleStatus } from '../../shared/pa';
import type { CredentialCipher } from '../persistence/credential-cipher';
import type { DatabaseService } from '../persistence/database';
import { parsePaDesktopOAuthClient, receivePaGoogleAuthorizationCode } from './pa-google-oauth';
import { PaGoogleError, paGoogleResponseError, paGoogleSafeError } from './pa-google-errors';

type FetchLike = typeof fetch;
type AuthorizationReceiver = typeof receivePaGoogleAuthorizationCode;
class ObsoleteCalendarRequest extends Error {}

interface GoogleTokenResponse { access_token?: string; refresh_token?: string; expires_in?: number }
interface GoogleCalendarListResponse { items?: Array<{ id?: string; summary?: string; accessRole?: string; primary?: boolean }>; nextPageToken?: string }
interface GoogleEventsResponse { items?: GoogleEvent[]; nextPageToken?: string }
export interface GoogleEvent {
  id?: string; summary?: string; description?: string; location?: string; etag?: string;
  status?: string; recurringEventId?: string; updated?: string; transparency?: string; htmlLink?: string;
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
  recurrence?: string[]; originalStartTime?: { dateTime?: string; date?: string; timeZone?: string };
  iCalUID?: string; organizer?: { self?: boolean; email?: string }; locked?: boolean;
  attendees?: Array<{ email?: string; self?: boolean; organizer?: boolean }>; attendeesOmitted?: boolean;
}

export interface PaCalendarWriteResult { id: string; etag: string | null; startsAt: string; endsAt: string }

export function normalizePaGoogleEvent(calendarId: string, item: GoogleEvent): PaGoogleEvent | null {
  const startsAt = item.start?.dateTime ?? item.start?.date;
  const endsAt = item.end?.dateTime ?? item.end?.date;
  if (!item.id || !startsAt || !endsAt || item.status === 'cancelled') return null;
  return {
    id: item.id, calendarId, summary: (item.summary ?? 'Busy').slice(0, 500),
    description: item.description?.slice(0, 8_000) ?? null,
    location: item.location?.slice(0, 500) ?? null,
    transparency: item.transparency === 'transparent' ? 'transparent' : 'opaque',
    startsAt, endsAt, etag: item.etag ?? null, status: item.status ?? 'confirmed',
    recurringEventId: item.recurringEventId ?? null, updatedAt: item.updated ?? new Date().toISOString(),
  };
}

export class PaGoogleCalendarService {
  private readonly accessTokens = new Map<string, { value: string; expiresAt: number }>();
  private readonly health = new Map<string, PaGoogleHealth>();
  private readonly checks = new Map<string, Promise<AppResult<PaGoogleStatus>>>();
  private readonly generations = new Map<string, number>();
  private readonly connecting = new Set<string>();
  private readonly authorizations = new Map<string, AbortController>();

  constructor(
    private readonly database: DatabaseService,
    private readonly cipher: CredentialCipher,
    private readonly openBrowser: (url: string) => Promise<void>,
    private readonly request: FetchLike = (input, init) => fetch(input, init),
    private readonly receiveCode: AuthorizationReceiver = receivePaGoogleAuthorizationCode,
    private readonly onLocalDataChanged: (accountId: string) => void = () => {},
    private readonly onHealthChanged: (accountId: string) => void = () => {},
  ) {}

  private selected(accountId: string): boolean {
    return accountId === this.database.getSelectedAccountId() && this.database.getPrivateAccount(accountId) !== null;
  }

  status(accountId: string): AppResult<PaGoogleStatus> {
    if (!this.selected(accountId)) return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile first.' };
    return { ok: true, data: {
      connected: this.database.getPaGoogleConnection(accountId) !== null,
      calendars: this.database.listPaGoogleCalendars(accountId),
      lastSyncedAt: this.database.getPaGoogleLastSyncedAt(accountId),
      health: this.health.get(accountId) ?? { state: this.database.getPaGoogleConnection(accountId) ? 'checking' : 'disconnected',
        checkedAt: null, reason: null, message: null },
    } };
  }

  private setHealth(accountId: string, value: PaGoogleHealth): void {
    this.health.set(accountId, value);
    this.onHealthChanged(accountId);
  }

  cancelReconnect(accountId: string): AppResult<null> {
    if (!this.selected(accountId)) return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile first.' };
    this.authorizations.get(accountId)?.abort();
    this.generations.set(accountId, (this.generations.get(accountId) ?? 0) + 1);
    return { ok: true, data: null };
  }

  profileChanged(): void {
    for (const [id, controller] of this.authorizations) if (!this.selected(id)) {
      controller.abort(); this.generations.set(id, (this.generations.get(id) ?? 0) + 1);
    }
  }

  private failed(accountId: string, error: unknown): Extract<AppResult<never>, { ok: false }> {
    if (error instanceof ObsoleteCalendarRequest) return { ok: false, code: 'VALIDATION',
      message: 'The Profile or Calendar connection changed during this request. Try again for the selected Profile.' };
    const failure = paGoogleSafeError(error);
    if (this.selected(accountId) && this.database.getPaGoogleConnection(accountId)) this.setHealth(accountId, {
      state: failure.state, reason: failure.reason, message: failure.message, checkedAt: new Date().toISOString(),
    });
    return { ok: false, code: failure.state === 'reconnect_required' ? 'AUTHENTICATION' : 'CONNECTIVITY', message: failure.message };
  }

  async checkHealth(accountId: string, retry = false): Promise<AppResult<PaGoogleStatus>> {
    if (!this.selected(accountId)) return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile first.' };
    if (!this.database.getPaGoogleConnection(accountId)) return this.status(accountId);
    if (this.checks.has(accountId)) return this.checks.get(accountId)!;
    if (this.connecting.has(accountId)) return this.status(accountId);
    const prior = this.health.get(accountId);
    if (!retry && prior && (prior.state === 'reconnect_required' || prior.state === 'setup_problem'
      || prior.checkedAt && Date.now() - Date.parse(prior.checkedAt) < (prior.state === 'healthy' ? 300_000 : 60_000))) {
      return this.status(accountId);
    }
    const generation = this.generations.get(accountId) ?? 0;
    this.setHealth(accountId, { state: 'checking', checkedAt: prior?.checkedAt ?? null, reason: null, message: null });
    const checking = (async () => {
      try {
        await this.accessToken(accountId, true);
        const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList');
        url.searchParams.set('maxResults', '1');
        await this.googleGet(accountId, url);
        if (!this.selected(accountId) || generation !== (this.generations.get(accountId) ?? 0)) return this.status(accountId);
        this.setHealth(accountId, { state: 'healthy', checkedAt: new Date().toISOString(), reason: null, message: null });
      } catch (error) {
        if (generation === (this.generations.get(accountId) ?? 0) && this.selected(accountId)) this.failed(accountId, error);
        else if (generation === (this.generations.get(accountId) ?? 0)) this.health.delete(accountId);
      }
      return this.status(accountId);
    })().finally(() => this.checks.delete(accountId));
    this.checks.set(accountId, checking);
    return checking;
  }

  async reconnect(accountId: string): Promise<AppResult<PaGoogleStatus>> {
    if (!this.selected(accountId)) return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile first.' };
    const saved = this.database.getPaGoogleConnection(accountId);
    if (!saved) return { ok: false, code: 'VALIDATION', message: 'Connect Google Calendar with a Desktop client JSON first.' };
    try {
      const result = await this.connect(accountId, JSON.stringify({ installed: {
        client_id: saved.clientId, client_secret: this.cipher.decrypt(saved.encryptedClientSecret),
      } }));
      if (!result.ok) return result;
      if (result.data.health?.selectionRequired) return result;
      const refreshed = await this.refreshEvents(accountId);
      return refreshed.ok ? this.status(accountId) : refreshed;
    } catch { return this.failed(accountId, new PaGoogleError('setup_problem', 'credential_unavailable',
      'The saved Calendar client cannot be unlocked. Choose your Desktop client JSON again.')); }
  }

  async connect(accountId: string, clientJson: string): Promise<AppResult<PaGoogleStatus>> {
    if (!this.selected(accountId)) return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile first.' };
    let client;
    try { client = parsePaDesktopOAuthClient(clientJson); }
    catch (error) { return { ok: false, code: 'VALIDATION', message: error instanceof Error ? error.message : 'Choose a Desktop OAuth client JSON file.' }; }
    if (this.connecting.has(accountId)) return { ok: false, code: 'VALIDATION', message: 'Google sign-in is already open for this Profile.' };
    this.connecting.add(accountId);
    const controller = new AbortController();
    this.authorizations.set(accountId, controller);
    const generation = (this.generations.get(accountId) ?? 0) + 1;
    this.generations.set(accountId, generation);
    const previouslySelected = this.database.listPaGoogleCalendars(accountId).filter((item) => item.selected).map((item) => item.id);
    try {
      const { code, verifier, redirectUri } = await this.receiveCode(client.clientId, this.openBrowser, controller.signal);
      const response = await this.request('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: client.clientId, client_secret: client.clientSecret,
          redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
      });
      if (!response.ok) return { ok: false, code: 'AUTHENTICATION', message: 'Google did not complete the Calendar connection. Try again.' };
      const tokens = await response.json() as GoogleTokenResponse;
      if (!tokens.refresh_token || !tokens.access_token) {
        return { ok: false, code: 'AUTHENTICATION', message: 'Google did not provide offline Calendar access. Reconnect and approve the requested permissions.' };
      }
      // Check the new grant before replacing any working local credentials or selections.
      const calendars: Omit<PaGoogleCalendar, 'selected'>[] = [];
      let primaryCalendarId: string | null = null;
      let pageToken: string | undefined;
      for (let page = 0; page < 5; page += 1) {
        const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList');
        url.searchParams.set('maxResults', '250');
        if (pageToken) url.searchParams.set('pageToken', pageToken);
        const listed = await this.request(url.toString(), { headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]) });
        if (!listed.ok) throw await paGoogleResponseError(listed);
        const data = await listed.json() as GoogleCalendarListResponse;
        for (const item of data.items ?? []) if (item.id) {
          calendars.push({ id: item.id, name: item.summary ?? item.id, accessRole: item.accessRole ?? 'reader' });
          if (item.primary) primaryCalendarId = item.id;
        }
        pageToken = data.nextPageToken;
        if (!pageToken) break;
      }
      if (pageToken) return { ok: false, code: 'PARSING', message: 'This Google account has too many calendars for Tendo to list safely.' };
      if (controller.signal.aborted || !this.selected(accountId) || generation !== this.generations.get(accountId)) {
        return { ok: false, code: 'VALIDATION', message: 'The Profile changed during Google sign-in. Return to that Profile and reconnect.' };
      }
      const priorPrimary = this.database.getPaGooglePrimaryCalendarId(accountId);
      this.database.savePaGoogleConnection(accountId, client.clientId,
        this.cipher.encrypt(client.clientSecret), this.cipher.encrypt(tokens.refresh_token));
      this.accessTokens.set(accountId, { value: tokens.access_token, expiresAt: Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000 });
      this.database.savePaGoogleCalendars(accountId, calendars);
      const selectionRequired = Boolean(priorPrimary && primaryCalendarId && priorPrimary !== primaryCalendarId)
        || previouslySelected.some((id) => !calendars.some((calendar) => calendar.id === id));
      this.database.setPaGooglePrimaryCalendarId(accountId, primaryCalendarId);
      if (selectionRequired) this.database.setPaSelectedCalendars(accountId, []);
      this.setHealth(accountId, { state: 'healthy', checkedAt: new Date().toISOString(), reason: null, message: null, selectionRequired });
      this.onLocalDataChanged(accountId);
      return this.status(accountId);
    } catch (error) {
      if (controller.signal.aborted) return { ok: false, code: 'VALIDATION', message: 'Google sign-in was cancelled. Your existing connection was kept.' };
      return { ok: false, code: 'CONNECTIVITY', message: error instanceof Error && /timed out|declined/i.test(error.message)
        ? error.message : 'Tendo could not complete the Google Calendar connection.' };
    } finally { this.connecting.delete(accountId); this.authorizations.delete(accountId); }
  }

  async disconnect(accountId: string): Promise<AppResult<PaGoogleStatus>> {
    if (!this.selected(accountId)) return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile first.' };
    this.accessTokens.delete(accountId);
    this.authorizations.get(accountId)?.abort();
    this.generations.set(accountId, (this.generations.get(accountId) ?? 0) + 1);
    this.database.clearPaGoogleConnection(accountId);
    this.setHealth(accountId, { state: 'disconnected', checkedAt: null, reason: null, message: null });
    return this.status(accountId);
  }

  private async accessToken(accountId: string, force = false): Promise<string> {
    const generation = this.generations.get(accountId) ?? 0;
    const health = this.health.get(accountId);
    if (!force && health?.state === 'reconnect_required') throw new PaGoogleError(health.state, health.reason!, health.message!);
    const cached = this.accessTokens.get(accountId);
    if (!force && cached && cached.expiresAt > Date.now() + 60_000) return cached.value;
    const connection = this.database.getPaGoogleConnection(accountId);
    if (!connection) throw new Error('Google Calendar is not connected for this Profile.');
    const response = await this.request('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: connection.clientId,
        client_secret: this.cipher.decrypt(connection.encryptedClientSecret),
        refresh_token: this.cipher.decrypt(connection.encryptedRefreshToken), grant_type: 'refresh_token' }),
      signal: AbortSignal.timeout(20_000),
    }).catch((error) => {
      if (!this.selected(accountId) || generation !== (this.generations.get(accountId) ?? 0)) throw new ObsoleteCalendarRequest();
      throw error;
    });
    if (!this.selected(accountId) || generation !== (this.generations.get(accountId) ?? 0)) throw new ObsoleteCalendarRequest();
    if (!response.ok) {
      const error = await paGoogleResponseError(response, true);
      if (this.selected(accountId) && generation === (this.generations.get(accountId) ?? 0)) this.failed(accountId, error);
      throw error;
    }
    const tokens = await response.json() as GoogleTokenResponse;
    if (!tokens.access_token) throw new Error('Google Calendar returned no access token.');
    if (!this.selected(accountId) || generation !== (this.generations.get(accountId) ?? 0)) {
      throw new ObsoleteCalendarRequest();
    }
    if (tokens.refresh_token) this.database.savePaGoogleConnection(accountId, connection.clientId,
      connection.encryptedClientSecret, this.cipher.encrypt(tokens.refresh_token));
    this.accessTokens.set(accountId, { value: tokens.access_token, expiresAt: Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000 });
    return tokens.access_token;
  }

  private async googleRequest(accountId: string, url: string, init: RequestInit = {}): Promise<Response> {
    const generation = this.generations.get(accountId) ?? 0;
    let token = await this.accessToken(accountId);
    const send = async () => {
      const response = await this.request(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) })
        .catch((error) => {
          if (!this.selected(accountId) || generation !== (this.generations.get(accountId) ?? 0)) throw new ObsoleteCalendarRequest();
          throw error;
        });
      if (!this.selected(accountId) || generation !== (this.generations.get(accountId) ?? 0)) throw new ObsoleteCalendarRequest();
      return response;
    };
    let response = await send();
    if (response.status === 401) {
      this.accessTokens.delete(accountId);
      token = await this.accessToken(accountId, true);
      response = await send();
    }
    if (!this.selected(accountId) || generation !== (this.generations.get(accountId) ?? 0)) throw new ObsoleteCalendarRequest();
    if (response.ok && this.health.get(accountId)?.state !== 'checking') {
      const prior = this.health.get(accountId);
      if (prior?.state !== 'healthy') this.setHealth(accountId, { state: 'healthy', checkedAt: new Date().toISOString(), reason: null, message: null,
        selectionRequired: prior?.selectionRequired });
    }
    return response;
  }

  private async googleGet<T>(accountId: string, url: URL): Promise<T> {
    const response = await this.googleRequest(accountId, url.toString());
    if (!response.ok) {
      const error = await paGoogleResponseError(response);
      this.failed(accountId, error);
      throw error;
    }
    return response.json() as Promise<T>;
  }

  async refreshCalendars(accountId: string): Promise<AppResult<PaGoogleStatus>> {
    if (!this.selected(accountId)) return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile first.' };
    if (!this.database.getPaGoogleConnection(accountId)) return { ok: false, code: 'VALIDATION', message: 'Connect Google Calendar first.' };
    try {
      const calendars: Omit<PaGoogleCalendar, 'selected'>[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < 5; page += 1) {
        const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList');
        url.searchParams.set('maxResults', '250');
        if (pageToken) url.searchParams.set('pageToken', pageToken);
        const result = await this.googleGet<GoogleCalendarListResponse>(accountId, url);
        for (const item of result.items ?? []) if (item.id) calendars.push({ id: item.id, name: item.summary ?? item.id, accessRole: item.accessRole ?? 'reader' });
        pageToken = result.nextPageToken;
        if (!pageToken) break;
      }
      if (pageToken) return { ok: false, code: 'PARSING', message: 'This Google account has too many calendars for Tendo to list safely.' };
      this.database.savePaGoogleCalendars(accountId, calendars);
      this.onLocalDataChanged(accountId);
      return this.status(accountId);
    } catch (error) {
      return this.failed(accountId, error);
    }
  }

  selectCalendars(accountId: string, calendarIds: string[]): AppResult<PaGoogleStatus> {
    if (!this.selected(accountId)) return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile first.' };
    if (!Array.isArray(calendarIds) || calendarIds.some((id) => typeof id !== 'string')) {
      return { ok: false, code: 'VALIDATION', message: 'Choose calendars from the connected Google account.' };
    }
    try {
      this.database.setPaSelectedCalendars(accountId, calendarIds);
      const health = this.health.get(accountId);
      if (health) this.setHealth(accountId, { ...health, selectionRequired: false });
      this.onLocalDataChanged(accountId); return this.status(accountId);
    }
    catch { return { ok: false, code: 'VALIDATION', message: 'Choose calendars from the connected Google account.' }; }
  }

  async refreshEvents(accountId: string): Promise<AppResult<PaGoogleEvent[]>> {
    if (!this.selected(accountId)) return { ok: false, code: 'VALIDATION', message: 'Select a TARUMT Profile first.' };
    const calendars = this.database.listPaGoogleCalendars(accountId).filter((calendar) => calendar.selected);
    const now = Date.now();
    const from = new Date(now - 30 * 86_400_000).toISOString();
    const to = new Date(now + 90 * 86_400_000).toISOString();
    try {
      for (const calendar of calendars) {
        const events: PaGoogleEvent[] = [];
        let pageToken: string | undefined;
        for (let page = 0; page < 5; page += 1) {
          const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar.id)}/events`);
          url.searchParams.set('singleEvents', 'true');
          url.searchParams.set('timeMin', from);
          url.searchParams.set('timeMax', to);
          url.searchParams.set('maxResults', '250');
          if (pageToken) url.searchParams.set('pageToken', pageToken);
          const result = await this.googleGet<GoogleEventsResponse>(accountId, url);
          for (const item of result.items ?? []) {
            const event = normalizePaGoogleEvent(calendar.id, item);
            if (event) events.push(event);
          }
          pageToken = result.nextPageToken;
          if (!pageToken) break;
        }
        if (pageToken) return { ok: false, code: 'PARSING', message: 'This calendar has too many nearby events for Tendo to sync safely.' };
        this.database.replacePaGoogleEvents(accountId, calendar.id, events);
      }
      this.onLocalDataChanged(accountId);
      return { ok: true, data: this.database.listPaGoogleEvents(accountId, from, to) };
    } catch (error) {
      return this.failed(accountId, error);
    }
  }

  async ensureFreshEvents(accountId: string, maxAgeMs = 5 * 60_000): Promise<boolean> {
    if (!this.selected(accountId) || !this.database.getPaGoogleConnection(accountId)) return true;
    if (!this.database.listPaGoogleCalendars(accountId).some((calendar) => calendar.selected)) return true;
    const last = this.database.getPaGoogleLastSyncedAt(accountId);
    if (last && Date.now() - Date.parse(last) < maxAgeMs) return true;
    return (await this.refreshEvents(accountId)).ok;
  }

  private writableSelected(accountId: string, calendarId: string): boolean {
    return this.selected(accountId) && this.database.listPaGoogleCalendars(accountId)
      .some((calendar) => calendar.id === calendarId && calendar.selected && ['owner', 'writer'].includes(calendar.accessRole));
  }

  canWrite(accountId: string, calendarId: string): boolean {
    return this.writableSelected(accountId, calendarId);
  }

  async listLiveOverlaps(accountId: string, startsAt: string, endsAt: string,
    except?: { calendarId: string; eventId: string }): Promise<PaGoogleEvent[]> {
    const calendars = this.database.listPaGoogleCalendars(accountId).filter((calendar) => calendar.selected);
    const overlaps: PaGoogleEvent[] = [];
    for (const calendar of calendars) {
      let pageToken: string | undefined;
      for (let page = 0; page < 10; page += 1) {
        const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar.id)}/events`);
        url.searchParams.set('singleEvents', 'true');
        url.searchParams.set('timeMin', startsAt);
        url.searchParams.set('timeMax', endsAt);
        url.searchParams.set('maxResults', '250');
        if (pageToken) url.searchParams.set('pageToken', pageToken);
        const result = await this.googleGet<GoogleEventsResponse>(accountId, url);
        for (const item of result.items ?? []) {
          if (item.status === 'cancelled' || (except?.calendarId === calendar.id && except.eventId === item.id)) continue;
          const start = new Date(item.start?.dateTime ?? `${item.start?.date}T00:00:00+08:00`).valueOf();
          const end = new Date(item.end?.dateTime ?? `${item.end?.date}T00:00:00+08:00`).valueOf();
          if (Number.isFinite(start) && Number.isFinite(end) && start < Date.parse(endsAt) && end > Date.parse(startsAt)) {
            const normalized = normalizePaGoogleEvent(calendar.id, item);
            if (normalized) overlaps.push(normalized);
          }
        }
        pageToken = result.nextPageToken;
        if (!pageToken) break;
      }
      if (pageToken) throw new Error('The calendar has too many events to check safely.');
    }
    return overlaps;
  }

  async hasLiveConflict(accountId: string, startsAt: string, endsAt: string,
    except?: { calendarId: string; eventId: string }): Promise<boolean> {
    return (await this.listLiveOverlaps(accountId, startsAt, endsAt, except)).length > 0;
  }

  async createEvent(accountId: string, calendarId: string, eventId: string, title: string, startsAt: string, endsAt: string,
    recurrence: string[] = []): Promise<AppResult<PaCalendarWriteResult>> {
    if (!this.writableSelected(accountId, calendarId)) {
      return { ok: false, code: 'VALIDATION', message: 'Choose a selected Google calendar you can edit.' };
    }
    try {
      const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
      const response = await this.googleRequest(accountId, url.toString(), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: eventId, summary: title, start: { dateTime: startsAt, timeZone: 'Asia/Kuala_Lumpur' },
          end: { dateTime: endsAt, timeZone: 'Asia/Kuala_Lumpur' }, ...(recurrence.length ? { recurrence } : {}) }),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 409) {
        const existing = await this.getLiveEvent(accountId, calendarId, eventId);
        if (existing && existing.summary === title && Date.parse(existing.start?.dateTime ?? '') === Date.parse(startsAt)
          && Date.parse(existing.end?.dateTime ?? '') === Date.parse(endsAt)
          && JSON.stringify(existing.recurrence ?? []) === JSON.stringify(recurrence)) {
          return { ok: true, data: { id: eventId, etag: existing.etag ?? null, startsAt, endsAt } };
        }
      }
      if (!response.ok) return this.failed(accountId, await paGoogleResponseError(response));
      const event = await response.json() as GoogleEvent;
      if (!event.id) return { ok: false, code: 'PARSING', message: 'Google created the event but returned no event ID. Check your calendar before retrying.' };
      if (recurrence.length && JSON.stringify(event.recurrence ?? []) !== JSON.stringify(recurrence)) {
        return { ok: false, code: 'PARSING', message: 'Google returned an event ID but did not confirm the requested recurrence. Retry will inspect that stable event before any further write.' };
      }
      return { ok: true, data: { id: event.id, etag: event.etag ?? null,
        startsAt: event.start?.dateTime ?? startsAt, endsAt: event.end?.dateTime ?? endsAt } };
    } catch (error) {
      const result = this.failed(accountId, error);
      return { ...result, message: `${result.message} Check your calendar before retrying this write.` };
    }
  }

  async getLiveEvent(accountId: string, calendarId: string, eventId: string): Promise<GoogleEvent | null> {
    if (!this.selected(accountId) || !this.database.listPaGoogleCalendars(accountId)
      .some((calendar) => calendar.id === calendarId && calendar.selected)) return null;
    const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
    const response = await this.googleRequest(accountId, url);
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) {
      const error = await paGoogleResponseError(response);
      this.failed(accountId, error); throw error;
    }
    return response.json() as Promise<GoogleEvent>;
  }

  async listSeriesExceptions(accountId: string, calendarId: string, series: GoogleEvent): Promise<GoogleEvent[]> {
    if (!this.selected(accountId) || !series.id || !series.iCalUID || !this.database.listPaGoogleCalendars(accountId)
      .some((calendar) => calendar.id === calendarId && calendar.selected)) throw new Error('The recurring series cannot be fully inspected.');
    const events: GoogleEvent[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 40; page += 1) {
      const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`);
      url.searchParams.set('iCalUID', series.iCalUID);
      url.searchParams.set('singleEvents', 'false'); url.searchParams.set('showDeleted', 'false');
      url.searchParams.set('maxResults', '250');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const result = await this.googleGet<GoogleEventsResponse>(accountId, url);
      events.push(...(result.items ?? []).filter((event) => event.recurringEventId === series.id && event.status !== 'cancelled'));
      pageToken = result.nextPageToken;
      if (!pageToken) return events;
    }
    throw new Error('The series exceptions could not all be checked. No deletion can be prepared from incomplete data.');
  }

  async writeDeletion(accountId: string, calendarId: string, eventId: string, expectedEtag: string,
    operation: 'delete' | 'cancel' | 'truncate', sendUpdates: 'all' | 'none', recurrence?: string[]): Promise<AppResult<null>> {
    if (!this.writableSelected(accountId, calendarId) || !expectedEtag
      || !['all', 'none'].includes(sendUpdates)) return { ok: false, code: 'VALIDATION', message: 'This Calendar deletion is not authorized.' };
    try {
      const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`);
      url.searchParams.set('sendUpdates', sendUpdates);
      const response = await this.googleRequest(accountId, url.toString(), {
        method: operation === 'delete' ? 'DELETE' : 'PATCH',
        headers: { 'If-Match': expectedEtag, ...(operation !== 'delete' ? { 'Content-Type': 'application/json' } : {}) },
        ...(operation !== 'delete' ? { body: JSON.stringify(operation === 'cancel' ? { status: 'cancelled' } : { recurrence }) } : {}),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 412) return { ok: false, code: 'VALIDATION', message: 'The Calendar target changed. Review a fresh deletion proposal.' };
      if (!response.ok) return this.failed(accountId, await paGoogleResponseError(response));
      if (operation !== 'delete') {
        const event = await response.json() as GoogleEvent;
        if (event.id !== eventId || (operation === 'cancel' ? event.status !== 'cancelled'
          : JSON.stringify(event.recurrence ?? []) !== JSON.stringify(recurrence))) {
          return { ok: false, code: 'PARSING', message: 'Google did not confirm the exact deletion effect. Recheck before retrying.' };
        }
      }
      return { ok: true, data: null };
    } catch (error) {
      const result = this.failed(accountId, error);
      return { ...result, message: `${result.message} The deletion result is unconfirmed; retry will check Google before writing again.` };
    }
  }

  async getEventLink(accountId: string, calendarId: string, eventId: string): Promise<AppResult<string>> {
    if (!this.selected(accountId) || !this.database.getPaGoogleConnection(accountId)
      || !this.database.listPaGoogleCalendars(accountId).some((calendar) => calendar.id === calendarId && calendar.selected)) {
      return { ok: false, code: 'VALIDATION', message: 'This Google Calendar event is not available for the selected Profile.' };
    }
    try {
      const event = await this.getLiveEvent(accountId, calendarId, eventId);
      if (!event?.htmlLink || event.status === 'cancelled') {
        return { ok: false, code: 'VALIDATION', message: 'This event is no longer available in Google Calendar.' };
      }
      const url = new URL(event.htmlLink);
      if (url.protocol !== 'https:' || !(['calendar.google.com', 'www.google.com'].includes(url.hostname))
        || url.hostname === 'www.google.com' && !url.pathname.startsWith('/calendar/')) {
        return { ok: false, code: 'PARSING', message: 'Google returned an unexpected event link.' };
      }
      return { ok: true, data: url.toString() };
    } catch (error) {
      return this.failed(accountId, error);
    }
  }

  async moveEvent(accountId: string, calendarId: string, eventId: string, expectedEtag: string, startsAt: string, endsAt: string): Promise<AppResult<PaCalendarWriteResult>> {
    if (!this.writableSelected(accountId, calendarId)) {
      return { ok: false, code: 'VALIDATION', message: 'Choose a selected Google calendar you can edit.' };
    }
    try {
      const current = await this.getLiveEvent(accountId, calendarId, eventId);
      if (!current || !current.etag || current.etag !== expectedEtag || current.status === 'cancelled') {
        return { ok: false, code: 'VALIDATION', message: 'This Calendar event changed. Review a fresh proposal before moving it.' };
      }
      if (current.recurringEventId || current.start?.date || current.end?.date) {
        return { ok: false, code: 'VALIDATION', message: 'Recurring and all-day Calendar events cannot be moved by Tendo AI yet.' };
      }
      const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
      const response = await this.googleRequest(accountId, url, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-Match': expectedEtag },
        body: JSON.stringify({ start: { dateTime: startsAt, timeZone: 'Asia/Kuala_Lumpur' },
          end: { dateTime: endsAt, timeZone: 'Asia/Kuala_Lumpur' } }), signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 412) return { ok: false, code: 'VALIDATION', message: 'This Calendar event changed. Review a fresh proposal before moving it.' };
      if (!response.ok) return this.failed(accountId, await paGoogleResponseError(response));
      const moved = await response.json() as GoogleEvent;
      return { ok: true, data: { id: moved.id ?? eventId, etag: moved.etag ?? null,
        startsAt: moved.start?.dateTime ?? startsAt, endsAt: moved.end?.dateTime ?? endsAt } };
    } catch (error) {
      const result = this.failed(accountId, error);
      return { ...result, message: `${result.message} Check the event before retrying this write.` };
    }
  }
}
