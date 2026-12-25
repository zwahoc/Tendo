import path from 'node:path';

export const WINDOWS_APP_USER_MODEL_ID = 'com.squirrel.tendo.Tendo';
export const RELEASE_WINDOWS_APP_USER_MODEL_ID = 'com.zwahoc.tendo';
export const PREVIEW_WINDOWS_APP_USER_MODEL_ID = 'com.zwahoc.tendo.preview';

export function shouldHideApplicationMenu(platform: NodeJS.Platform): boolean {
  return platform === 'win32';
}
export const BACKGROUND_LAUNCH_ARGUMENT = '--tendo-background';

export interface LoginItemConfiguration {
  openAtLogin: boolean;
  openAsHidden?: boolean;
  path?: string;
  args?: string[];
}

export function loginItemConfiguration(
  platform: NodeJS.Platform,
  executablePath: string,
): LoginItemConfiguration {
  if (platform === 'win32') {
    const windowsPath = path.win32;
    const executableName = windowsPath.basename(executablePath);
    const updateExecutable = windowsPath.resolve(windowsPath.dirname(executablePath), '..', 'Update.exe');
    return {
      openAtLogin: true,
      path: updateExecutable,
      args: [
        '--processStart',
        executableName,
        '--process-start-args',
        BACKGROUND_LAUNCH_ARGUMENT,
      ],
    };
  }
  return { openAtLogin: true, openAsHidden: true };
}

export function windowsUpdateExecutable(executablePath: string): string {
  return path.win32.resolve(path.win32.dirname(executablePath), '..', 'Update.exe');
}

export function runSquirrelShortcut(
  command: string,
  executablePath: string,
  execute: (file: string, args: string[], options: { windowsHide: true; stdio: 'ignore'; timeout: number; cwd: string }) => void,
): void {
  const update = windowsUpdateExecutable(executablePath);
  const action = command === '--squirrel-uninstall' ? '--removeShortcut' : '--createShortcut';
  // Complete the operation within Squirrel's hook deadline. Use the updater
  // directory so the version being removed is never the helper's working directory.
  execute(update, [`${action}=${path.win32.basename(executablePath)}`], {
    cwd: path.win32.dirname(update), windowsHide: true, stdio: 'ignore', timeout: 8000,
  });
}

export function isSquirrelUninstall(platform: NodeJS.Platform, argument: string | undefined): boolean {
  return platform === 'win32' && argument === '--squirrel-uninstall';
}

export function notificationSettingsUrl(platform: NodeJS.Platform): string {
  return platform === 'darwin'
    ? 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
    : 'ms-settings:notifications';
}

export function notificationPlatformName(platform: NodeJS.Platform): string {
  return platform === 'darwin' ? 'macOS' : 'Windows';
}

export function notificationDeviceName(platform: NodeJS.Platform): string {
  return platform === 'darwin' ? 'Mac' : 'PC';
}

export function trayAssetName(platform: NodeJS.Platform): string {
  return platform === 'darwin' ? 'TendoTrayTemplate.png' : 'tendo-app-icon.png';
}
