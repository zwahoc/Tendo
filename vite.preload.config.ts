import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    sourcemap: process.env.TENDO_RELEASE_BUILD !== 'true',
  },
});
