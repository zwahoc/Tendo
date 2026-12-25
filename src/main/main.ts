import { existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { hostname } from 'node:os';
import { app, BrowserWindow, dialog, Menu, nativeImage, Notification, powerMonitor, session, shell, Tray } from 'electron';
import { config as loadEnvironment } from 'dotenv';
import { registerIpcHandlers, removeIpcHandlers } from './ipc';
import { TarumtClient } from './integrations/tarumt/client';
import { ElectronCredentialCipher } from './persistence/credential-cipher';
import { DatabaseService } from './persistence/database';
import { TendoService } from './services/tendo-service';
import { ReminderService } from './services/reminder-service';
import { CloudService } from './services/cloud-service';
import { PaCredentials } from './services/pa-credentials';
import { PaService } from './services/pa-service';
import { PaGoogleCalendarService } from './services/pa-google-calendar';
import { PaCalendarActions } from './services/pa-calendar-actions';
import { PaBriefScheduler } from './services/pa-brief-scheduler';
import { PaFollowUpScheduler } from './services/pa-followup-scheduler';
import { IPC_CHANNELS, type NotificationNavigation } from '../shared/contracts';
import {
  BACKGROUND_LAUNCH_ARGUMENT,
  RELEASE_WINDOWS_APP_USER_MODEL_ID,
  PREVIEW_WINDOWS_APP_USER_MODEL_ID,
  WINDOWS_APP_USER_MODEL_ID,
  loginItemConfiguration,
  isSquirrelUninstall,
  runSquirrelShortcut,
  notificationDeviceName,
  notificationPlatformName,
  notificationSettingsUrl,
  shouldHideApplicationMenu,
  trayAssetName,
} from './platform';

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;
declare const __TENDO_RELEASE_BUILD__: boolean;
declare const __TENDO_EMBEDDED_SIGNING_KEY__: string;

let mainWindow: BrowserWindow | null = null;
let database: DatabaseService | null = null;
let reminders: ReminderService | null = null;
let briefs: PaBriefScheduler | null = null;
let followUps: PaFollowUpScheduler | null = null;
let cloud: CloudService | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let rendererReady = false;
let pendingNavigation: NotificationNavigation | null = null;
const testNotifications = new Set<Notification>();
const MACOS_TRAY_GUID = '8c5a9db6-1b18-4a74-9b90-a6f31e9081df';

function removeWindowsLoginItem(): void {
  try {
    execFileSync('reg.exe', [
      'delete',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
      '/v',
      WINDOWS_APP_USER_MODEL_ID,
      '/f',
    ], { windowsHide: true, stdio: 'ignore' });
  } catch {
    // Missing values already represent the desired uninstall state.
  }
}

function handleSquirrelStartup(): boolean {
  if (process.platform !== 'win32' || __TENDO_RELEASE_BUILD__) return false;
  const command = process.argv[1];
  if (!command?.startsWith('--squirrel-')) return false;

  if (isSquirrelUninstall(process.platform, command)) removeWindowsLoginItem();
  if (command === '--squirrel-obsolete') return true;

  // Squirrel waits for this hook before removing the version directory.
  // A detached shortcut helper can still have files open when cleanup starts.
  try {
    runSquirrelShortcut(command, process.execPath, execFileSync);
  } catch {
    // Do not leave a blocking Electron error dialog in an unattended install.
    console.error('Tendo could not update its Windows shortcuts.');
    process.exit(1);
  }
  return true;
}

if (handleSquirrelStartup()) process.exit(0);

// Downloadable previews should never open an existing academic workspace.
const preview = __TENDO_RELEASE_BUILD__ && !__TENDO_EMBEDDED_SIGNING_KEY__;
if (preview) {
  const previewDirectory = path.join(app.getPath('userData'), 'preview');
  mkdirSync(previewDirectory, { recursive: true });
  app.setPath('userData', previewDirectory);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

app.on('second-instance', () => {
  openMainWindow();
});

function databasePath(): string {
  if (process.env.TENDO_DATA_DIR) {
    mkdirSync(process.env.TENDO_DATA_DIR, { recursive: true });
    return path.join(process.env.TENDO_DATA_DIR, 'tendo.sqlite');
  }
  if (app.isPackaged) return path.join(app.getPath('userData'), 'tendo.sqlite');

  const developmentDirectory = path.join(process.cwd(), '.tendo-dev');
  mkdirSync(developmentDirectory, { recursive: true });
  return path.join(developmentDirectory, 'tendo.sqlite');
}

function shouldLaunchSilently(): boolean {
  if (process.argv.includes(BACKGROUND_LAUNCH_ARGUMENT)) return true;
  if (!app.isPackaged || process.env.TENDO_DISABLE_LOGIN_ITEM === 'true') return false;
  const settings = app.getLoginItemSettings();
  return settings.wasOpenedAtLogin || settings.wasOpenedAsHidden;
}

function openMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(true);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function navigateFromNotification(target: NotificationNavigation): void {
  if (database?.getSelectedAccountId() !== target.accountId) return;
  pendingNavigation = target;
  openMainWindow();
  if (mainWindow && rendererReady) {
    mainWindow.webContents.send(IPC_CHANNELS.notificationNavigation, target);
  }
}

function consumeNotificationNavigation(): NotificationNavigation | null {
  const target = pendingNavigation;
  pendingNavigation = null;
  return target;
}

function bundledAsset(name: string): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'assets', name)
    : path.join(app.getAppPath(), 'assets', name);
}

