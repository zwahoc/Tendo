// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PA_GOOGLE_SCOPES, parsePaDesktopOAuthClient, paGoogleAuthorizationUrl, receivePaGoogleAuthorizationCode } from '../src/main/services/pa-google-oauth';

describe('Google Desktop OAuth setup', () => {
  const contents = JSON.stringify({ installed: { client_id: 'test.apps.googleusercontent.com', client_secret: 'example-secret' } });

  it('accepts only a Desktop client and asks for the agreed scopes with PKCE', () => {
    expect(parsePaDesktopOAuthClient(contents)).toEqual({ clientId: 'test.apps.googleusercontent.com', clientSecret: 'example-secret' });
    expect(() => parsePaDesktopOAuthClient(JSON.stringify({ web: { client_id: 'test.apps.googleusercontent.com', client_secret: 'secret' } }))).toThrow();
    const url = new URL(paGoogleAuthorizationUrl('test.apps.googleusercontent.com', 'http://127.0.0.1:1234/callback', 'state', 'verifier'));
    expect(url.searchParams.get('scope')).toBe(PA_GOOGLE_SCOPES.join(' '));
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('client_secret')).toBeNull();
  });

  it('accepts a matching loopback callback without putting the code in the response page', async () => {
    const result = await receivePaGoogleAuthorizationCode('test.apps.googleusercontent.com', async (authorizationUrl) => {
      const url = new URL(authorizationUrl);
      const redirect = new URL(url.searchParams.get('redirect_uri')!);
      redirect.searchParams.set('state', url.searchParams.get('state')!);
      redirect.searchParams.set('code', 'private-code');
      const response = await fetch(redirect);
      expect(response.status).toBe(200);
      const page = await response.text();
      expect(page).not.toContain('private-code');
      expect(page).toContain('Return to Tendo to finish connecting');
      expect(page).not.toContain('Google Calendar connected');
      expect(page).toContain('Tendo');
    });
    expect(result.code).toBe('private-code');
    expect(result.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(result.verifier.length).toBeGreaterThanOrEqual(43);
  });

  it('shows a styled but non-sensitive failure page when Google denies permission', async () => {
    await expect(receivePaGoogleAuthorizationCode('test.apps.googleusercontent.com', async (authorizationUrl) => {
      const url = new URL(authorizationUrl);
      const redirect = new URL(url.searchParams.get('redirect_uri')!);
      redirect.searchParams.set('state', url.searchParams.get('state')!);
      redirect.searchParams.set('error', 'access_denied');
      const response = await fetch(redirect);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const page = await response.text();
      expect(page).toContain('Connection not completed');
      expect(page).not.toContain('access_denied');
    })).rejects.toThrow('authorization was declined');
  });

  it('closes the temporary callback when the user cancels sign-in', async () => {
    const controller = new AbortController();
    let redirect: string | undefined;
    await expect(receivePaGoogleAuthorizationCode('test.apps.googleusercontent.com', async (authorizationUrl) => {
      redirect = new URL(authorizationUrl).searchParams.get('redirect_uri')!;
      controller.abort();
    }, controller.signal)).rejects.toThrow('cancelled');
    await expect(fetch(redirect!)).rejects.toThrow();
  });
});
