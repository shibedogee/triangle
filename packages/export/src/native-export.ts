/** Makes native games: programs that run without a browser. A runtime folder brings the programs. */
import { kindOf } from 'triangle/files';
import { fileNameOf, programNameOf } from './preset.ts';
import { type CheckedGame, checkedOf, ExportError, type FileSource, type GameFiles, type Problem, readGame } from './project.ts';
import { canHaveInside, putInside } from './inside.ts';
import { makeNative, type NativeInfo, packFiles } from './native.ts';
import { isPackable, isRawSound, packGame } from './pack.ts';
import { decodePng, encodePng, type Pixels } from './png.ts';
import { paintIcon } from './program-icon.ts';
import { type OnSteps, readInSteps, Steps } from './steps.ts';
import { counted, encode, withNotice } from './texts.ts';
import type { ExportOptions } from './index.ts';

/** The version of the native API that this engine is made for, as `TRIANGLE_NATIVE_VERSION` in `triangle_native.h`. */
const API = 1;
export const RUNTIME_FILE = 'runtime.json';
const PACK = 'game.pack';
const NOTICES = 'THIRD-PARTY-NOTICES.txt';

/** One system that a runtime has a program for. */
export interface NativeTarget {
  /** The name of its folder in the runtime, such as `windows-x64`. */
  readonly id: string;
  /** What people call it. */
  readonly title: string;
  /** Which of the files starts the game. It gets the name of the game. */
  readonly program: string;
  /** All files of the folder that go beside a game, with the program. */
  readonly files: readonly string[];
  /** The languages of shaders that its graphics take. */
  readonly shaders: readonly ('wgsl' | 'glsl')[];
}

/** What `runtime.json` says. */
export interface NativeRuntime {
  readonly name: string;
  readonly version: string;
  /** A file with the licenses of what is in the programs. */
  readonly notices: string | null;
  /** Endings of files that it reads in addition to what the library can, such as `webp`. */
  readonly reads: readonly string[];
  readonly targets: readonly NativeTarget[];
}

