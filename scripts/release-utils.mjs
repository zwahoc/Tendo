import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { extractFile, listPackage } from '@electron/asar';

export function releaseName(version, platform, arch) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Use a three-part release version in package.json.');
  if (platform === 'darwin' && arch === 'arm64') return `Tendo-${version}-arm64.dmg`;
  if (platform === 'win32' && arch === 'x64') return `Tendo-${version}-Setup.exe`;
  throw new Error('Build natively on Apple Silicon macOS or Windows x64.');
}

// Only an explicitly distributable value can enter a configured download.
// Never fall back to a developer's private process or Vite environment.
export function releaseEnvironment(input) {
  const profile = input.TENDO_RELEASE_PROFILE ?? 'preview';
  if (!['preview', 'configured'].includes(profile)) throw new Error('Unknown release profile.');
  const env = { ...input, TENDO_RELEASE_BUILD: 'true', TENDO_RELEASE_PROFILE: profile };
  delete env.TARUMT_REQUEST_SIGNING_KEY;
  delete env.TARUMT_ALLOW_INSECURE_TLS;
  delete env.TENDO_ELECTRON_ZIP_DIR;
  delete env.TENDO_MAC_SIGNING_IDENTITY;
  delete env.TENDO_SUPABASE_URL;
  delete env.TENDO_SUPABASE_PUBLISHABLE_KEY;
  if (profile === 'preview') delete env.TENDO_DISTRIBUTABLE_REQUEST_KEY;
  if (profile === 'configured' && !env.TENDO_DISTRIBUTABLE_REQUEST_KEY?.trim()) {
    throw new Error('Configured downloads require a value approved for public redistribution.');
  }
  return env;
}

export function notices() {
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const sections = [readFileSync('LICENSE', 'utf8')];
  for (const [dir, pkg] of Object.entries(packages)) {
    if (!dir || pkg.dev) continue;
    const files = readdirSync(dir).filter(file => /^(licen[cs]e|copyrightnotice|notice)(\.(txt|md))?$/i.test(file));
    if (!files.length) throw new Error(`Check license for ${dir} before distributing.`);
    sections.push(`${dir.replace(/^node_modules\//, '')} ${pkg.version}`,
      ...files.map(file => readFileSync(path.join(dir, file), 'utf8')));
  }
  return sections.join('\n\n');
}

export function checkArchivePaths(paths) {
  const expected = ['package.json', '.vite/build/main.cjs', '.vite/build/preload.cjs', '.vite/renderer/main_window/index.html'];
  const files = paths.map(file => file.replaceAll('\\', '/').replace(/^\//, ''));
  for (const item of expected) if (!files.includes(item)) throw new Error(`Missing ${item} in app.asar`);
  for (const file of files) {
    if (expected.includes(file) || ['.vite', '.vite/build', '.vite/renderer', '.vite/renderer/main_window'].includes(file)) continue;
    if (!/^\.vite\/renderer\/main_window\/assets(?:\/[\w-]+\.(?:css|js))?$/.test(file)) {
      throw new Error('Unexpected file in release ASAR. Review the bundle before distribution.');
    }
  }
}

// ASAR uses the host path separator for archive lookups. The manifest
// and our allowlist use forward slashes on both platforms.
export function asarPath(file, paths = path) {
  return paths.normalize(file);
}

export function checkResources(resources, version, key) {
  const archive = path.join(resources, 'app.asar');
  const paths = listPackage(archive);
  checkArchivePaths(paths);
  if (key) {
    for (const item of paths) {
      const file = item.replaceAll('\\', '/').replace(/^\//, '');
      if (file !== '.vite/build/main.cjs' && /\.(?:js|cjs|css|html|json)$/.test(file)
        && extractFile(archive, asarPath(file)).includes(key)) {
        throw new Error('Distribution configuration found outside the main process.');
      }
    }
  }
  const manifest = JSON.parse(extractFile(archive, 'package.json').toString());
  if (manifest.version !== version || manifest.main !== '.vite/build/main.cjs') throw new Error('Stale application package.');
  const main = extractFile(archive, asarPath(manifest.main)).toString();
  if (key ? !main.includes(key) : !/process\.env\.TARUMT_REQUEST_SIGNING_KEY\s*\|\|\s*(?:``|""|'')/.test(main)) {
    throw new Error('Cannot verify the signing configuration of the packaged app.');
  }
  for (const folder of ['assets', 'migrations']) {
    const dir = path.join(resources, folder);
    const entries = readdirSync(dir, { withFileTypes: true });
    const source = folder === 'assets' ? folder : 'supabase/migrations';
    if (entries.length !== readdirSync(source).length) throw new Error(`Incomplete release ${folder}.`);
    if (!entries.length || entries.some(item => !item.isFile() || !(folder === 'assets'
      ? /^(?:TendoTrayTemplate(?:@2x)?|tendo-app-icon)\.(?:icns|ico|svg|png)$/
      : /^\d{14}_[a-z0-9_]+\.sql$/).test(item.name)
      || !readFileSync(path.join(dir, item.name)).equals(readFileSync(path.join(source, item.name))))) {
      throw new Error(`Unexpected content in release ${folder}.`);
    }
  }
  if (readFileSync(path.join(resources, 'THIRD-PARTY-NOTICES.txt'), 'utf8') !== notices()) {
    throw new Error('Incorrect license notices.');
  }
}

export function checksum(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + path.basename(file) + '\n';
}
