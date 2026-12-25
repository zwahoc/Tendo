import './check-node-version.mjs';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { api } from '@electron-forge/core';
import { checkResources, checksum, notices, releaseEnvironment, releaseName } from './release-utils.mjs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const name = releaseName(version, process.platform, process.arch);
const mac = process.platform === 'darwin';
const output = path.resolve('out/release');
const bundle = path.resolve('out', `Tendo-${process.platform}-${process.arch}`);
const scratch = mkdtempSync(path.join(tmpdir(), 'tendo-release-'));
const run = (file, args, env = process.env) => execFileSync(file, args, { stdio: 'inherit', env });
const checkSignature = app => {
  run('codesign', ['--verify', '--deep', '--strict', app]);
  const id = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print:CFBundleIdentifier', path.join(app, 'Contents/Info.plist')], { encoding: 'utf8' });
  if (id.trim() !== 'com.zwahoc.tendo') throw new Error('Unexpected bundle identifier.');
  run('lipo', [path.join(app, 'Contents/MacOS/Tendo'), '-verify_arch', 'arm64']);
};

function smoke(executable) {
  const env = { ...process.env, TENDO_SMOKE_EXECUTABLE: executable, TENDO_AI_SMOKE_EXECUTABLE: executable,
    TENDO_SMOKE_WINDOW_HEIGHT: '720', TENDO_SMOKE_VALIDATE_LOGIN_ITEM: 'false' };
  run(process.execPath, ['scripts/smoke-electron.mjs'], env);
  run(process.execPath, ['scripts/smoke-tendo-ai.mjs'], env);
}

function macDownload(file) {
  const source = path.join(bundle, 'Tendo.app');
  const contents = path.join(scratch, 'contents');
  const mount = path.join(scratch, 'mounted');
  mkdirSync(contents);
  checkSignature(source);
  copyFileSync(path.join(bundle, 'LICENSES.chromium.html'), path.join(contents, 'LICENSES.chromium.html'));
  run('ditto', [source, path.join(contents, 'Tendo.app')]);
  symlinkSync('/Applications', path.join(contents, 'Applications'));
  run('hdiutil', ['create', '-quiet', '-volname', 'Tendo', '-srcfolder', contents, '-format', 'UDZO', '-fs', 'HFS+', file]);
  run('hdiutil', ['verify', '-quiet', file]);
  run('hdiutil', ['attach', '-quiet', '-readonly', '-nobrowse', '-mountpoint', mount, file]);
  const installed = path.join(scratch, 'Tendo.app');
  try {
    run('ditto', [path.join(mount, 'Tendo.app'), installed]);
  } finally {
    run('hdiutil', ['detach', '-quiet', mount]);
  }
  checkSignature(installed);
  smoke(path.join(installed, 'Contents/MacOS/Tendo'));
}

async function build() {
  // Forge resolves config in this process. Shell variables alone must never
  // select a configured build without the dedicated profile.
  process.env = releaseEnvironment(process.env);
  console.log(`Building ${name} (${process.env.TENDO_RELEASE_PROFILE})`);
  mkdirSync('.artifacts', { recursive: true });
  writeFileSync('.artifacts/THIRD-PARTY-NOTICES.txt', notices());
  await api.package({ dir: process.cwd(), interactive: true });
  const resources = path.join(bundle, mac ? 'Tendo.app/Contents/Resources' : 'resources');
  checkResources(resources, version, process.env.TENDO_DISTRIBUTABLE_REQUEST_KEY);
  delete process.env.TENDO_DISTRIBUTABLE_REQUEST_KEY;

  const staged = path.join(scratch, name);
  if (mac) {
    macDownload(staged);
  } else {
    smoke(path.join(bundle, 'Tendo.exe'));
    const compiler = process.env.ISCC_PATH || path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Inno Setup 6', 'ISCC.exe');
    run(existsSync(compiler) ? compiler : 'ISCC.exe', [
      '/Qp', `/DTendoVersion=${version}`, `/DTendoProfile=${process.env.TENDO_RELEASE_PROFILE}`, 'scripts/windows-release.iss',
    ]);
    const setup = path.resolve('out/make/windows-release/Tendo-Setup.exe');
    if (process.env.TENDO_TEST_INSTALLER === 'true') {
      run(process.execPath, ['scripts/smoke-windows-release.mjs']);
    }
    copyFileSync(setup, staged);
  }
  mkdirSync(output, { recursive: true });
  const target = path.join(output, name);
  copyFileSync(staged, target);
  writeFileSync(target + '.sha256', checksum(target));
  console.log(`Verified download and SHA-256 checksum in ${output}`);
}

try {
  await build();
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
