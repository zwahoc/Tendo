import type { PaGoogleHealth } from '../../shared/pa';

export class PaGoogleError extends Error {
  constructor(readonly state: PaGoogleHealth['state'], readonly reason: string, message: string) {
    super(message);
  }
}

export async function paGoogleResponseError(response: Response, token = false): Promise<PaGoogleError> {
  let body: { error?: string | { errors?: Array<{ reason?: string }> } } = {};
  try { body = await response.json(); } catch { /* Never display raw provider payloads. */ }
  const reason = typeof body.error === 'string' ? body.error : body.error?.errors?.[0]?.reason;
  if (token && reason === 'invalid_grant' || response.status === 401) {
    return new PaGoogleError('reconnect_required', 'authorization_rejected',
      'Your Google Calendar authorization expired or was revoked. Sign in again to reconnect.');
  }
  if (response.status === 429 || response.status >= 500
    || ['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded'].includes(reason ?? '')) {
    return new PaGoogleError('temporarily_unavailable', 'provider_unavailable',
      'Google Calendar is temporarily unavailable or rate-limited. Try again shortly.');
  }
  if (token) return new PaGoogleError('setup_problem', 'oauth_client_rejected',
    'Google rejected the Calendar client configuration. Check your Cloud project or choose an updated Desktop client JSON.');
  return new PaGoogleError('setup_problem', 'calendar_access_rejected',
    'Google Calendar access was refused. Check the Calendar API, granted permissions, and selected calendars.');
}

export function paGoogleSafeError(error: unknown): PaGoogleError {
  return error instanceof PaGoogleError ? error : new PaGoogleError('temporarily_unavailable', 'network_or_timeout',
    'Google Calendar could not be reached. Check your connection and retry.');
}