function cloudMigrationDirectory(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'migrations')
    : path.join(app.getAppPath(), 'supabase', 'migrations');
}

function trayImage() {
  const image = nativeImage.createFromPath(bundledAsset(trayAssetName(process.platform)));
  if (image.isEmpty()) throw new Error('The bundled Tendo tray icon could not be loaded.');
  if (process.platform === 'darwin') {
    image.setTemplateImage(true);
    return image;
  }
  return image.resize({ width: 16, height: 16, quality: 'best' });
}

function appIconImage() {
  return nativeImage.createFromPath(bundledAsset('tendo-app-icon.png'));
}

function openNotificationSettings(): void {
  void shell.openExternal(notificationSettingsUrl(process.platform));
}

function showNotificationFailure(error: string): void {
  const platformName = notificationPlatformName(process.platform);
  const settingsName = process.platform === 'darwin' ? 'System Settings' : 'Windows Settings';
  void dialog.showMessageBox({
    type: 'warning',
    title: 'Tendo notification failed',
    message: `${platformName} did not show the Tendo notification.`,
    detail: `${error}\n\nMake sure Tendo is allowed under ${settingsName} notifications.`,
    buttons: ['Open Notification Settings', 'Close'],
    defaultId: 0,
    cancelId: 1,
  }).then(({ response }) => {
    if (response === 0) openNotificationSettings();
  });
}

function sendTestNotification(): void {
  if (!Notification.isSupported()) {
    showNotificationFailure('Native notifications are not supported in this Tendo build.');
    return;
  }

  const notification = new Notification({
    title: 'Tendo notifications are working',
    body: `Attendance and deadline reminders can now reach this ${notificationDeviceName(process.platform)}.`,
  });
  testNotifications.add(notification);
  notification.once('click', openMainWindow);
  notification.once('failed', (_event, error) => {
    testNotifications.delete(notification);
    showNotificationFailure(error);
  });
  notification.once('close', () => testNotifications.delete(notification));
  notification.show();
}

