/** Makes native games: programs that run without a browser. A runtime folder brings the programs. */
import { fileNameOf } from './preset.ts';
import { ExportError, type FileSource, type GameFiles, type Problem, readGame } from './project.ts';
import { canHaveInside, putInside } from './inside.ts';
import { makeNative, type NativeInfo, packFiles } from './native.ts';
import { type OnSteps, readInSteps, Steps } from './steps.ts';
import { counted, withNotice } from './texts.ts';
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

export interface NativeExportOptions extends Pick<ExportOptions, 'esbuild' | 'dart' | 'source' | 'projectFile' | 'title' | 'startScene' | 'debug' | 'minify' | 'onlyUsedFiles' | 'signal'> {
  /** The engine for native games: `dist` of packages/native. */
  readonly engine: FileSource;
  /** The folder of the runtime. */
  readonly runtime: FileSource;
  /** The `id` of one of its targets. */
  readonly target: string;
  readonly onSteps?: OnSteps;
  readonly write?: { readonly text: string; readonly run: (game: NativeGame) => Promise<void> };
}

export interface NativeGame {
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  /** The path of the one that starts the game. On Linux and Macs it has to be allowed to run, which `zip` can write. */
  readonly program: string;
  readonly warnings: readonly Problem[];
  readonly notes: readonly string[];
  readonly unused: readonly string[];
}

/** What the library can't read, and what to use instead. Browsers bring all of these along. */
const UNREAD = [
  { files: /\.(webp|avif)$/i, starts: (text: string) => /^(RIFF....WEBP|....ftypavi)/s.test(text), instead: 'a PNG or JPEG' },
  { files: /\.(m4a|aac|opus|webm|ogg)$/i, starts: (text: string) => /^(....ftyp|\xff[\xf0\xf1\xf8\xf9]|\x1a\x45\xdf\xa3|OggS.{24}OpusHead)/s.test(text), instead: 'an Ogg Vorbis, MP3, FLAC or WAV' },
  { files: /\.woff2?$/i, starts: (text: string) => /^wOF[F2]/.test(text), instead: 'a TTF or OTF' },
] as const;

function unreadIn(files: GameFiles['files'], { reads }: NativeRuntime): Problem[] {
  return [...files].flatMap(([path, data]) => {
    if (reads.some((ending) => path.toLowerCase().endsWith(`.${ending.toLowerCase()}`))) return [];
    const kind = UNREAD.find((each) => each.files.test(path) && each.starts(String.fromCharCode(...data.subarray(0, 64))));
    return kind === undefined ? [] : [{ kind: 'error' as const, about: 'files' as const, message: `${path}: Native games can’t read this format. Use ${kind.instead} file` }];
  });
}

/** What a program may be called on every system. */
function programName(title: string, { program }: NativeTarget): string {
  const [, ending = ''] = /(\.[^.]+)$/.exec(program) ?? [];
  // Windows' own programs have names that people read, and those for a terminal have none with spaces.
  if (ending === '') return fileNameOf(title);
  const name = title.replaceAll(/[\\/:*?"<>|\0-\x1f]+/g, ' ').replaceAll(/ +/g, ' ').replace(/^[ .]+|[ .]+$/g, '');
  return `${name === '' || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? 'Game' : name}${ending}`;
}

/** The folder where the system keeps saved games, from the id of the project, which is its name unless it has one. */
function idOf(name: string): string {
  const file = fileNameOf(name);
  const plain = file.normalize('NFKD').replaceAll(/[^a-z0-9-]/g, '');
  if (plain === file && plain.length <= 63) return plain;
  // Names that lose letters get a number (FNV-1a), since they could be the same as others then.
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(file)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return `${plain.slice(0, 50)}-${hash.toString(16).padStart(8, '0')}`.replace(/^-+/, '');
}

export async function exportNative(options: NativeExportOptions): Promise<NativeGame> {
  const { esbuild, source, engine, runtime: folder, projectFile = 'project.triangle', debug = false, minify = !debug, write } = options;
  const runtime = await readRuntime(folder);
  const target = runtime.targets.find(({ id }) => id === options.target);
  if (target === undefined) throw new Error(`The runtime has no ${options.target}, only ${runtime.targets.map(({ id }) => id).join(', ')}`);

  const steps = new Steps(options.onSteps, options.signal);
  const plan = (scripts?: number): void =>
    steps.plan([
      ['check', 'Check project'],
      ['scripts', scripts === undefined ? 'Build the scripts' : `Build ${counted(scripts, 'script')}`],
      ['licenses', 'Add the licenses of the engine’s parts (always included)'],
      ...(write === undefined ? [] : [['write', write.text] as const]),
    ]);
  plan();
  const game = await readInSteps(steps, plan, (onChecked) =>
    readGame({
      ...{ esbuild, source, projectFile, minify, onChecked },
      ...(options.dart !== undefined && { dart: options.dart }),
      incline: './engine.js',
      sourceMap: 'none',
      onlyUsed: options.onlyUsedFiles ?? false,
      needed: {},
      startScene: options.startScene,
      needsGlsl: () => target.shaders.includes('glsl'),
      needsWgsl: () => target.shaders.includes('wgsl'),
    }),
  );
  const unread = unreadIn(game.files, runtime);
  if (unread.length > 0) throw new ExportError(unread);

  const { project, scripts } = game;
  const title = options.title ?? project.name;
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const read = async (path: string): Promise<Uint8Array<ArrayBuffer>> => {
    const bytes = await folder.read(path);
    if (bytes === null) throw new Error(`The runtime has no ${path}, though its ${RUNTIME_FILE} names it`);
    return bytes;
  };
  const program = programName(title, target);
  for (const path of target.files) files.set(path === target.program ? program : path, await read(`${target.id}/${path}`));
  const info: NativeInfo = { id: idOf(project.id), title, version: project.version, width: project.display.width, height: project.display.height };
  // The game finds files by their name alone only if it knows all of them.
  const listed = [...game.files.keys()].filter((path) => !game.made.has(path));
  const inGame = await makeNative({ esbuild, engine, game, projectFile, minify, project: { ...game.json, files: listed }, settings: debug ? ', debug: true' : '' });

  await steps.run('licenses', async () => {
    let notices = await engine.read(NOTICES);
    if (notices === null) throw new Error('The engine is not built. Run "npm run engine" first');
    if (runtime.notices !== null) notices = withNotice(notices, '', new TextDecoder().decode(await read(runtime.notices)));
    if (scripts.files.some((path) => path.endsWith('.dart'))) notices = withNotice(notices, 'Dart', (await options.dart!()).license);
    files.set(NOTICES, notices);
  });
  if (canHaveInside(files.get(program)!)) {
    // The program often goes around alone then, so it has the licenses in it too.
    inGame.set(`triangle/${NOTICES}`, files.get(NOTICES)!);
    files.set(program, putInside(files.get(program)!, 'game', packFiles(info, inGame)));
  } else files.set(PACK, packFiles(info, inGame));
  const done: NativeGame = {
    ...{ files, program, unused: game.unused, warnings: game.problems },
    notes: scripts.ignored.map(({ path, line, message }) => `${path}:${line}: ${message}`),
  };
  if (write !== undefined) await steps.run('write', () => write.run(done));
  return done;
}
