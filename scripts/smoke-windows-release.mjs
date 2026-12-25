import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'win32' || process.arch !== 'x64' || !process.env.LOCALAPPDATA || !process.env.APPDATA) {
  throw new Error('Run this installer check on a disposable Windows x64 user account.');
}

const profile = process.env.TENDO_RELEASE_PROFILE || 'preview';
if (!['preview', 'configured'].includes(profile)) throw new Error('Unexpected Windows build profile.');
const preview = profile === 'preview';
const name = preview ? 'TendoPreview' : 'TendoDesktop';
const title = preview ? 'Tendo Preview' : 'Tendo';
const setup = path.resolve('out/make/windows-release/Tendo-Setup.exe');
const directory = path.join(process.env.LOCALAPPDATA, 'Programs', name);
const exe = path.join(directory, 'Tendo.exe');
const uninstall = path.join(directory, 'unins000.exe');
const shortcut = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', title + '.lnk');
const base = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion';
const uninstallKey = base + '\\Uninstall\\' + name + '_is1';
const runKey = base + '\\Run';
const flags = ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'];

function registryValue(key, value) {
  try {
    return execFileSync('reg.exe', ['query', key, '/v', value, '/reg:64'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
  } catch (error) {
    if (error.status === 1) return null;
    throw error;
  }
}

if (!existsSync(setup)) throw new Error('Missing Windows release installer.');
if ([directory, shortcut].some(existsSync) || registryValue(uninstallKey, 'UninstallString') || registryValue(runKey, name)) {
  throw new Error('Existing Tendo files or registration found. Use a clean test account.');
}

const execute = (file, args) => execFileSync(file, args, { stdio: 'inherit', timeout: 180_000, windowsHide: true });
execute(setup, [...flags, '/TASKS=startup']);
try {
  if (![exe, uninstall, shortcut].every(existsSync)) throw new Error('Incomplete installation or missing Start menu shortcut.');
  if (!registryValue(uninstallKey, 'UninstallString')?.toLowerCase().includes(uninstall.toLowerCase())) {
    throw new Error('Missing installed-app registration.');
  }
  // Compare the installed payload to the package already inspected before compilation.
  for (const file of ['Tendo.exe', 'resources/app.asar']) {
    if (!readFileSync(path.join(directory, file)).equals(readFileSync(path.resolve('out/Tendo-win32-x64', file)))) {
      throw new Error('Installed files differ from the verified package.');
    }
  }
  console.log('Verified installed payload, Start menu shortcut and installed-app registration.');
  execFileSync(process.execPath, ['scripts/smoke-electron.mjs'], {
    env: { ...process.env, TENDO_SMOKE_EXECUTABLE: exe, TENDO_SMOKE_VALIDATE_LOGIN_ITEM: 'true' },
    stdio: 'inherit', timeout: 180_000,
  });
  const login = registryValue(runKey, name);
  if (!login?.toLowerCase().includes(exe.toLowerCase()) || !login.includes('--tendo-background')) {
    throw new Error('Launch-at-login registration is missing or incorrect.');
  }
} finally {
  execute(uninstall, flags);
}
const deadline = Date.now() + 30_000;
while (existsSync(directory) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 250));
if ([directory, exe, shortcut].some(existsSync) || registryValue(runKey, name) || registryValue(uninstallKey, 'UninstallString')) {
  throw new Error('Uninstall left a program directory, shortcut or Windows registration behind.');
}
console.log('Windows release installer smoke test passed: install, startup registration, installed app, full program-directory removal and registration cleanup.');