const isName = (value: unknown): value is string => typeof value === 'string' && /^[^\\/:*?"<>|\0-\x1f]+$/.test(value) && !/^\.+$/.test(value);

/** Reads and checks what is in a runtime folder. Throws an error for people if it is none. */
export async function readRuntime(folder: FileSource): Promise<NativeRuntime> {
  const bytes = await folder.read(RUNTIME_FILE);
  if (bytes === null) throw new Error(`This folder has no ${RUNTIME_FILE}, so it isn’t a runtime for native games`);
  const wrong = (what: string): Error => new Error(`${RUNTIME_FILE} of the runtime ${what}`);
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch (error) {
    throw wrong(`can’t be read: ${(error as Error).message}`);
  }
  const { format, name, version, api, notices = null, reads = [], targets } = json;
  if (format !== 1) throw wrong(`has the format ${String(format)}, and this version of Triangle knows 1`);
  if (api !== API) throw new Error(`This runtime is made for version ${String(api)} of the native API, and this version of Triangle has ${API}. Get the runtime that belongs to it`);
  if (typeof name !== 'string' || typeof version !== 'string') throw wrong('needs a "name" and a "version"');
  if (notices !== null && !isName(notices)) throw wrong('has a wrong name under "notices"');
  if (!Array.isArray(reads) || !reads.every((ending) => typeof ending === 'string')) throw wrong('has something else than endings under "reads"');
  if (!Array.isArray(targets) || targets.length === 0) throw wrong('needs "targets"');
  const checked = (targets as Partial<Record<keyof NativeTarget, unknown>>[]).map(({ id, title, program, files, shaders }) => {
    if (!isName(id) || typeof title !== 'string') throw wrong('has a target without an "id" or a "title"');
    if (!Array.isArray(files) || !files.every((file) => typeof file === 'string' && file.split('/').every(isName))) throw wrong(`has wrong "files" for ${id}`);
    if (!isName(program) || !files.includes(program)) throw wrong(`needs a "program" for ${id} that is one of its "files"`);
    if (!Array.isArray(shaders) || shaders.length === 0 || !shaders.every((each) => each === 'wgsl' || each === 'glsl')) throw wrong(`needs "shaders" for ${id}: "wgsl", "glsl" or both`);
    return { id, title, program, files, shaders } as NativeTarget;
  });
  return { name, version, notices, reads: reads as string[], targets: checked };
}

export interface NativeExportOptions extends Pick<ExportOptions, 'esbuild' | 'dart' | 'source' | 'projectFile' | 'title' | 'icon' | 'startScene' | 'pauseWhenHidden' | 'debug' | 'minify' | 'onlyUsedFiles' | 'pack' | 'signal'> {
  /** The engine for native games: `dist` of packages/native. */
  readonly engine: FileSource;
  /** The folder of the runtime. */
  readonly runtime: FileSource;
  /** The `id` of one of its targets. */
  readonly target: string;
  /** Whether the window begins as large as the screen. Default false. */
  readonly startsFullscreen?: boolean;
  /** Whether F11 lets the game fill the screen, and ends that. Default true. */
  readonly fullscreen?: boolean;
  readonly onSteps?: OnSteps;
  readonly write?: { readonly text: string; readonly run: (game: NativeGame) => Promise<void> };
}

export interface NativeGame extends CheckedGame {
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  /** How many bytes each file takes up, by the paths that they have in a page. `engine/` is the program with the engine. */
  readonly sizes: ReadonlyMap<string, number>;
  /** The path of the one that starts the game. On Linux and Macs it has to be allowed to run, which `zip` can write. */
  readonly program: string;
}

/** What the library can't read, and what to use instead. Browsers bring all of these along. */
const UNREAD = [
  { files: /\.(webp|avif)$/i, starts: (text: string) => /^(RIFF....WEBP|....ftypavi)/s.test(text), instead: 'a PNG or JPEG', endings: ['.png', '.jpg', '.jpeg'] },
  { files: /\.(m4a|aac|opus|webm|ogg)$/i, starts: (text: string) => /^(....ftyp|\xff[\xf0\xf1\xf8\xf9]|\x1a\x45\xdf\xa3|OggS.{24}OpusHead)/s.test(text), instead: 'an Ogg Vorbis, MP3, FLAC or WAV', endings: ['.ogg', '.mp3', '.flac', '.wav'] },
  { files: /\.woff2?$/i, starts: (text: string) => /^wOF[F2]/.test(text), instead: 'a TTF or OTF', endings: ['.ttf', '.otf'], isFont: true },
] as const;

type Instead = Pick<(typeof UNREAD)[number], 'instead' | 'endings'>;

/** Files of a game that a runtime can't read, with whether an export that can read them writes them anew. */
function unreadIn(files: GameFiles['files'], reads: readonly string[]): ReadonlyMap<string, Instead & { readonly isFont?: boolean }> {
  return new Map([...files].flatMap(([path, data]) => {
    if (reads.some((ending) => path.toLowerCase().endsWith(`.${ending.toLowerCase()}`))) return [];
    const kind = UNREAD.find((each) => each.files.test(path) && each.starts(String.fromCharCode(...data.subarray(0, 64))));
    return kind === undefined ? [] : [[path, kind] as const];
  }));
}

/** A file that browsers can read and native games can't. */
export class UnreadError extends Error {
  override readonly name = 'UnreadError';
  readonly path: string;
  /** The endings of what can take its place. */
  readonly endings: readonly string[];

  constructor(path: string, { instead, endings }: Instead) {
    super(`${path} has to be ${instead} file, since native games can’t read this format`);
    this.path = path;
    this.endings = endings;
  }
}

function unreadable(path: string, instead: Instead): Problem {
  const error = new UnreadError(path, instead);
  return { kind: 'error', about: 'formats', message: error.message, error };
}

const endingOf = (program: string): string => /\.[^.]+$/.exec(program)?.[0] ?? '';

/** The folder where the system keeps saved games, from the id of the project, which is its name unless it has one. */
export function saveFolderOf(name: string): string {
  const file = fileNameOf(name);
  const plain = file.normalize('NFKD').replaceAll(/[^a-z0-9-]/g, '');
  if (plain === file && plain.length <= 63) return plain;
  // Names that lose letters get a number (FNV-1a), since they could be the same as others then.
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(file)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return `${plain.slice(0, 50)}-${hash.toString(16).padStart(8, '0')}`.replace(/^-+/, '');
}

const isPicture = (path: string): boolean => kindOf(path) === 'texture';

/** Reads the runtime, and how the game has to be read for it. */
async function prepare(options: Omit<NativeExportOptions, 'pack'>, converts: boolean) {
  const { esbuild, source, runtime: folder, projectFile = 'project.triangle', debug = false, minify = !debug } = options;
  const runtime = await readRuntime(folder);
  const target = runtime.targets.find(({ id }) => id === options.target);
  if (target === undefined) throw new Error(`The runtime has no ${options.target}, only ${runtime.targets.map(({ id }) => id).join(', ')}`);
  /** Files that get another format, if this can read them. Nothing here can read those of fonts. */
  const anewIn = (files: GameFiles['files']): string[] => (!converts ? [] : [...unreadIn(files, runtime.reads)].filter(([, { isFont }]) => isFont !== true).map(([path]) => path));
  const reading: Parameters<typeof readGame>[0] = {
    ...{ esbuild, source, projectFile, minify },
    ...(options.dart !== undefined && { dart: options.dart }),
    incline: './engine.js',
    forNative: true,
    sourceMap: 'none',
    onlyUsed: options.onlyUsedFiles ?? false,
    needed: { icon: options.icon },
    startScene: options.startScene,
    needsGlsl: () => target.shaders.includes('glsl'),
    needsWgsl: () => target.shaders.includes('wgsl'),
    checkFiles(files, unused) {
      const fine = [...unused, ...anewIn(files)];
      return [...unreadIn(files, runtime.reads)].flatMap(([path, instead]) => (fine.includes(path) ? [] : [unreadable(path, instead)]));
    },
  };
  const read = async (path: string): Promise<Uint8Array<ArrayBuffer>> => {
    const bytes = await folder.read(path);
    if (bytes === null) throw new Error(`The runtime has no ${path}, though its ${RUNTIME_FILE} names it`);
    return bytes;
  };
  return { runtime, target, anewIn, reading, read, projectFile, debug, minify };
}

/**
 * As `checkGame`. With `converts`, the export will have the tools of `pack`, and `anew` are the files that it writes in
 * another format then, since native games can't read theirs.
 */
export async function checkNative({ converts = false, ...options }: Omit<NativeExportOptions, 'pack'> & { readonly converts?: boolean }): Promise<CheckedGame & Pick<NativeGame, 'sizes'> & { readonly anew: readonly string[] }> {
  const { target, anewIn, reading, read } = await prepare(options, converts);
  const game = await readGame(reading);
  const sizes = new Map<string, number>([...game.files].map(([path, { length }]) => [`game/${path}`, length] as const));
  sizes.set('scripts.js', encode(game.scripts.code).length);
  for (const path of target.files) sizes.set(`engine/${path}`, (await options.runtime.sizeOf?.(`${target.id}/${path}`)) ?? (await read(`${target.id}/${path}`)).length);
  for (const path of await options.engine.list()) if (!path.endsWith('.txt')) sizes.set(`engine/${path}`, (await options.engine.read(path))!.length);
  return { ...checkedOf(game), sizes, anew: anewIn(game.files) };
}

/** The picture for the program and its window, and the same one as a PNG. */
async function readIcon(path: string, { source, pack }: NativeExportOptions): Promise<{ readonly pixels: Pixels; readonly file: Uint8Array<ArrayBuffer> }> {
  const data = (await source.read(path))!;
  const plain = await decodePng(data);
  if (plain !== null) return { pixels: plain, file: data };
  const pixels = (await pack?.tools.readPicture(data)) ?? null;
  if (pixels === null) throw new ExportError([{ kind: 'error', about: 'files', message: `${path}: The icon of a native game has to be a PNG with 8 bits for each color` }]);
  return { pixels, file: await encodePng(pixels) };
}

export async function exportNative(options: NativeExportOptions): Promise<NativeGame> {
  const { esbuild, engine, pack, write } = options;
  const steps = new Steps(options.onSteps, options.signal);
  const plan = (scripts?: number, pictures = pack?.atlases === true ? null : 0, sounds = pack?.vorbis === true ? null : 0): void =>
    steps.plan([
      ['check', 'Check project'],
      ['scripts', scripts === undefined ? 'Build the scripts' : `Build ${counted(scripts, 'script')}`],
      ...(pictures === 0 ? [] : [['textures', pictures === null ? 'Pack the textures' : `Pack ${counted(pictures, 'texture')}`] as const]),
      ...(sounds === 0 ? [] : [['audio', sounds === null ? 'Encode the audio clips' : `Encode ${counted(sounds, 'audio clip')}`] as const]),
      ['licenses', 'Add the licenses of the engine’s parts and of the runtime (always included)'],
      ['program', 'Put the game into the program'],
      ...(write === undefined ? [] : [['write', write.text] as const]),
    ]);
  plan();
  const { runtime, target, anewIn, reading, read, projectFile, debug, minify } = await prepare(options, pack !== undefined);
  let anew: readonly string[] = [];
  const game = await readInSteps(steps, (scripts, { files }) => {
    anew = anewIn(files);
    const paths = [...files.keys()];
    const packs = (isWanted: boolean | undefined, is: (path: string) => boolean): string[] => (isWanted === true ? paths.filter(is) : []);
    const pictures = new Set([...packs(pack?.atlases, isPackable), ...anew.filter(isPicture)]);
    const sounds = new Set([...packs(pack?.vorbis, isRawSound), ...anew.filter((path) => !isPicture(path))]);
    plan(scripts, pictures.size, sounds.size);
  }, (onChecked) => readGame({ ...reading, onChecked }));

  const { project, scripts } = game;
  // The library can't read WebP, and pictures in one program wouldn't load any faster.
  const packed = await packGame(game, pack && { ...pack, webp: false }, steps, { keep: options.icon === undefined ? [] : [options.icon], unread: anew });
  const stuck = anew.filter((path) => !packed.packed.has(path) && !game.unused.includes(path));
  if (stuck.length > 0) throw new ExportError(stuck.map((path) => unreadable(path, unreadIn(game.files, runtime.reads).get(path)!)));

  const title = options.title ?? project.name;
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const program = programNameOf(title, endingOf(target.program));
  for (const path of target.files) files.set(path === target.program ? program : path, await read(`${target.id}/${path}`));
  const icon = options.icon === undefined ? null : await readIcon(options.icon, options);
  if (icon !== null) {
    const painted = files.get(program)!.slice();
    if (paintIcon(painted, icon.pixels) > 0) files.set(program, painted);
  }
  const info: NativeInfo = {
    ...{ id: saveFolderOf(project.id), title, version: project.version, width: project.display.width, height: project.display.height },
    ...{ fullscreen: options.startsFullscreen ?? false, fullscreenKey: options.fullscreen ?? true },
  };
  // The game finds files by their name alone only if it knows all of them.
  const listed = [...game.files.keys()].filter((path) => !game.made.has(path));
  const inGame = await makeNative({
    ...{ esbuild, engine, projectFile, minify, game: { ...game, files: packed.files } },
    project: { ...game.json, files: listed, ...(packed.packed.size > 0 && { packed: Object.fromEntries(packed.packed) }) },
    settings: [...(debug ? [', debug: true'] : []), ...(options.pauseWhenHidden === false ? [', pauseWhenHidden: false'] : [])].join(''),
  });
  if (icon !== null) inGame.set('triangle/icon.png', icon.file);

  await steps.run('licenses', async () => {
    let notices = await engine.read(NOTICES);
    if (notices === null) throw new Error('The engine is not built. Run "npm run engine" first');
    if (runtime.notices !== null) notices = withNotice(notices, '', new TextDecoder().decode(await read(runtime.notices)));
    if (scripts.files.some((path) => path.endsWith('.dart'))) notices = withNotice(notices, 'Dart', (await options.dart!()).license);
    files.set(NOTICES, notices);
  });
  const total = (): number => [...files.values()].reduce((sum, { length }) => sum + length, 0);
  await steps.run('program', async () => {
    const isAlone = canHaveInside(files.get(program)!);
    if (isAlone) {
      // The program often goes around alone then, so it has the licenses in it too.
      inGame.set(`triangle/${NOTICES}`, files.get(NOTICES)!);
      files.set(program, putInside(files.get(program)!, 'game', packFiles(info, inGame)));
    } else files.set(PACK, packFiles(info, inGame));
    return `Put the game ${isAlone ? 'into' : 'beside'} the program · ${Math.ceil(total() / 1_048_576)} MB`;
  });

  const sizes = new Map<string, number>([...packed.files].map(([path, { length }]) => [`game/${path}`, length] as const));
  sizes.set('scripts.js', encode(scripts.code).length);
  sizes.set(NOTICES, files.get(NOTICES)!.length);
  sizes.set('engine/', total() - [...sizes.values()].reduce((sum, size) => sum + size, 0));
  const done: NativeGame = { ...checkedOf(game), files, sizes, program };
  if (write !== undefined) await steps.run('write', () => write.run(done));
  return done;
}
