import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';

const executable = process.env.TENDO_AI_SMOKE_EXECUTABLE;
if (!executable || !path.isAbsolute(executable)) throw new Error('Set TENDO_AI_SMOKE_EXECUTABLE to an isolated packaged Tendo executable.');
const scratch = await mkdtemp(path.join(tmpdir(), 'tendo-ai-smoke-'));
const artifacts = path.resolve('.artifacts/tendo-ai-smoke');
await mkdir(artifacts, { recursive: true });
const databaseBundle = path.join(scratch, 'database.cjs');
await build({ entryPoints: [path.resolve('src/main/persistence/database.ts')], outfile: databaseBundle,
  bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
const require = createRequire(import.meta.url);
const { DatabaseService } = require(databaseBundle);
const dataDirectory = path.join(scratch, 'data');
await mkdir(dataDirectory);
const databasePath = path.join(dataDirectory, 'tendo.sqlite');
const database = new DatabaseService(databasePath);
const accountId = '00000000-0000-4000-8000-000000000001';
const account = { id: accountId, label: 'AI smoke', studentId: 'SYNTHETIC-SMOKE',
  fullName: 'Synthetic test profile', email: null, campusCode: null,
  deviceId: 'synthetic-device', deviceModel: 'Test Mac', encryptedPassword: '',
  encryptedToken: null, sessionState: 'cloud_locked', lastUsedAt: null };
database.upsertAccount(account);
database.setSelectedAccount(accountId);
const { encryptedPassword: _password, encryptedToken: _token, ...publicAccount } = account;
database.saveDashboard({ account: publicAccount, connection: 'offline', wifi: 'unknown', today: [],
  todayPunchCount: 0, courses: [], recentReceipts: [], updatedAt: new Date().toISOString(), stale: true });
const tomorrow = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86_400_000));
const report = { id: 'synthetic-report', accountId, type: 'assignment', title: 'Synthetic report',
  courseCode: null, dueDate: tomorrow, dueTime: '17:00', priority: 'medium', status: 'planned',
  notes: '', link: null, submissionUrl: null, attachmentPaths: [],
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
database.savePlannerItem(report);
const app = await electron.launch({ executablePath: executable,
  args: [`--user-data-dir=${path.join(scratch, 'electron')}`, ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : [])],
  env: { ...process.env, TENDO_DATA_DIR: dataDirectory, TENDO_DISABLE_LOGIN_ITEM: 'true' } });
