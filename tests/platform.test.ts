// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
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
  windowsUpdateExecutable,
} from '../src/main/platform';

describe('window chrome policy', () => {
  it('keeps the application menu on macOS and hides it on Windows', () => {
    expect(shouldHideApplicationMenu('darwin')).toBe(false);
    expect(shouldHideApplicationMenu('win32')).toBe(true);
  });
});

describe('desktop platform configuration', () => {
  it('preserves the macOS login item, settings URL, and template tray asset', () => {
    expect(loginItemConfiguration('darwin', '/Applications/Tendo.app/Contents/MacOS/Tendo'))
      .toEqual({ openAtLogin: true, openAsHidden: true });
    expect(notificationSettingsUrl('darwin'))
      .toBe('x-apple.systempreferences:com.apple.Notifications-Settings.extension');
    expect(notificationPlatformName('darwin')).toBe('macOS');
    expect(notificationDeviceName('darwin')).toBe('Mac');
    expect(trayAssetName('darwin')).toBe('TendoTrayTemplate.png');
  });

  it.each([
    ['--squirrel-install', '--createShortcut'],
    ['--squirrel-updated', '--createShortcut'],
    ['--squirrel-uninstall', '--removeShortcut'],
  ])('finishes %s shortcut work outside the version directory', (command, action) => {
    const execute = vi.fn();
    runSquirrelShortcut(command, 'C:\\Local Data\\tendo\\app-0.1.0\\Tendo.exe', execute);
    expect(execute).toHaveBeenCalledExactlyOnceWith('C:\\Local Data\\tendo\\Update.exe', [action + '=Tendo.exe'], {
      cwd: 'C:\\Local Data\\tendo', windowsHide: true, stdio: 'ignore', timeout: 8000,
    });
  });

  it('uses an explicit background argument and Windows notification identity', () => {
    expect(loginItemConfiguration('win32', 'C:\\Users\\Student\\AppData\\Local\\tendo\\app-0.1.0\\Tendo.exe')).toEqual({
      openAtLogin: true,
      path: 'C:\\Users\\Student\\AppData\\Local\\tendo\\Update.exe',
      args: ['--processStart', 'Tendo.exe', '--process-start-args', BACKGROUND_LAUNCH_ARGUMENT],
    });
    expect(notificationSettingsUrl('win32')).toBe('ms-settings:notifications');
    expect(notificationPlatformName('win32')).toBe('Windows');
    expect(notificationDeviceName('win32')).toBe('PC');
    expect(trayAssetName('win32')).toBe('tendo-app-icon.png');
    expect(WINDOWS_APP_USER_MODEL_ID).toBe('com.squirrel.tendo.Tendo');
    expect(RELEASE_WINDOWS_APP_USER_MODEL_ID).toBe('com.zwahoc.tendo');
    expect(PREVIEW_WINDOWS_APP_USER_MODEL_ID).toBe('com.zwahoc.tendo.preview');
    expect(windowsUpdateExecutable('C:\\Users\\Student\\AppData\\Local\\tendo\\app-0.1.0\\Tendo.exe'))
      .toBe('C:\\Users\\Student\\AppData\\Local\\tendo\\Update.exe');
    expect(isSquirrelUninstall('win32', '--squirrel-uninstall')).toBe(true);
    expect(isSquirrelUninstall('darwin', '--squirrel-uninstall')).toBe(false);
  });
});
