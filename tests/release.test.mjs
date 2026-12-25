// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { posix, win32 } from 'node:path';
import { asarPath, checkArchivePaths, notices, releaseEnvironment, releaseName } from '../scripts/release-utils.mjs';

const bundle = [
  '/package.json', '/.vite/build/main.cjs', '/.vite/build/preload.cjs',
  '/.vite/renderer/main_window/index.html', '/.vite/renderer/main_window/assets/index-A37_k.js',
];

describe('desktop downloads', () => {
  it('names native builds using the package version and rejects unsupported targets', () => {
    expect(releaseName('1.2.3', 'darwin', 'arm64')).toBe('Tendo-1.2.3-arm64.dmg');
    expect(releaseName('1.2.3', 'win32', 'x64')).toBe('Tendo-1.2.3-Setup.exe');
    expect(() => releaseName('1.2.3', 'darwin', 'x64')).toThrow();
    expect(() => releaseName('1.2.3', 'win32', 'arm64')).toThrow();
    expect(() => releaseName('../1.2.3', 'win32', 'x64')).toThrow();
  });

  it('never inherits personal signing configuration for preview builds', () => {
    const env = releaseEnvironment({
      TARUMT_REQUEST_SIGNING_KEY: 'local-fixture',
      TARUMT_ALLOW_INSECURE_TLS: 'true',
      TENDO_DISTRIBUTABLE_REQUEST_KEY: 'unused-fixture',
    });
    expect(env).toEqual({ TENDO_RELEASE_BUILD: 'true', TENDO_RELEASE_PROFILE: 'preview' });
  });

  it('fails closed for unknown profiles and missing distribution configuration', () => {
    const env = { TENDO_RELEASE_PROFILE: 'configured', TARUMT_REQUEST_SIGNING_KEY: 'local-fixture' };
    expect(() => releaseEnvironment(env)).toThrow(/redistribution/);
    expect(() => releaseEnvironment({ TENDO_RELEASE_PROFILE: 'other' })).toThrow();
    const configured = releaseEnvironment({ ...env, TENDO_DISTRIBUTABLE_REQUEST_KEY: 'synthetic-public' });
    expect(configured.TENDO_DISTRIBUTABLE_REQUEST_KEY).toBe('synthetic-public');
    expect(configured.TARUMT_REQUEST_SIGNING_KEY).toBeUndefined();
  });

  it('checks the main, preload and renderer paths on both platforms', () => {
    expect(asarPath('.vite/build/main.cjs', win32)).toBe('.vite\\build\\main.cjs');
    expect(asarPath('.vite/build/main.cjs', posix)).toBe('.vite/build/main.cjs');
    checkArchivePaths(bundle);
    checkArchivePaths(bundle.map(file => file.replaceAll('/', '\\')));
    expect(() => checkArchivePaths(bundle.slice(0, 3))).toThrow(/Missing/);
  });

  it.each(['/.env.local', '/.vite/build/main.cjs.map', '/.vite/renderer/main_window/assets/key.json',
    '/local-secrets/key.txt', '/backup.sqlite'])('rejects private or unexpected file %s', (file) => {
    expect(() => checkArchivePaths([...bundle, file])).toThrow(/Unexpected/);
  });

  it('includes the project and installed production dependency notices', () => {
    const text = notices();
    expect(text).toContain('Copyright (c) 2026 zwahoc');
    expect(text).toContain('react-dom ');
    expect(text).toContain('@supabase/supabase-js ');
    expect(text).toContain('dotenv ');
  });
});
