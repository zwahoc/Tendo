import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { _electron as playwrightElectron } from 'playwright';

const root = process.cwd();
const packagedDirectory = path.join(root, 'out', `Tendo-${process.platform}-${process.arch}`);
const executable = process.env.TENDO_SMOKE_EXECUTABLE ?? (process.platform === 'darwin'
  ? path.join(packagedDirectory, 'Tendo.app', 'Contents', 'MacOS', 'Tendo')
  : path.join(packagedDirectory, 'Tendo.exe'));
const temporaryRoot = path.join(root, '.tendo-dev');

if (!existsSync(executable)) {
  throw new Error(`Packaged Electron app is missing: ${executable}. Run npm run package first.`);
}

await mkdir(temporaryRoot, { recursive: true });
const testDirectory = await mkdtemp(path.join(temporaryRoot, 'cloud-smoke-'));
const electronApp = await playwrightElectron.launch({
  executablePath: executable,
  args: [`--user-data-dir=${path.join(testDirectory, 'electron-user-data')}`],
  env: {
    ...process.env,
    TENDO_DATA_DIR: path.join(testDirectory, 'data'),
    TENDO_DISABLE_LOGIN_ITEM: 'true',
  },
});

try {
  const window = await electronApp.firstWindow();
  await window.getByRole('button', { name: /continue with tendo cloud/i }).click();
  const dialog = window.getByRole('dialog', { name: 'Tendo Cloud' });
  await dialog.getByText('Supabase PostgreSQL Database ready').waitFor({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Close' }).click();
  console.log('Packaged Cloud configuration smoke test passed: project reachable and schema ready.');
} finally {
  await electronApp.close();
  await rm(testDirectory, { recursive: true, force: true });
}
