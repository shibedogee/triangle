import { globSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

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
function licenses(): Plugin {
  const root = new URL('../../', import.meta.url);
  const dependencies = (name: string): string[] => {
    const file = new URL(`node_modules/${name}/package.json`, root);
    const packages: Record<string, string> = JSON.parse(readFileSync(file, 'utf8')).dependencies ?? {};
    return [name, ...Object.keys(packages).filter((dependency) => !dependency.startsWith('@types/'))];
  };
  return {
    name: 'triangle-licenses',
    apply: 'build',
    generateBundle() {
      const texts = [...dependencies('pixi.js'), '@schmooky/zvuk'].map((name) => {
        const [file] = globSync('{license,licence,LICENSE,LICENCE}*', { cwd: new URL(`node_modules/${name}/`, root) });
        if (file === undefined) throw new Error(`${name} has no license file`);
        return `${name}\n\n${readFileSync(new URL(`node_modules/${name}/${file}`, root), 'utf8')}`;
      });
      texts.push(`Box2D\n\n${readFileSync(new URL('packages/box2d/dist/LICENSE', root), 'utf8')}`);
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: texts.join(`\n${'-'.repeat(80)}\n\n`) });
    },
  };
}

export default defineConfig({
  // Relative addresses, so that the build works from any folder of a web server.
  base: './',
  build: { target: 'es2022' },
  plugins: [gameFiles(), licenses()],
});
