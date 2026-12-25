import { copyFile, rename } from 'node:fs/promises';
import path from 'node:path';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { VitePlugin } from '@electron-forge/plugin-vite';

const releaseBuild = process.env.TENDO_RELEASE_BUILD === 'true';
const skipMacSigning = process.env.TENDO_SKIP_MAC_SIGNING === 'true';
const electronZipDir = process.env.TENDO_ELECTRON_ZIP_DIR;
const useStockWindowsLauncher = process.env.TENDO_WINDOWS_STOCK_LAUNCHER === 'true';
const stockWindowsLauncher = 'electron.exe.original';
const windowsIcon = path.resolve(process.cwd(), 'assets/tendo-app-icon.ico');
const macIcon = path.resolve(process.cwd(), 'assets/tendo-app-icon.icns');

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    // Let the Vite plugin restrict the package to built .vite files. Overriding
    // its filter would also bundle local .env files and development databases.
    appCopyright: 'Copyright (c) 2026 zwahoc',
    appBundleId: 'com.zwahoc.tendo',
    executableName: 'Tendo',
    icon: process.platform === 'win32' ? windowsIcon : macIcon,
    extraResource: [
      ...(releaseBuild ? [
        path.resolve('.artifacts/THIRD-PARTY-NOTICES.txt'),
        path.resolve('node_modules/electron/LICENSE'),
      ] : []),
      path.resolve(process.cwd(), 'assets'),
      path.resolve(process.cwd(), 'supabase', 'migrations'),
    ],
    electronZipDir,
    // On affected Windows builds, changing the Electron executable can crash
    // its sandboxed renderer. Keep the binary from Packager's selected archive.
    afterExtract: [async ({ buildPath, platform }) => {
      if (platform !== 'win32' || !useStockWindowsLauncher) return;
      await copyFile(path.join(buildPath, 'electron.exe'), path.join(buildPath, stockWindowsLauncher));
    }],
    afterComplete: [async ({ buildPath, platform }) => {
      if (platform !== 'win32' || !useStockWindowsLauncher) return;
      await rename(path.join(buildPath, stockWindowsLauncher), path.join(buildPath, 'Tendo.exe'));
    }],
    osxSign: releaseBuild ? {
      identity: '-',
      identityValidation: false,
      continueOnError: false,
      preAutoEntitlements: false,
      preEmbedProvisioningProfile: false,
      optionsForFile: () => ({ timestamp: 'none', hardenedRuntime: false }),
    } : skipMacSigning ? undefined : {
      identity: process.env.TENDO_MAC_SIGNING_IDENTITY ?? 'Apple Development',
    },
  },
  rebuildConfig: {},
  makers: [
    new MakerZIP({}, ['darwin']),
    new MakerSquirrel({
      name: 'tendo',
      exe: 'Tendo.exe',
      setupIcon: windowsIcon,
      setupExe: 'Tendo-Setup.exe',
      noMsi: true,
    }),
  ],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: 'src/main/main.ts',
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: 'src/preload/preload.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
      ],
    }),
  ],
};

export default config;
