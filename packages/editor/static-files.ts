/** Files that the editor loads by address: the built engine for exports, types for the script editor, Dart, the runtime of native games, examples and licenses. */
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dartFile, type DartPlace, dartPlace, inclineFiles, install, OWN, PUBLISHED } from '@triangle/dart/files';
import { installRuntime, isTarget, runtimeFile, runtimeStates } from '@triangle/native/runtime';
import type { Plugin } from 'vite';
import { credits } from './credits.ts';
import { showDownload } from './show-download.ts';

const root = join(import.meta.dirname, '../..');
const engine = join(root, 'packages/export/dist');
/** The engine for native games. */
const nativeEngine = join(root, 'packages/native/dist');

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

const made: Readonly<Record<string, () => string>> = {
  'types.json': () => json(typeFiles()),
  'credits.json': () => json(credits()),
  'examples/first-playable.json': () => json(example('first-playable')),
  'examples/four-languages.json': () => json(example('four-languages')),
  'engine/list.json': () => json(filesIn(engine)),
  'native/engine/list.json': () => json(filesIn(nativeEngine)),
};

function filesIn(folder: string): string[] {
  if (!existsSync(folder)) throw new Error('The engine is not built. Run "npm run engine" first');
  return globSync('**/*.*', { cwd: folder }).map((path) => path.replaceAll('\\', '/')).filter((path) => path !== 'list.json');
}

/** A file of one of the two engines. */
function engineFile(path: string): Buffer | null {
  for (const [start, folder] of [['engine/', engine], ['native/engine/', nativeEngine]] as const) {
    if (path.startsWith(start) && existsSync(join(folder, path.slice(start.length)))) return readFileSync(join(folder, path.slice(start.length)));
  }
  return null;
}

const TYPES: Readonly<Record<string, string>> = { json: 'application/json', js: 'text/javascript', wasm: 'application/wasm', txt: 'text/plain' };

/** Only the editor itself and programs on this computer may ask for something to be done, and no other page that is open in the browser. */
const isAllowed = ({ method, headers: { origin, host } }: IncomingMessage): boolean => method === 'POST' && (origin === undefined || origin.endsWith(`://${host}`));

/** Downloads something and tells how far it is, one line of JSON after the other: `[bytes, all]`, and in the end `"done"` or `{ "error": … }`. */
async function download(run: typeof install, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!isAllowed(request)) return void response.writeHead(403).end();
  const gone = new AbortController();
  response.on('close', () => { if (!response.writableEnded) gone.abort(); });
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
  let last = -1;
  try {
    await run((bytes, all) => {
      const percent = Math.floor((bytes / all) * 100);
      if (percent !== last) response.write(`${json([bytes, all])}\n`);
      last = percent;
    }, gone.signal);
    response.end(json('done'));
  } catch (error) {
    if (!gone.signal.aborted) response.end(json({ error: error instanceof Error ? error.message : String(error) }));
  }
}

/** Shows the game that was exported last in the file manager. The body has nothing but the name of the file. */
async function showFile(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!isAllowed(request)) return void response.writeHead(403).end();
  let name = '';
  for await (const part of request.setEncoding('utf8')) {
    name += part as string;
    if (name.length > 1000) return void response.writeHead(413).end();
  }
  response.writeHead(name !== '' && !/[\\/]/.test(name) && (await showDownload(name)) ? 204 : 404).end();
}

/** What a project with scripts in Dart needs. */
async function forDart(path: string): Promise<string | Buffer | null> {
  if (path === 'dart/incline.json') return json(await inclineFiles());
  if (path === 'dart/state.json') return json(dartPlace() satisfies DartPlace);
  return path.startsWith('dart/') ? dartFile(path.slice(5)) : null;
}

/** What a native game needs. */
async function forNative(path: string): Promise<string | Uint8Array | null> {
  if (path === 'native/state.json') return json(runtimeStates());
  const [, target = '', file = ''] = /^native\/runtime\/([^/]+)\/(.+)$/.exec(path) ?? [];
  return isTarget(target) ? runtimeFile(target, file) : null;
}

export function staticFiles(): Plugin {
  return {
    name: 'triangle-static-files',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const path = decodeURIComponent((request.url ?? '').split('?')[0]!.slice(1));
        // `start.mjs` asks which folder's editor is running.
        if (path === 'running.json') {
          response.setHeader('Content-Type', TYPES.json!);
          return void response.end(json({ folder: root }));
        }
        // The installer asks for it before it changes the files of an editor that runs.
        if (path === 'stop') {
          if (!isAllowed(request)) return void response.writeHead(403).end();
          return void response.end('The editor ends', () => process.exit());
        }
        if (path === 'dart/install') return void download(install, request, response);
        const target = /^native\/install\/(.+)$/.exec(path)?.[1] ?? '';
        if (isTarget(target)) return void download((...how) => installRuntime(target, ...how), request, response);
        if (path === 'show-download') return void showFile(request, response);
        let body: string | Uint8Array | null;
        try {
          body = made[path]?.() ?? engineFile(path) ?? (await forDart(path)) ?? (await forNative(path));
        } catch (error) {
          // The editor shows it.
          response.statusCode = 502;
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end(error instanceof Error ? error.message : String(error));
          return;
        }
        if (body === null) return next();
        response.setHeader('Content-Type', TYPES[path.split('.').at(-1)!] ?? 'application/octet-stream');
        response.end(body);
      });
    },
    async generateBundle() {
      for (const [fileName, make] of Object.entries(made)) this.emitFile({ type: 'asset', fileName, source: make() });
      for (const path of filesIn(engine)) this.emitFile({ type: 'asset', fileName: `engine/${path}`, source: engineFile(`engine/${path}`)! });
      for (const path of filesIn(nativeEngine)) this.emitFile({ type: 'asset', fileName: `native/engine/${path}`, source: engineFile(`native/engine/${path}`)! });
      // A page can't download the runtime by itself, since GitHub doesn't let other pages read files of a release.
      this.emitFile({ type: 'asset', fileName: 'native/state.json', source: json(runtimeStates(false)) });
      let place: DartPlace = 'none';
      try {
        await install();
        const files = [];
        for (const name of ['incline.json', ...Object.keys(OWN), ...PUBLISHED]) files.push({ type: 'asset' as const, fileName: `dart/${name}`, source: (await forDart(`dart/${name}`))! });
        for (const file of files) this.emitFile(file);
        place = 'online';
      } catch (error) {
        // All else works without it, and the editor says so in projects that have scripts in Dart.
        this.warn(`Dart is left out: ${error instanceof Error ? error.message : String(error)}. Build again to have it.`);
      }
      this.emitFile({ type: 'asset', fileName: 'dart/state.json', source: json(place) });
    },
  };
}
