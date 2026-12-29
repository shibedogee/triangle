/** Dart in the editor. A project without a script in Dart loads none of it. */
import { effect, signal, untracked } from '@preact/signals';
import { compileForExport, type Dartpad, FOLDER as SCRIPT_FOLDER, loadLibraries, type Piece, PlayCompiler, startDartpad, startProgram } from '@triangle/dart/page';
import { type Compiled, type DartTools, joinPath } from '@triangle/scripts';
import { project, toast } from '../state.ts';
import { build, scriptConsole } from './build.ts';
import { askForDart } from './language.ts';
import { loadModule, Places, registerPlaces } from './module.ts';

/** Where the files of Dart are. */
const folder = (): string => new URL('dart/', document.baseURI).href;

export interface InclineForDart { readonly files: Readonly<Record<string, string>>; readonly license: string }

/** What is known about loading it, for the script sheet. */
export const dartState = signal<'off' | 'loading' | 'ready' | { readonly error: string }>('off');

/** Loads something once. After a failure, the next one who asks tries again. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loaded: Promise<T> | null = null;
  return () => {
    const known = loaded ?? load().catch((error: unknown) => { loaded = null; throw error; });
    loaded = known;
    return known;
  };
}

async function get(name: string): Promise<Response> {
  const response = await fetch(folder() + name).catch(() => { throw new Error('The editor’s own server doesn’t answer'); });
  if (response.ok) return response;
  // The server says why.
  const text = await response.text();
  throw new Error(response.headers.get('Content-Type')?.startsWith('text/plain') === true && text !== '' ? text : response.status === 404 ? 'This copy of the editor was built without Dart' : `${name} can’t be read (${response.status})`);
}

export const inclineForDart = once(async () => (await (await get('incline.json')).json()) as InclineForDart);

export const dartpad: () => Promise<Dartpad> = (() => {
  let current: Promise<Dartpad> | null = null;
  return () => {
    current ??= (async () => {
      dartState.value = 'loading';
      try {
        // In the editor's own server this is where they are downloaded, and only this tells a mistake.
        await get('worker.js');
        const started = await startDartpad(folder());
        void started.ended.then((error) => { current = null; compiler = null; dartState.value = { error: error.message }; });
        dartState.value = 'ready';
        return started;
      } catch (error) {
        current = null;
        dartState.value = { error: error instanceof Error ? error.message : String(error) };
        throw error;
      }
    })();
    return current;
  };
})();

const waiting = new Set<() => void>();
/** Calls back when Dart can be asked again. */
export function onRetry(run: () => void): () => void {
  waiting.add(run);
  return () => void waiting.delete(run);
}

let isTold = false;
/** Says once that Dart isn't there, with a way to try again. */
export function dartFailed(): void {
  const { value } = dartState;
  if (typeof value !== 'object' || isTold) return;
  isTold = true;
  toast('bad', 'Dart couldn’t be loaded', `${value.error}. Scripts in Dart have no help and don’t run until it is there.`, { label: 'Try again', run: () => void retryDart() });
}

export async function retryDart(): Promise<void> {
  isTold = false;
  dartState.value = 'loading';
  // It fails in the same way, or is there.
  await dartpad().then(() => { for (const each of [...waiting]) each(); warm(); }, dartFailed);
}

/** Gets everything ready before the first Play, which would take a few seconds otherwise. */
function warm(): void {
  // What is wrong with the scripts is shown where they are.
  build().catch(() => { dartFailed(); });
}

effect(() => {
  const isNeeded = project.value?.paths.value.some((path) => path.endsWith('.dart')) === true;
  if (isNeeded && untracked(() => dartState.value === 'off')) setTimeout(warm, 300);
});

let compiler: Promise<PlayCompiler> | null = null;
const playCompiler = (): Promise<PlayCompiler> => {
  compiler ??= dartpad().then(async (pad) => PlayCompiler.start(await pad.openFolder())).catch((error: unknown) => { compiler = null; throw error; });
  return compiler;
};

