import { globSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { noticesOf } from '../../packages/export/src/notices.ts';
import { gameScripts } from './game-scripts.ts';

/** Copies the files that the game loads by path into the build. While developing, Vite serves them. */
function gameFiles(): Plugin {
  return {
    name: 'triangle-game-files',
    apply: 'build',
    generateBundle() {
      const cwd = import.meta.dirname;
      for (const file of globSync(['project.triangle', 'scenes/**/*.scene', 'sprites/**/*.png', 'sounds/**/*.{mp3,wav}'], { cwd })) {
        this.emitFile({
          type: 'asset',
          fileName: file.replaceAll('\\', '/'),
          source: readFileSync(new URL(file, import.meta.url)),
        });
      }
    },
  };
}

/** Writes the licenses of everything in the build beside it, because they ask for that. */
const licenses: Plugin = {
  name: 'triangle-licenses',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt', source: noticesOf(['triangle']) });
  },
};

export default defineConfig({
  // Relative addresses, so that the build works from any folder of a web server.
  base: './',
  build: { target: 'es2022' },
  plugins: [gameScripts(), gameFiles(), licenses],
});
