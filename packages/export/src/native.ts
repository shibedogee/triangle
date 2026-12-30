/** Makes the file of a native game, which a runtime runs without a browser. packages/native/README.md has what it is about. */
import type { BuildOptions } from '@triangle/scripts';
import type { FileSource, GameFiles } from './project.ts';

export interface NativeInfo {
  /** Letters, digits and `-`, up to 63. Saved games are kept under it, so it stays the same from version to version. */
  readonly id: string;
  /** What the window is called. */
  readonly title: string;
  readonly version: string;
  readonly width: number;
  readonly height: number;
  /** Whether the window begins as large as the screen. Default false. */
  readonly fullscreen?: boolean;
  /** Whether the player can change that with a key. Default false. */
  readonly fullscreenKey?: boolean;
}

interface NativeOptions {
  readonly esbuild: BuildOptions['esbuild'];
  /** The engine for native games: `dist` of packages/native. */
  readonly engine: FileSource;
  /** With scripts that were built to import `./engine.js`. */
  readonly game: GameFiles;
  readonly projectFile: string;
  /** What is in the project file of the export. */
  readonly project: object;
  /** More settings for `startNative`, as code. */
  readonly settings?: string;
  readonly minify: boolean;
}

const HEAD = 512;
const FORMAT = 1;
/** Where each thing is in the head, and how long a text may be, with a zero at its end. */
const PLACES = { format: 8, width: 12, height: 16, count: 20, list: 24, listSize: 32, id: [40, 64], title: [104, 256], version: [360, 32], flags: 392 } as const;
const encoder = new TextEncoder();

/** The scripts of the game and the engine as one script, which isn't a module. */
async function bundle({ esbuild, engine, game, projectFile, settings = '', minify }: NativeOptions): Promise<Uint8Array> {
  const engineCode = await engine.read('engine.js');
  if (engineCode === null) throw new Error('The engine is not built. Run "npm run engine" first');
  const texts = new Map([
    ['./engine.js', new TextDecoder().decode(engineCode)],
    ['./scripts.js', game.scripts.code],
    ['start.js', `import { startNative } from './engine.js';\nimport { loadScript } from './scripts.js';\nstartNative({ project: ${JSON.stringify(projectFile)}, loadScript${settings} });\n`],
  ]);
  const { outputFiles } = await esbuild.build({
    entryPoints: ['start.js'],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2024',
    platform: 'neutral',
    charset: 'utf8',
    logLevel: 'silent',
    minify,
    plugins: [
      {
        name: 'triangle-native',
        setup(build) {
          build.onResolve({ filter: /.*/ }, ({ path }) => ({ path, namespace: 'game' }));
          build.onLoad({ filter: /.*/, namespace: 'game' }, ({ path }) => {
            const contents = texts.get(path);
            return contents === undefined ? { errors: [{ text: `The engine has no ${path}` }] } : { contents, loader: 'js' };
          });
        },
      },
    ],
  });
  return outputFiles[0]!.contents;
}

/** As much of a text as fits, without cutting a character in two. */
function fitting(text: string, most: number): Uint8Array {
  const bytes = new Uint8Array(most);
  const { written } = encoder.encodeInto(text, bytes);
  return bytes.subarray(0, written);
}

/** Puts files into one, in the way that `src/pack.c` of packages/native describes. */
export function packFiles(info: NativeInfo, files: ReadonlyMap<string, Uint8Array>): Uint8Array<ArrayBuffer> {
  const compare = (a: Uint8Array, b: Uint8Array): number => {
    const at = a.findIndex((byte, index) => byte !== b[index]);
    return at < 0 ? a.length - b.length : at >= b.length ? 1 : a[at]! - b[at]!;
  };
  const entries = [...files].map(([path, data]) => ({ path: encoder.encode(path), data })).sort((a, b) => compare(a.path, b.path));
  // Each file begins at a multiple of 16, so that numbers in it can be read where they are.
  const next = (at: number): number => Math.ceil(at / 16) * 16;
  let at = HEAD;
  const places = entries.map(({ data }) => {
    const place = at;
    at = next(at + data.length);
    return place;
  });
  const list = at;
  const listSize = entries.reduce((sum, { path }) => sum + 20 + path.length, 0);
  const bytes = new Uint8Array(list + listSize);
  const view = new DataView(bytes.buffer);
  bytes.set(encoder.encode('TRIANGLE'));
  view.setUint32(PLACES.format, FORMAT, true);
  view.setUint32(PLACES.width, info.width, true);
  view.setUint32(PLACES.height, info.height, true);
  view.setUint32(PLACES.count, entries.length, true);
  view.setBigUint64(PLACES.list, BigInt(list), true);
  view.setBigUint64(PLACES.listSize, BigInt(listSize), true);
  view.setUint32(PLACES.flags, (info.fullscreen === true ? 1 : 0) | (info.fullscreenKey === true ? 2 : 0), true);
  for (const name of ['id', 'title', 'version'] as const) bytes.set(fitting(info[name], PLACES[name][1] - 1), PLACES[name][0]);
  for (const [index, { path, data }] of entries.entries()) {
    bytes.set(data, places[index]);
    view.setBigUint64(at, BigInt(places[index]!), true);
    view.setBigUint64(at + 8, BigInt(data.length), true);
    view.setUint32(at + 16, path.length, true);
    bytes.set(path, at + 20);
    at += 20 + path.length;
  }
  return bytes;
}

/** All files of the game with the engine, for `packFiles`. */
export async function makeNative(options: NativeOptions): Promise<Map<string, Uint8Array>> {
  const { engine, game, projectFile, project } = options;
  const physics = await engine.read('box2d.wasm');
  if (physics === null) throw new Error('The engine is not built. Run "npm run engine" first');
  return new Map<string, Uint8Array>([
    ...game.files,
    ['game.js', await bundle(options)],
    ['triangle/box2d.wasm', physics],
    [projectFile, encoder.encode(JSON.stringify(project))],
  ]);
}
