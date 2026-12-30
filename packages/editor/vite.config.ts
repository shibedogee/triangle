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

/**
 * Two places in the compilers take time by the square of a length: TypeScript's guess what a wrong
 * name was meant to be, and the end of a syntax tree of CoffeeScript, which starts a search at each
 * letter of the first line. A name or a line with 400,000 letters would stop the script editor for minutes.
 */
const longLines: Plugin = {
  name: 'long-lines',
  transform: { filter: { id: /(?:coffeescript\/coffeescript|typescript-js\/lib\/typescript)\.js$/ }, handler(code, id) {
    const [slow, fast] = id.endsWith('typescript.js')
      ? ['function getSpellingSuggestion(name, candidates, getName) {', 'function getSpellingSuggestion(name, candidates, getName) { if (name.length > 100) return;']
      : ['/.*$/.exec(code)[0]', "code.slice(code.lastIndexOf('\\n') + 1)"];
    if (!code.includes(slow)) this.error(`${id} has changed: look whether it is still slow with long names`);
    return code.replace(slow, () => fast);
  } },
};

export default defineConfig({
  root: import.meta.dirname,
  // Relative addresses, so that the build works from any folder of a web server.
  base: './',
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 12_000, assetsInlineLimit: 0,
    // The live tree and the console show the names of the engine's classes.
    rolldownOptions: { output: { keepNames: true } } },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  worker: { format: 'es', plugins: () => [coffeeNames, longLines] },
  // esbuild's entry for browsers is a plain script, which has no exports. CoffeeScript's has lost the names of its classes.
  resolve: { alias: [{ find: /^esbuild-wasm$/, replacement: 'esbuild-wasm/esm/browser.js' }, { find: /^coffeescript$/, replacement: 'coffeescript/lib/coffeescript/coffeescript.js' }] },
  optimizeDeps: { exclude: ['naga-wasm', 'esbuild-wasm'], include: ['typescript-js', 'preact', 'preact/hooks', '@preact/signals'] },
  // Browsers keep projects by address. On the next free port, an editor would seem to have lost them all.
  server: { port: 5180, strictPort: true, fs: { allow: ['../..'] } },
  plugins: [staticFiles()],
});
