import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { noticesOf } from './src/notices.ts';

/** Beside the engine lies what the licenses of the code in it ask for. */
const notices: Plugin = {
  name: 'triangle-notices',
  writeBundle: ({ dir }) => writeFileSync(`${dir}/THIRD-PARTY-NOTICES.txt`, noticesOf(['triangle'])),
};

const source = (name: string): string => join(import.meta.dirname, `../engine/src/${name}.ts`);

/**
 * Builds the engine as modules that exported games use as they are. `page` runs a game in a page,
 * `embed` puts one into a page of somebody else, `player` is for pages that load a game by
 * themselves, and `incline` is what scripts import.
 */
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: false,
    // Audio code and WebAssembly are files of their own, which the browser loads by address.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: { embed: source('embed'), incline: source('incline'), page: source('page'), player: source('player') },
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js', assetFileNames: '[name]-[hash][extname]' },
    },
  },
  worker: { rollupOptions: { output: { entryFileNames: '[name]-[hash].js' } } },
  plugins: [notices],
});