const errors = [];
let page;
async function settleDialog() {
  await page.getByRole('dialog').evaluate(async (dialog) => {
    const layer = dialog.closest('[data-tendo-dialog-layer]') ?? dialog;
    await Promise.allSettled(layer.getAnimations({ subtree: true })
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      .map((animation) => animation.finished));
  });
}
try {
  page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(error.message));
  await app.evaluate(async ({ safeStorage, ipcMain }, { databasePath, accountId }) => {
    // A temporary userData directory does not isolate the macOS login Keychain.
    // Keep synthetic credentials in this test process only. If the shim cannot
    // be installed, fail before calling any native credential operation.
    if (process.platform === 'darwin') {
      const values = new Map();
      const store = (value) => {
        const id = process.getBuiltinModule('node:crypto').randomUUID();
        values.set(id, value);
        return Buffer.from(id);
      };
      Object.defineProperties(safeStorage, {
        isEncryptionAvailable: { value: () => true },
        encryptString: { value: store },
        decryptString: { value: (bytes) => {
          const value = values.get(bytes.toString());
          if (value === undefined) throw new Error('Unknown synthetic credential.');
          return value;
        } },
      });
      if (safeStorage.encryptString !== store) throw new Error('Test credential isolation failed.');
    }
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(databasePath);
    db.prepare(`INSERT INTO app_settings(key, value) VALUES ('pa_gemini_api_key', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(safeStorage.encryptString('synthetic-smoke-key').toString('base64'));
    const dashboard = JSON.parse(db.prepare('SELECT payload_json FROM dashboard_cache WHERE account_id = ?')
      .get(accountId).payload_json);
    db.close();
    ipcMain.removeHandler('dashboard:refresh');
    ipcMain.handle('dashboard:refresh', () => ({ ok: true, data: dashboard }));
    globalThis.fetch = async (input, init) => {
      if (!String(input).startsWith('https://generativelanguage.googleapis.com/')) {
        throw new Error('Synthetic smoke test blocks external network requests.');
      }
      const body = JSON.parse(String(init?.body ?? '{}'));
      const user = JSON.parse(body.contents[0].parts[0].text);
      let parts;
      if (user.exchanges) {
        parts = [{ text: 'Synthetic report planning' }];
      } else if (body.tools) {
        if (/check the synthetic report/i.test(user.prompt)) {
          parts = [{ functionCall: { name: 'respond_without_action', args: {} } }];
        } else if (!(user.readResults?.length)) {
          parts = [{ functionCall: { name: 'inspect_tendo_records', args: { kind: 'planner_detail', id: 'synthetic-report' } } }];
        } else {
          parts = [{ functionCall: { name: 'prepare_planner_change', args: { clarification: '',
            revisesActionId: user.pendingReviews?.at(-1)?.id ?? '', actions: [{ kind: 'update',
              targetId: 'synthetic-report', fields: [{ field: 'dueTime', value: /actually/i.test(user.prompt) ? '20:00' : '19:00' }] }],
          } } }];
        }
      } else {
        const context = user.context;
        let answer;
        if (context.verifiedExecution) answer = { answer: 'Synthetic report is saved for 8:00 PM.',
          needsEscalation: false, sources: [], executionFingerprint: context.verifiedExecution.fingerprint,
          confirmedOutcomes: context.verifiedExecution.outcomes.map(({ kind, state }) => ({ kind, state })) };
        else if (!context.toolResults?.length) answer = { answer: 'Checking the report.', needsEscalation: false,
          sources: [], readTool: { kind: 'planner_detail', id: 'synthetic-report' } };
        else answer = { answer: 'Synthetic report is due at 8:00 PM.', needsEscalation: false,
          sources: [{ kind: 'planner', id: 'synthetic-report' }] };
        parts = [{ text: JSON.stringify(answer) }];
      }
      const payload = JSON.stringify({ candidates: [{ content: { parts } }] });
      const streamed = String(input).includes(':streamGenerateContent');
      return new Response(streamed ? `data: ${payload}\n\n` : payload, { status: 200,
        headers: { 'Content-Type': streamed ? 'text/event-stream' : 'application/json' } });
    };
  }, { databasePath, accountId });
  await page.reload();
  await page.getByRole('button', { name: 'Open Tendo AI' }).click();
  const composer = page.getByRole('textbox', { name: 'Ask Tendo AI' });
  await composer.fill('Move Synthetic report to 7:00 PM.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByRole('button', { name: 'Chat title: Synthetic report planning' }).waitFor();
  await page.getByRole('button', { name: /Review Planner changes/ }).click();
  await page.getByRole('dialog', { name: 'Review Planner changes' }).waitFor();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await composer.fill('Actually make it 8:00 PM instead.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByText('Planner changes superseded', { exact: true }).waitFor();
  await page.getByRole('button', { name: /Review Planner changes/ }).click();
  await settleDialog();
  await page.screenshot({ path: path.join(artifacts, 'review.png') });
  await page.getByRole('button', { name: 'Apply 1 change' }).click();
  await page.getByText('Synthetic report is saved for 8:00 PM.', { exact: true }).waitFor();
  if (await page.getByRole('dialog').count()) throw new Error('Apply left its review dialog open.');
  if (database.getPlannerItem(accountId, report.id)?.dueTime !== '20:00') throw new Error('Apply did not save the approved Planner time.');
  await composer.fill('Check the synthetic report.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByText('Synthetic report is due at 8:00 PM.', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(artifacts, 'chat.png') });
  const current = database.getPlannerItem(accountId, report.id);
  database.savePlannerItem({ ...current, dueTime: '21:00', updatedAt: new Date().toISOString() });
  await page.getByRole('button', { name: 'Sources, 1 cited record' }).click();
  await page.getByText('Changed since this answer', { exact: true }).waitFor();
  await settleDialog();
  await page.screenshot({ path: path.join(artifacts, 'sources.png') });
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Use dark mode' }).click();
  await page.getByRole('button', { name: 'Sources, 1 cited record' }).click();
  await page.getByText('Changed since this answer', { exact: true }).waitFor();
  await settleDialog();
  await page.screenshot({ path: path.join(artifacts, 'sources-dark.png') });
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Use light mode' }).click();
  // Naming and lazy-chat creation against the real packaged IPC and SQLite.
  await page.getByRole('button', { name: 'Chat title: Synthetic report planning' }).dblclick();
  let renameDialog = page.getByRole('dialog', { name: 'Rename chat' });
  await renameDialog.getByRole('button', { name: 'Suggest chat name' }).click();
  await page.getByText('Suggested name. Edit it or choose Save.', { exact: true }).waitFor();
  const beforeRename = database.listPaChats(accountId)[0];
  if (beforeRename.title !== 'Synthetic report planning') throw new Error('Suggestion saved without explicit confirmation.');
  await renameDialog.getByRole('textbox', { name: 'Chat name' }).fill('Synthetic report review');
  await renameDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Chat title: Synthetic report review' }).waitFor();
  if (database.getPaChat(accountId, beforeRename.id).updatedAt !== beforeRename.updatedAt) throw new Error('Rename changed chat recency.');
  await page.getByRole('button', { name: 'Assistant name: Tendo AI' }).dblclick();
  const assistantRename = page.getByRole('dialog', { name: 'Rename assistant' });
  if (await assistantRename.getByRole('button', { name: 'Suggest chat name' }).count()) throw new Error('Assistant rename offered a Gemini task.');
  await assistantRename.getByRole('textbox').fill('Smoke assistant');
  await assistantRename.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Assistant name: Smoke assistant' }).waitFor();
  await page.getByRole('button', { name: 'Show chats' }).click();
  if (await page.getByText('Chats on this device').evaluate((element) => Boolean(element.closest('button')))) {
    throw new Error('Chat-list subtitle became clickable.');
  }
  const chatCount = database.listPaChats(accountId).length;
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  if (database.listPaChats(accountId).length !== chatCount) throw new Error('New chat created an empty database record.');
  await page.getByRole('button', { name: 'Show chats' }).click();
  const row = page.locator('.pa-chat-row').filter({ hasText: 'Synthetic report review' });
  // Desktop pointer movement can end :hover between Playwright actions.
  // Focus keeps the button visible and still requires an actionable click.
  const options = row.getByRole('button', { name: 'Options for Synthetic report review' });
  await options.focus();
  await options.click();
  await page.getByRole('menuitem', { name: 'Rename chat' }).click();
  renameDialog = page.getByRole('dialog', { name: 'Rename chat' });
  await renameDialog.getByRole('button', { name: 'Cancel' }).click();
  await row.locator('.pa-chat-open').click();
  // Synthetic expired grant, real health IPC, real saved-client OAuth callback.
  // No public Google endpoint or real credential is used.
  await app.evaluate(async ({ safeStorage, shell }, { databasePath, accountId }) => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(databasePath);
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO pa_google_connections
      (account_id, client_id, encrypted_client_secret, encrypted_refresh_token, connected_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(accountId, 'synthetic.apps.googleusercontent.com', safeStorage.encryptString('synthetic-client').toString('base64'),
        safeStorage.encryptString('synthetic-expired').toString('base64'), now, now);
    db.prepare(`INSERT INTO pa_google_calendars(account_id, calendar_id, name, access_role, selected, updated_at)
      VALUES (?, 'synthetic-personal', 'Synthetic personal', 'owner', 1, ?)`)
      .run(accountId, now);
    db.close();
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        const body = init.body;
        const authorization = body.get('grant_type') === 'authorization_code';
        return new Response(JSON.stringify(authorization
          ? { access_token: 'synthetic-access', refresh_token: 'synthetic-renewed', expires_in: 3600 }
          : { error: 'invalid_grant' }), { status: authorization ? 200 : 400 });
      }
      if (url.startsWith('https://www.googleapis.com/calendar/v3/users/me/calendarList')) {
        return new Response(JSON.stringify({ items: [{ id: 'synthetic-personal', summary: 'Synthetic personal', accessRole: 'owner', primary: true }] }));
      }
      if (url.startsWith('https://www.googleapis.com/calendar/v3/calendars/')) {
        if (init?.method) throw new Error('Reconnect must not write Calendar events.');
        return new Response(JSON.stringify({ items: [] }));
      }
      return previousFetch(input, init);
    };
    shell.openExternal = async (url) => {
      const authorization = new URL(url);
      if (authorization.origin !== 'https://accounts.google.com') throw new Error('Unexpected OAuth target.');
      globalThis.tendoSmokeOAuthLaunches = (globalThis.tendoSmokeOAuthLaunches ?? 0) + 1;
      const callback = new URL(authorization.searchParams.get('redirect_uri'));
      callback.searchParams.set('state', authorization.searchParams.get('state'));
      callback.searchParams.set('code', 'synthetic-code');
      await new Promise((resolve, reject) => {
        process.getBuiltinModule('node:http').get(callback, (response) => {
          response.resume(); response.on('end', resolve);
        }).on('error', reject);
      });
    };
  }, { databasePath, accountId });
  await page.bringToFront();
  await page.evaluate(async (id) => { await window.tendo.checkPaGoogleHealth(id, true); }, accountId);
  const reconnect = page.getByRole('dialog', { name: 'Reconnect Google Calendar' });
  await reconnect.waitFor();
  await settleDialog();
  await page.screenshot({ path: path.join(artifacts, 'calendar-reconnect.png') });
  await reconnect.getByRole('button', { name: 'Later' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  if (await page.getByRole('dialog').count()) throw new Error('Later immediately reopened the reconnect prompt.');
  // The Windows runner exposed an overlap at 1008px. Keep the panel open
  // and exercise the actual banner button at that width on both platforms.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1008, 681));
  await page.locator('.pa-panel').waitFor({ state: 'visible' });
  await page.locator('.pa-calendar-health-banner').getByRole('button', { name: 'Reconnect Google Calendar', exact: true }).click();
  await reconnect.getByRole('button', { name: 'Reconnect Google Calendar', exact: true }).click();
  await page.getByText('Google Calendar reconnected and selected events refreshed.', { exact: true }).waitFor();
  const launches = await app.evaluate(() => globalThis.tendoSmokeOAuthLaunches);
  if (launches !== 1) throw new Error('Reconnect did not launch OAuth exactly once.');
  if (!database.listPaGoogleCalendars(accountId).find((calendar) => calendar.id === 'synthetic-personal')?.selected) {
    throw new Error('Reconnect lost the matching Calendar selection.');
  }
  if (errors.length) throw new Error(`Renderer errors: ${errors.join('; ')}`);
  console.log(`Tendo AI desktop flow passed. Screenshots: ${artifacts}`);
} catch (error) {
  if (page) {
    await page.screenshot({ path: path.join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
    console.log(`Failure screenshot: ${path.join(artifacts, 'failure.png')}`);
  }
  throw error;
} finally {
  await app.close();
  database.close();
}
