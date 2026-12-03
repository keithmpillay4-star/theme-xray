import { defineConfig } from 'vite';

// Relative base so the built site works on GitHub Pages under /theme-xray/.
export default defineConfig(({ isSsrBuild }) => ({
  base: './',
  build: isSsrBuild
    ? { ssr: 'src/cli.ts', outDir: 'cli/dist', emptyOutDir: true, copyPublicDir: false, rollupOptions: { output: { entryFileNames: 'cli.js' } } }
    : { outDir: 'dist' },
  test: { include: ['tests/**/*.test.ts'] },
}));
