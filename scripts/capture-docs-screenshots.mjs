import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as playwrightElectron } from 'playwright';

const root = process.cwd();
const packagedDirectory = path.join(root, 'out', `Tendo-${process.platform}-${process.arch}`);
const executable = process.platform === 'darwin'
  ? path.join(packagedDirectory, 'Tendo.app', 'Contents', 'MacOS', 'Tendo')
  : path.join(packagedDirectory, 'Tendo.exe');
const output = path.join(root, 'docs', 'assets');
const electronUserDataDirectory = path.join(root, '.tendo-dev', 'docs-electron-user-data');

if (!existsSync(executable)) {
  throw new Error(`Packaged Tendo app is missing: ${executable}. Run npm run package first.`);
}

await mkdir(output, { recursive: true });
const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'tendo-docs-'));

const electronApp = await playwrightElectron.launch({
  executablePath: executable,
  args: [`--user-data-dir=${electronUserDataDirectory}`],
  env: {
    ...process.env,
    TENDO_DATA_DIR: dataDirectory,
    TENDO_DISABLE_LOGIN_ITEM: 'true',
  },
});

try {
  const window = await electronApp.firstWindow();
  await window.waitForLoadState('domcontentloaded');
  await window.setViewportSize({ width: 1440, height: 900 });
  await window.getByRole('button', { name: /preview with demo data/i }).click();
  await window.getByRole('heading', { name: /demo student/i }).waitFor();
  await window.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await window.screenshot({
    path: path.join(output, 'tendo-courses.png'),
    animations: 'disabled',
  });

  await window.getByRole('button', { name: 'Planner' }).click();
  await window.getByRole('heading', { name: 'Planner' }).waitFor();
  await window.evaluate(() => window.scrollTo(0, 0));
  await window.screenshot({
    path: path.join(output, 'tendo-planner.png'),
    animations: 'disabled',
  });

  await window.getByRole('button', { name: 'Marks' }).click();
  await window.getByRole('heading', { name: 'Marks' }).waitFor();
  await window.evaluate(() => window.scrollTo(0, 0));
  await window.screenshot({
    path: path.join(output, 'tendo-marks.png'),
    animations: 'disabled',
  });

  console.log(`Documentation screenshots written to ${path.relative(root, output)}/.`);
} finally {
  await electronApp.close();
  await rm(dataDirectory, { recursive: true, force: true });
}