/** Compiled code by its text. Most of it is the same in the next build. */
const pieces = new Map<string, Promise<Piece>>();
/** What the names of pieces with scripts begin with. */
const SCRIPTS = `packages/${SCRIPT_FOLDER}/`;
const RUN = Symbol.for('triangle.dart');
const programs = new Map<number, () => void>();
let count = 0;
/** What `print` calls. The console looks up which line of a script that was, and Dart has many steps in between. */
function dartPrint(text: string): void {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 60;
  try { scriptConsole.log(text); } finally { Error.stackTraceLimit = limit; }
}
Object.assign(globalThis, { [RUN]: (id: number) => programs.get(id)!(), dartPrint });

/** Where the build has added something at the end of a script. */
const END = '\n\nvoid incline$register() {';

/** The code sets its source map by itself. It is taken out, for the browser's tools and for the places of errors. */
function pieceOf(name: string, code: string, files: ReadonlyMap<string, string>): Promise<Piece> {
  const known = pieces.get(code);
  if (known !== undefined) return known;
  const [all, map] = /\ndartDevEmbedder\.debugger\.setSourceMap\("[^"]*", '((?:[^'\\]|\\.)*)'\);/.exec(code) ?? [];
  const text = (all === undefined ? code : code.replace(all, () => '')).replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n');
  let places: string | null = null;
  let lengths: number[] = [];
  if (map !== undefined && name.startsWith(SCRIPTS)) {
    // Scripts that import each other are in one piece.
    const { mappings, sources } = JSON.parse(map.replace(/\\(.)/g, '$1')) as { mappings: string; sources: string[] };
    const paths = sources.map((each) => joinPath(name.slice(SCRIPTS.length), each) ?? each);
    const texts = paths.map((path) => files.get(path)?.split(END)[0]);
    lengths = texts.map((each) => each?.split('\n').length ?? 0);
    // One line stands before the code.
    places = JSON.stringify({ version: 3, sources: paths.map((path) => `project:${path}`), sourcesContent: texts.map((each) => each ?? null), names: [], mappings: `;${mappings}` });
  }
  const loaded = loadModule(`const piece = (dartDevEmbedder) => {\n${text}\n};\nexport { piece };\n`, places, (url) => registerPlaces(url, new Places(places, lengths)))
    .then((module) => (module as { piece: Piece }).piece);
  pieces.set(code, loaded);
  return loaded;
}

/** Ends with the program that is being compiled. The language server has the same worker, and shouldn't hold up the first Play. */
export let compiling: Promise<unknown> = Promise.resolve();
const compileInTurn: DartTools['compile'] = (files, main) => {
  const compiled = compileForPlay(files, main);
  compiling = compiled.catch(() => {});
  return compiled;
};

async function compileForPlay(files: ReadonlyMap<string, string>, main: string): Promise<Compiled> {
  const { files: incline } = await inclineForDart();
  const libraries = loadLibraries(`${folder()}dart_sdk.js`);
  // Its failure is told below.
  libraries.catch(() => {});
  const compiled = await (await playCompiler()).compile(files, incline, main);
  if ('problems' in compiled) return compiled;
  await libraries;
  const ready = await Promise.all([...compiled.modules].map(([name, code]) => pieceOf(name, code, files)));
  for (const code of pieces.keys()) if (![...compiled.modules.values()].includes(code)) pieces.delete(code);
  count += 1;
  programs.set(count, await startProgram(ready, compiled.main));
  // The game that is running may still start with the one before.
  programs.delete(count - 5);
  return { code: `globalThis[Symbol.for('triangle.dart')](${count});` };
}

const toolsWith = (compile: (incline: InclineForDart) => DartTools['compile']) => async (): Promise<DartTools> => {
  const incline = await inclineForDart();
  return {
    incline: incline.files['incline.dart']!, license: incline.license,
    describe: async (paths) => new Map(Object.entries(await askForDart(paths))),
    compile: compile(incline),
  };
};

export const playTools = toolsWith(() => compileInTurn);
export const exportTools = toolsWith(({ files: incline }) => (files, main) => compileForExport(folder(), files, incline, main));