function createTray(): void {
  const image = trayImage();
  tray = process.platform === 'darwin'
    ? new Tray(image, MACOS_TRAY_GUID)
    : new Tray(image);
  tray.setToolTip('Tendo');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Tendo', click: openMainWindow },
    { type: 'separator' },
    {
      label: 'Send Test Notification',
      visible: process.platform === 'darwin' || process.platform === 'win32',
      click: sendTestNotification,
    },
    {
      label: 'Notification Settings…',
      visible: process.platform === 'darwin' || process.platform === 'win32',
      click: openNotificationSettings,
    },
    { type: 'separator' },
    { label: 'Quit Tendo', accelerator: 'CommandOrControl+Q', click: () => app.quit() },
  ]));
  tray.on('click', openMainWindow);
}

function configureLaunchAtLogin(): void {
  if (!app.isPackaged || process.env.TENDO_DISABLE_LOGIN_ITEM === 'true') return;
  const settings = loginItemConfiguration(process.platform, process.execPath);
  if (process.platform === 'win32' && settings.path && !existsSync(settings.path)) return;
  app.setLoginItemSettings(settings);
}

function createWindow(showWhenReady = true): void {
  rendererReady = false;
  mainWindow = new BrowserWindow({
    width: 1260,
    height: 820,
    minWidth: 940,
    minHeight: 660,
    backgroundColor: '#f9fff9',
    title: 'Tendo',
    icon: appIconImage(),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (showWhenReady) openMainWindow();
  });
  mainWindow.webContents.once('did-finish-load', () => {
    rendererReady = true;
  });
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow?.hide();
  });
  mainWindow.on('closed', () => {
    rendererReady = false;
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const currentUrl = mainWindow?.webContents.getURL();
    if (currentUrl && new URL(targetUrl).origin !== new URL(currentUrl).origin) event.preventDefault();
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }
}

