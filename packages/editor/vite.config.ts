import { defineConfig, type Plugin } from 'vite';
import { staticFiles } from './static-files.ts';

/**
 * The syntax trees of CoffeeScript name their nodes after its classes, whose names get lost when
 * they are made short. `keepNames` would keep them too, but makes TypeScript, beside it in the worker, slower.
 */
const coffeeNames: Plugin = {
  name: 'coffee-names',
  transform: { filter: { id: /coffeescript\/nodes\.js$/ }, handler: (code) => code.replace(/\bclass ([A-Z]\w+)(?: extends \w+)? \{/g, "$& static name = '$1';") },
};

export default defineConfig({
  root: import.meta.dirname,
  // Relative addresses, so that the build works from any folder of a web server.
  base: './',
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 12_000, assetsInlineLimit: 0,
    // The live tree and the console show the names of the engine's classes.
    rolldownOptions: { output: { keepNames: true } } },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  worker: { format: 'es', plugins: () => [coffeeNames] },
  // esbuild's entry for browsers is a plain script, which has no exports. CoffeeScript's has lost the names of its classes.
  resolve: { alias: [{ find: /^esbuild-wasm$/, replacement: 'esbuild-wasm/esm/browser.js' }, { find: /^coffeescript$/, replacement: 'coffeescript/lib/coffeescript/coffeescript.js' }] },
  optimizeDeps: { exclude: ['naga-wasm', 'esbuild-wasm'], include: ['typescript-js', 'preact', 'preact/hooks', '@preact/signals'] },
  server: { port: 5180, fs: { allow: ['../..'] } },
  plugins: [staticFiles()],
});
