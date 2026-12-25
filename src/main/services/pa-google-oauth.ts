import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export const PA_GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
] as const;

export interface PaDesktopOAuthClient {
  clientId: string;
  clientSecret: string;
}

function oauthCallbackPage(received: boolean): string {
  const title = received ? 'Permission received' : 'Connection not completed';
  const detail = received
    ? 'Return to Tendo to finish connecting. Tendo will confirm the Calendar connection in the app.'
    : 'Return to Tendo and try again. No Calendar connection was completed.';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Tendo</title><style>
:root{color-scheme:light dark;font-family:"Avenir Next",Avenir,"Segoe UI",sans-serif;--paper:#f9fff9;--surface:#fff;--ink:#233b31;--soft:#587065;--line:#cfded4;--mint:#dff4e9;--orange:#ff835d;--shadow:#233b31}
@media(prefers-color-scheme:dark){:root{--paper:#15221d;--surface:#1d2d26;--ink:#ecf8f1;--soft:#a9c0b5;--line:#365545;--mint:#263f34;--orange:#ff946f;--shadow:#07120b}}
*{box-sizing:border-box}body{min-height:100vh;margin:0;display:grid;place-items:center;padding:24px;color:var(--ink);background:var(--paper)}
main{width:min(100%,460px);padding:32px;border:1px solid var(--line);border-radius:20px;background:var(--surface);box-shadow:9px 10px 0 var(--shadow)}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:34px;font-weight:900;font-size:21px}.brand-mark{display:grid;place-items:center;width:33px;height:33px;border:2px solid var(--ink);border-radius:10px;background:var(--orange);color:#233b31;font-size:18px}
.status{display:grid;place-items:center;width:60px;height:60px;margin-bottom:18px;border:2px solid var(--ink);border-radius:18px;background:var(--mint);font-size:29px;font-weight:900}
.status.bad{background:var(--orange);color:#233b31}
h1{margin:0;font-size:clamp(28px,5vw,37px);line-height:1.1}p{margin:16px 0 0;color:var(--soft);font-size:17px;line-height:1.55}
.footer{margin-top:28px;padding-top:16px;border-top:1px solid var(--line);color:var(--soft);font-size:13px}
</style></head><body><main><div class="brand"><span class="brand-mark" aria-hidden="true">T</span><span>Tendo</span></div>
<div class="status${received ? '' : ' bad'}" aria-hidden="true">${received ? '✓' : '!'}</div><h1>${title}</h1><p>${detail}</p>
<div class="footer">You can close this tab after returning to Tendo.</div></main></body></html>`;
}

export function parsePaDesktopOAuthClient(contents: string): PaDesktopOAuthClient {
  if (contents.length > 32_000) throw new Error('This OAuth client file is too large.');
  let parsed: unknown;
  try { parsed = JSON.parse(contents); } catch { throw new Error('Select a valid Google Desktop OAuth client JSON file.'); }
  const installed = (parsed as { installed?: { client_id?: unknown; client_secret?: unknown } })?.installed;
  if (typeof installed?.client_id !== 'string' || !installed.client_id.endsWith('.apps.googleusercontent.com')
    || typeof installed.client_secret !== 'string' || !installed.client_secret.trim()) {
    throw new Error('Select a Google Desktop OAuth client JSON file, not a Web client or API key.');
  }
  return { clientId: installed.client_id, clientSecret: installed.client_secret };
}

export function paGoogleAuthorizationUrl(clientId: string, redirectUri: string, state: string, verifier: string): string {
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  for (const [key, value] of Object.entries({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code',
    scope: PA_GOOGLE_SCOPES.join(' '), access_type: 'offline', prompt: 'consent',
    code_challenge: challenge, code_challenge_method: 'S256', state,
  })) url.searchParams.set(key, value);
  return url.toString();
}

export async function receivePaGoogleAuthorizationCode(clientId: string, openBrowser: (url: string) => Promise<void>, signal?: AbortSignal): Promise<{
  code: string;
  verifier: string;
  redirectUri: string;
}> {
  const verifier = randomBytes(32).toString('base64url');
  const expectedState = randomBytes(24).toString('base64url');
  let settle!: (result: { code: string; verifier: string; redirectUri: string }) => void;
  let reject!: (error: Error) => void;
  const result = new Promise<{ code: string; verifier: string; redirectUri: string }>((resolve, fail) => {
    settle = resolve;
    reject = fail;
  });
  // A browser callback can reject before openBrowser finishes opening the tab.
  // Attach a handler immediately; the awaited promise below still reports the failure.
  void result.catch(() => {});
  let redirectUri = '';
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', redirectUri);
    if (url.pathname !== '/callback') { response.writeHead(404).end(); return; }
    if (url.searchParams.get('state') !== expectedState) { response.writeHead(400).end('This authorization request does not match Tendo.'); return; }
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');
    response.writeHead(code ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'" });
    response.end(oauthCallbackPage(Boolean(code)));
    if (code) settle({ code, verifier, redirectUri });
    else reject(new Error(error ? 'Google Calendar authorization was declined.' : 'Google did not return an authorization code.'));
  });
  await new Promise<void>((resolve, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => { server.off('error', fail); resolve(); });
  });
  redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
  const timer = setTimeout(() => reject(new Error('Google Calendar authorization timed out.')), 300_000);
  const cancel = () => reject(new Error('Google sign-in was cancelled. Your existing connection was kept.'));
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    if (signal?.aborted) { cancel(); return await result; }
    await openBrowser(paGoogleAuthorizationUrl(clientId, redirectUri, expectedState, verifier));
    return await result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    server.close();
  }
}
