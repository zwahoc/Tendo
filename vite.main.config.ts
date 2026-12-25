import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Downloads are built without inheriting any local TARUMT configuration.
  const release = process.env.TENDO_RELEASE_BUILD === 'true';
  const signingKey = release
    ? (process.env.TENDO_RELEASE_PROFILE === 'configured' ? process.env.TENDO_DISTRIBUTABLE_REQUEST_KEY ?? '' : '')
    : loadEnv(mode, process.cwd(), '').TARUMT_REQUEST_SIGNING_KEY ?? '';

  return {
    build: {
      sourcemap: !release,
      rollupOptions: {
        // Electron provides this at runtime. Keeping it external prevents Vite
        // from converting the Node 22+ built-in into a browser shim.
        external: ['node:sqlite'],
      },
    },
    define: {
      // The direct connector needs this value when a packaged app is opened from Finder,
      // where shell environment variables and the repository's .env.local are unavailable.
      // It is embedded only in the main-process bundle, never the renderer bundle.
      __TENDO_RELEASE_BUILD__: JSON.stringify(release),
      __TENDO_EMBEDDED_SIGNING_KEY__: JSON.stringify(signingKey),
    },
  };
});