app.whenReady().then(() => {
  if (!__TENDO_RELEASE_BUILD__) loadEnvironment({ path: path.join(process.cwd(), '.env.local'), quiet: true });

  if (shouldHideApplicationMenu(process.platform)) Menu.setApplicationMenu(null);

  const signingKey =
    process.env.TARUMT_REQUEST_SIGNING_KEY || __TENDO_EMBEDDED_SIGNING_KEY__ || '';
  const localDatabase = databasePath();
  database = new DatabaseService(localDatabase);
  if (process.platform === 'win32') {
    const releaseId = preview ? PREVIEW_WINDOWS_APP_USER_MODEL_ID : RELEASE_WINDOWS_APP_USER_MODEL_ID;
    app.setAppUserModelId(__TENDO_RELEASE_BUILD__ ? releaseId : WINDOWS_APP_USER_MODEL_ID);
  }
  if (process.platform === 'darwin') app.dock?.setIcon(appIconImage());
  const client = new TarumtClient({
    signingKey,
    allowInsecureTls: process.env.TARUMT_ALLOW_INSECURE_TLS === 'true',
  });
  const cipher = new ElectronCredentialCipher();
  const service = new TendoService(database, cipher, client);
  const queuePaChanges = (accountId: string) => cloud?.queueLocalChanges(accountId);
  let pa!: PaService;
  const calendar = new PaGoogleCalendarService(database, cipher, async (url) => { await shell.openExternal(url); }, undefined, undefined,
    (accountId) => { pa?.captureChanges(accountId); queuePaChanges(accountId); },
    (accountId) => mainWindow?.webContents.send(IPC_CHANNELS.paGoogleHealthChanged, accountId));
  const checkCalendarHealth = () => {
    const accountId = database?.getSelectedAccountId();
    if (accountId) void calendar.checkHealth(accountId).catch(() => {});
  };
  const paCredentials = new PaCredentials(database, cipher);
  const calendarActions = new PaCalendarActions(database, calendar, queuePaChanges, paCredentials);
  pa = new PaService(database, paCredentials, undefined, queuePaChanges, calendar, calendarActions,
    undefined, undefined, service);
  pa.onChatChange((accountId) => mainWindow?.webContents.send(IPC_CHANNELS.paChatsChanged, accountId));
  cloud = new CloudService(database, cipher, {
    restoreOnly: existsSync(path.join(path.dirname(localDatabase), 'cloud-restore-only.lock')),
    projectUrl: process.env.TENDO_SUPABASE_URL,
    publishableKey: process.env.TENDO_SUPABASE_PUBLISHABLE_KEY,
    migrationDirectory: cloudMigrationDirectory(),
    platform: process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'web',
    deviceLabel: hostname(),
  });
  cloud.onDataChanged((accountId) => {
    pa.captureChanges(accountId);
    mainWindow?.webContents.send(IPC_CHANNELS.cloudDataChanged, accountId);
    void followUps?.scanNow();
  });
  cloud.onLocalReset(() => {
    reminders?.accountChanged();
    mainWindow?.webContents.send(IPC_CHANNELS.cloudReset);
  });
  service.onLocalDataChanged((accountId) => {
    pa.captureChanges(accountId);
    cloud?.queueLocalChanges(accountId);
  });
  for (const account of database.listAccounts()) pa.captureChanges(account.id);
  service.onExamChange((accountId, kind, observedAt, examId) => {
    reminders?.notifyExamChange(accountId, kind, observedAt, examId);
    void followUps?.scanNow();
  });
  cloud.start();
  registerIpcHandlers(service, cloud, pa, calendar, calendarActions, consumeNotificationNavigation);
  reminders = new ReminderService(database, {
    navigate: navigateFromNotification,
    refreshSelectedAccount: async (accountId) => service.refreshNotificationDataInBackground(accountId),
  });
  briefs = new PaBriefScheduler(database, pa, cloud, {
    onChanged: (accountId) => mainWindow?.webContents.send(IPC_CHANNELS.paInboxChanged, accountId),
    notify: (title, body, accountId) => {
      if (!Notification.isSupported()) return;
      const notification = new Notification({ title, body });
      testNotifications.add(notification);
      notification.once('click', () => navigateFromNotification({ screen: 'pa', action: 'pa_inbox', accountId }));
      notification.once('close', () => testNotifications.delete(notification));
      notification.show();
    },
  });
  followUps = new PaFollowUpScheduler(database, pa, cloud, {
    onChanged: (accountId) => mainWindow?.webContents.send(IPC_CHANNELS.paInboxChanged, accountId),
    notify: (title, body, accountId) => {
      if (!Notification.isSupported()) return;
      const notification = new Notification({ title, body });
      testNotifications.add(notification);
      notification.once('click', () => navigateFromNotification({ screen: 'pa', action: 'pa_inbox', accountId }));
      notification.once('close', () => testNotifications.delete(notification));
      notification.show();
    },
  });
  service.onSelectedAccountChanged(() => { reminders?.accountChanged(); briefs?.accountChanged(); followUps?.accountChanged(); calendar.profileChanged(); pa.selectedProfileChanged(); checkCalendarHealth(); });
  reminders.start();
  briefs.start();
  followUps.start();

  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  // The per-user Windows release installer owns its opt-in startup entry.
  if (!preview && !(process.platform === 'win32' && __TENDO_RELEASE_BUILD__)) configureLaunchAtLogin();
  createTray();
  createWindow(!shouldLaunchSilently());
  mainWindow?.on('focus', checkCalendarHealth);
  checkCalendarHealth();
  powerMonitor.on('resume', () => { reminders?.resumed(); briefs?.resumed(); followUps?.resumed(); checkCalendarHealth(); });

  app.on('activate', () => {
    openMainWindow();
  });
});

app.on('window-all-closed', () => {});

app.on('before-quit', () => {
  isQuitting = true;
  removeIpcHandlers();
  reminders?.stop();
  reminders = null;
  briefs?.stop();
  briefs = null;
  followUps?.stop();
  followUps = null;
  void cloud?.dispose();
  cloud = null;
  tray?.destroy();
  tray = null;
  database?.close();
  database = null;
});
