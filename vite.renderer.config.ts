import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  define: {
    __TENDO_PREVIEW__: JSON.stringify(process.env.TENDO_RELEASE_BUILD === 'true' && process.env.TENDO_RELEASE_PROFILE !== 'configured'),
  },
  build: {
    // Forge's default is relative to Vite's root. Keep the renderer beside the main bundle
    // so Electron Packager includes it when the source root is src/renderer.
    outDir: path.resolve(__dirname, '.vite/renderer/main_window'),
    sourcemap: process.env.TENDO_RELEASE_BUILD !== 'true',
  },
});
