/** Files that the editor loads by address: the built engine for exports, types for the script editor, examples and licenses. */
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { licensesOf } from '../export/src/notices.ts';

const root = join(import.meta.dirname, '../..');
const engine = join(root, 'packages/export/dist');

const json = (value: unknown): string => JSON.stringify(value);
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

/** The type files of TypeScript that games need, and those that these refer to. */
export function typeFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  const add = (name: string): void => {
    if (files[`lib/${name}`] !== undefined) return;
    const text = read(`node_modules/typescript-js/lib/${name}`);
    files[`lib/${name}`] = text;
    for (const [, lib] of text.matchAll(/^\/\/\/ <reference lib="([^"]+)"/gm)) add(`lib.${lib}.d.ts`);
  };
  ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.esnext.decorators.d.ts'].forEach(add);
  for (const name of globSync('*.d.ts', { cwd: join(root, 'packages/incline/types') })) {
    files[`incline/${name}`] = read(`packages/incline/types/${name}`);
  }
  // Not a type file, but it can be read in the same way.
  files['incline/names.md'] = read('packages/incline/names.md');
  return files;
}

/** The files of a game as base64. claude.ai doesn't serve files that end in `.scene` or `.triangle`. */
function example(name: string): Record<string, string> {
  const cwd = join(root, 'games', name);
  const paths = globSync(['project.triangle', '{scenes,prefabs,scripts,sprites,sounds,shaders}/**/*.*'], { cwd });
  return Object.fromEntries(
    paths.filter((path) => !path.endsWith('.mjs')).sort().map((path) => [path.replaceAll('\\', '/'), readFileSync(join(cwd, path)).toString('base64')]),
  );
}

/** Everything whose code is in the editor or in exported games, and what each license says. */
const credits = (): unknown => ({
  game: licensesOf(['triangle']),
  editor: licensesOf(['@triangle/editor']),
});

const made: Readonly<Record<string, () => string>> = {
  'types.json': () => json(typeFiles()),
  'credits.json': () => json(credits()),
  'examples/first-playable.json': () => json(example('first-playable')),
  'examples/three-languages.json': () => json(example('three-languages')),
  'engine/list.json': () => json(engineFiles()),
};

function engineFiles(): string[] {
  if (!existsSync(engine)) throw new Error('The engine is not built. Run "npm run engine" first');
  return globSync('**/*.*', { cwd: engine }).map((path) => path.replaceAll('\\', '/')).filter((path) => path !== 'list.json');
}

const TYPES: Readonly<Record<string, string>> = { json: 'application/json', js: 'text/javascript', wasm: 'application/wasm', txt: 'text/plain' };

export function staticFiles(): Plugin {
  return {
    name: 'triangle-static-files',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = decodeURIComponent((request.url ?? '').split('?')[0]!.slice(1));
        const isEngine = path.startsWith('engine/') && existsSync(join(engine, path.slice(7)));
        const body = made[path]?.() ?? (isEngine ? readFileSync(join(engine, path.slice(7))) : null);
        if (body === null) return next();
        response.setHeader('Content-Type', TYPES[path.split('.').at(-1)!] ?? 'application/octet-stream');
        response.end(body);
      });
    },
    generateBundle() {
      for (const [fileName, make] of Object.entries(made)) this.emitFile({ type: 'asset', fileName, source: make() });
      for (const path of engineFiles()) {
        this.emitFile({ type: 'asset', fileName: `engine/${path}`, source: readFileSync(join(engine, path)) });
      }
    },
  };
}
