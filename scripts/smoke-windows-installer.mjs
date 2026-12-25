import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'win32') {
  throw new Error('The Squirrel installer smoke test must run on Windows.');
}

const root = process.cwd();
const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const setup = path.join(root, 'out', 'make', 'squirrel.windows', 'x64', 'Tendo-Setup.exe');
const installRoot = path.join(process.env.LOCALAPPDATA ?? '', 'tendo');
const installedExecutable = path.join(installRoot, `app-${packageJson.version}`, 'Tendo.exe');
const updateExecutable = path.join(installRoot, 'Update.exe');

if (!existsSync(setup)) throw new Error(`Windows installer is missing: ${setup}. Run npm run make first.`);

const existingInstalledExecutable = existsSync(installRoot)
  && readdirSync(installRoot, { withFileTypes: true }).some((entry) =>
    entry.isDirectory()
      && entry.name.startsWith('app-')
      && existsSync(path.join(installRoot, entry.name, 'Tendo.exe')),
  );
if (existingInstalledExecutable) {
  throw new Error(`A Tendo installation already exists at ${installRoot}. Uninstall it before running the installer smoke test.`);
}

function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code) => code === 0
      ? resolve()
      : reject(new Error(`${path.basename(command)} exited with code ${code}.`)));
  });
}

function capture(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, windowsHide: true });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code, output }));
  });
}

async function windowsRunEntries() {
  return capture('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run']);
}

function hasTendoLoginItem(output) {
  return output
    .split(/\r?\n/)
    .some((line) => /com\.squirrel\.tendo\.Tendo\s+REG_SZ\s+/i.test(line));
}

async function hasUninstallEntry() {
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\tendo';
  const result = await capture('reg.exe', ['query', key, '/v', 'UninstallString']);
  if (result.code === 1) return false;
  if (result.code !== 0 || !result.output.toLowerCase().includes(updateExecutable.toLowerCase())) {
    throw new Error('Cannot verify the Tendo uninstaller registration.');
  }
  return true;
}

async function waitForInstalledProcesses() {
  // Windows may retain open files after the last Electron process exits.
  // Require a quiet interval before asking the installer to remove the app.
  // Open existing files read-only. Never kill helpers or remove files here.
  const result = await capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = "Stop"
    $root = Join-Path $env:LOCALAPPDATA 'tendo'
    $app = Join-Path $root 'app-${packageJson.version}'
    $files = @((Join-Path $app 'Tendo.exe'), (Join-Path $app 'resources\\app.asar'), (Join-Path $root 'Update.exe'))
    $deadline = (Get-Date).AddSeconds(30)
    $quiet = 0
    do {
      $active = @(Get-Process -Name Tendo,Update -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) })
      if ($active.Count -eq 0) {
        try {
          foreach ($file in $files) {
            if (Test-Path -LiteralPath $file) {
              [IO.File]::Open($file, 'Open', 'Read', 'None').Dispose()
            }
          }
          $quiet++
          if ($quiet -ge 5) { exit 0 }
        } catch [IO.IOException] { $quiet = 0 }
      } else { $quiet = 0 }
      Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)
    exit 1
  `]);
  if (result.code !== 0) throw new Error('Tendo processes or file locks remained before uninstall.');
}

async function waitForPath(target, expected, timeoutMs = 30_000) {
  const startedAt = Date.now();
  while (existsSync(target) !== expected) {
    if (Date.now() - startedAt > timeoutMs) {
      if (!expected) {
        console.error('Uninstall state', {
          uninstallEntryPresent: await hasUninstallEntry(),
          remainingVersionFiles: readdirSync(path.dirname(installedExecutable)).length,
          markedRemoved: existsSync(path.join(installRoot, '.dead')),
          updaterPresent: existsSync(updateExecutable),
          loginEntryPresent: hasTendoLoginItem((await windowsRunEntries()).output),
        });
      }
      throw new Error(`${target} did not become ${expected ? 'available' : 'unavailable'} within ${timeoutMs}ms.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

try {
  await run(setup, ['--silent']);
  await waitForPath(installedExecutable, true);
  if (!await hasUninstallEntry()) throw new Error('Tendo is missing from Windows installed apps.');
  await run(process.execPath, [path.join(root, 'scripts', 'smoke-electron.mjs')], {
    ...process.env,
    TENDO_SMOKE_EXECUTABLE: installedExecutable,
    TENDO_SMOKE_VALIDATE_LOGIN_ITEM: 'true',
  });
  const loginItem = await windowsRunEntries();
  if (loginItem.code !== 0
    || !hasTendoLoginItem(loginItem.output)
    || !loginItem.output.includes(updateExecutable)
    || !loginItem.output.includes('--tendo-background')) {
    throw new Error(`Windows launch-at-login entry is missing or incorrect.`);
  }
} finally {
  if (existsSync(updateExecutable)) {
    await waitForInstalledProcesses();
    console.log('Installed processes exited. Checking Squirrel uninstall.');
    await run(updateExecutable, ['--uninstall', '-s']);
    await waitForPath(installedExecutable, false);
  }
}

if (await hasUninstallEntry()) throw new Error('Tendo is still registered in Windows installed apps.');
const remainingLoginItem = await windowsRunEntries();
if (remainingLoginItem.code !== 0 || hasTendoLoginItem(remainingLoginItem.output)) {
  throw new Error(`Windows launch-at-login entry remained after uninstall.`);
}

console.log('Windows Squirrel installer smoke test passed: install → packaged app flow → uninstall.');
