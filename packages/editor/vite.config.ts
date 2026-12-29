import { defineConfig } from 'vite';
import { staticFiles } from './static-files.ts';

export default defineConfig({
  root: import.meta.dirname,
  // Relative addresses, so that the build works from any folder of a web server.
  base: './',
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 12_000, assetsInlineLimit: 0,
    // The live tree and the console show the names of the engine's classes.
    rolldownOptions: { output: { keepNames: true } } },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  worker: { format: 'es' },
  // The entries of both for browsers are plain scripts, which have no exports.
  resolve: { alias: [{ find: /^esbuild-wasm$/, replacement: 'esbuild-wasm/esm/browser.js' }, { find: /^coffeescript$/, replacement: 'coffeescript/lib/coffeescript-browser-compiler-modern/coffeescript.js' }] },
  optimizeDeps: { exclude: ['naga-wasm', 'esbuild-wasm'], include: ['typescript-js', 'preact', 'preact/hooks', '@preact/signals'] },
  server: { port: 5180, fs: { allow: ['../..'] } },
  plugins: [staticFiles()],
});
