import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { defineConfig, type Plugin } from 'vite';
import { buildScripts } from '../../packages/scripts/src/index.ts';
import { noticesOf } from '../../packages/export/src/notices.ts';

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

/** `game:scripts` has the scripts as the editor and the export build them, so that they know the names of Incline. */
function gameScripts(): Plugin {
  const cwd = import.meta.dirname;
  return {
    name: 'triangle-game-scripts',
    resolveId: (id) => (id === 'game:scripts' ? '\0game:scripts' : null),
    async load(id) {
      if (id !== '\0game:scripts') return null;
      const read = async (path: string) => (existsSync(join(cwd, path)) ? readFileSync(join(cwd, path), 'utf8') : null);
      const { code, map, files } = await buildScripts({ esbuild, scripts: globSync('scripts/*.ts', { cwd }), read, incline: 'incline', sourceMap: 'separate' });
      for (const file of files) this.addWatchFile(join(cwd, file));
      return { code: code.replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'), map };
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
