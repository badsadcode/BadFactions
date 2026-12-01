import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Relative base so the build works on GitHub Pages under /<repo>/ and from any static host.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900, // three.js is big; one chunk is fine for a game
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        lab: resolve(__dirname, 'lab.html'),
        devlog: resolve(__dirname, 'devlog.html'),
      },
    },
  },
  test: { include: ['tests/**/*.test.ts'] },
});
