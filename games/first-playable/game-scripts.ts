import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import type { Plugin } from 'vite';
import { buildScripts } from '../../packages/scripts/src/index.ts';

/** `game:scripts` has the scripts as the editor and the export build them, so that they know the names of Incline. */
export function gameScripts(): Plugin {
  const cwd = import.meta.dirname;
  return {
    name: 'triangle-game-scripts',
    resolveId: (id) => (id === 'game:scripts' ? '\0game:scripts' : null),
    async load(id) {
      if (id !== '\0game:scripts') return null;
      const read = async (path: string) => (existsSync(join(cwd, path)) ? readFileSync(join(cwd, path), 'utf8') : null);
      const { code, map, files } = await buildScripts({ esbuild, scripts: globSync('scripts/*.{ts,js,coffee}', { cwd }), read, incline: 'incline', sourceMap: 'separate' });
      for (const file of files) this.addWatchFile(join(cwd, file));
      return { code: code.replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'), map };
    },
  };
}
