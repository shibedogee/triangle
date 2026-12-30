import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { noticesOf } from '../export/src/notices.ts';

const packages = join(import.meta.dirname, '..');
const OUT = join(import.meta.dirname, 'dist');

/** The mixer of the native library has Triangle's effects itself, so nothing is loaded for them. */
const withoutWorklets: Plugin = {
  name: 'triangle-without-worklets',
  enforce: 'pre',
  resolveId: (id) => (id.includes('?worker&url') ? '\0worklet' : null),
  load: (id) => (id === '\0worklet' ? 'export default "";' : null),
};

/** Box2D comes from the file of the game, so its address isn't needed, and Vite would put all of it into the code. */
const withoutAddresses: Plugin = {
  name: 'triangle-without-addresses',
  enforce: 'pre',
  transform: (code, id) => (id.includes('/box2d/src/') ? code.replace(/new URL\('[^']+\.wasm', import\.meta\.url\)/g, "''") : null),
};

const beside: Plugin = {
  name: 'triangle-beside',
  writeBundle: () => {
    copyFileSync(join(packages, 'box2d/dist/box2d-simd.wasm'), join(OUT, 'box2d.wasm'));
    writeFileSync(join(OUT, 'THIRD-PARTY-NOTICES.txt'), noticesOf(['triangle']));
  },
};

/** Builds the engine for native games as one module, which an export puts together with the scripts of the game. */
export default defineConfig({
  root: import.meta.dirname,
  publicDir: false,
  build: {
    outDir: OUT,
    emptyOutDir: true,
    target: 'es2024',
    minify: false,
    lib: { entry: join(packages, 'engine/src/native.ts'), formats: ['es'], fileName: () => 'engine.js' },
  },
  plugins: [withoutWorklets, withoutAddresses, beside],
});
