import { globSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Copies the files that the game loads by path into the build. While developing, Vite serves them. */
function gameFiles(): Plugin {
  return {
    name: 'triangle-game-files',
    apply: 'build',
    generateBundle() {
      const cwd = import.meta.dirname;
      for (const file of globSync(['project.triangle', 'scenes/**/*.scene', 'sprites/**/*.png'], { cwd })) {
        this.emitFile({
          type: 'asset',
          fileName: file.replaceAll('\\', '/'),
          source: readFileSync(new URL(file, import.meta.url)),
        });
      }
    },
  };
}

export default defineConfig({
  // Relative addresses, so that the build works from any folder of a web server.
  base: './',
  build: { target: 'es2022' },
  plugins: [gameFiles()],
});
