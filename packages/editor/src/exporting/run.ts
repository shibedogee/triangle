/** Exports the open project, and looks at it before that. */
import { batch, computed, signal } from '@preact/signals';
import {
  checkGame, type CheckedGame, checkNative, type ExportedGame, exportGame, ExportError, exportNative, type ExportOptions, type ExportStep, type FileSource, isNative, type Make, makeOf, type NativeGame, nativeOptionsOf,
  optionsOf, outputNameOf, systemOf, zip,
} from '@triangle/export';
import { exportTools, getDart } from '../scripts/dart.ts';
import { dartPlace, lacksDart, usesDart } from '../scripts/dart-install.ts';
import { esbuild } from '../scripts/build.ts';
import { checkGlsl } from '../shader/gl-check.ts';
import { startNaga } from '../shader/naga.ts';
import type { Bytes } from '../project/store.ts';
import type { OpenProject } from '../project/project.ts';
import { type Action, beforeClose, kept, messageOf, project, SolvableError, toast, workspace } from '../state.ts';
import { askForRuntime, findOwn, findRuntimes, openDownload, openOwn, ownRuntime, programsFor, runtimeFiles, runtimeName, runtimes, titleOf } from './native.ts';
import { startPacker } from './packer.ts';
import { canBrowse, prepare, writeFolder, writeOne } from './places.ts';
import { type ExportPreset, preset, setPreset, useOwn } from './presets.ts';

/** The built engine lies beside the editor, and never changes while the editor is open. */
const loaded = new Map<string, Promise<Bytes>>();
const engineIn = (folder: string): FileSource => ({
  list: async () => JSON.parse(new TextDecoder().decode(await load(`${folder}/list.json`))) as string[],
  read: (path) => load(`${folder}/${path}`),
});
function load(path: string): Promise<Bytes> {
  let loading = loaded.get(path);
  if (loading === undefined) {
    loading = fetch(new URL(path, document.baseURI)).then(async (response) => {
      if (!response.ok) throw new Error(`The editor’s own file ${path} is missing (${response.status})`);
      return new Uint8Array(await response.arrayBuffer());
    });
    loaded.set(path, loading);
    loading.catch(() => loaded.delete(path));
  }
  return loading;
}

const sourceOf = (open: OpenProject): FileSource => ({ list: async () => open.paths.peek(), read: async (path) => open.bytes(path) });
const sum = (sizes: ReadonlyMap<string, number>): number => [...sizes.values()].reduce((total, size) => total + size, 0);

const commonOf = async (open: OpenProject): Promise<Pick<ExportOptions, 'esbuild' | 'dart' | 'source'>> => ({ esbuild: await esbuild(), dart: exportTools, source: sourceOf(open) });
/** What each build of a game for the web needs from the editor. */
export async function shared(open: OpenProject): Promise<Awaited<ReturnType<typeof commonOf>> & Pick<ExportOptions, 'engine' | 'checkGlsl'>> {
  const [common] = await Promise.all([commonOf(open), startNaga()]);
  return { ...common, engine: engineIn('engine'), checkGlsl };
}
const forNative = async (open: OpenProject, wanted: ExportPreset): Promise<Awaited<ReturnType<typeof commonOf>> & { readonly engine: FileSource; readonly runtime: FileSource }> =>
  ({ ...(await commonOf(open)), engine: engineIn('native/engine'), runtime: runtimeFiles(wanted) });

const chooseFolder = { label: 'Choose another folder…', run: () => useOwn(true) };

/** Throws what is the matter with the runtime of a preset, apart from Triangle's own not being on this computer yet. */
async function lookForRuntime({ runtime, target = '' }: ExportPreset): Promise<void> {
  if (runtime !== 'own') {
    if (runtimes.peek()[target] === undefined) await findRuntimes();
    if (runtimes.peek()[target] === undefined) throw new SolvableError(Object.keys(runtimes.peek()).length === 0 ? 'The editor’s own server doesn’t say which runtimes there are' : `Triangle has no runtime for ${target}`, { label: 'Own runtime…', run: () => useOwn() });
    return;
  }
  const own = await findOwn();
  if (own === null) throw new SolvableError('No runtime is chosen on this computer', { label: 'Choose a folder…', run: () => useOwn(true) });
  if (own.isClosed) throw new SolvableError(`The browser asks again before Triangle may read the folder ${own.folder.name}`, { label: 'Let it ask', fixes: true, run: openOwn }, chooseFolder);
  if (own.problem !== null) throw new SolvableError(own.problem, chooseFolder);
  if (own.runtime!.targets.some(({ id }) => id === target)) return;
  const system = systemOf(target);
  const other = programsFor(system).find(({ id }) => systemOf(id) === system);
  const lack = `${own.runtime!.name} ${own.runtime!.version} has no program ${other === undefined ? `for ${titleOf(system)}` : `“${target}”`}`;
  if (other !== undefined) throw new SolvableError(lack, { label: `Use “${other.title}”`, fixes: true, run: () => setPreset('target', other.id) }, chooseFolder);
  throw new SolvableError(`${lack}, only ${own.runtime!.targets.map(({ title }) => title).join(', ')}`, chooseFolder);
}

// What is known before an export

export interface Checked extends CheckedGame {
  readonly preset: ExportPreset;
  /** About as much as there will be, since nothing is packed yet. */
  readonly sizes: ReadonlyMap<string, number>;
  /** Files that a native game gets in another format. */
  readonly anew: readonly string[];
}

/** The last answer stays until the next one is there. An error is one of the editor itself. */
export const checked = signal<Checked | Error | null>(null);
export const isChecking = signal(false);
let turn = 0;

/** Looks at the project as it is now. What is asked for later wins. */
export async function check(): Promise<void> {
  const open = project.peek();
  if (open === null) return;
  const own = (turn += 1);
  const wanted = preset.peek();
  isChecking.value = true;
  let result: Checked | Error;
  try {
    // Dart is never downloaded without a question, and the scripts sheet asks it.
    if (usesDart(open.paths.peek()) && lacksDart(dartPlace.peek())) throw new SolvableError('The scripts in Dart can’t be checked, because Dart isn’t on this computer', { label: 'Download Dart…', run: getDart });
    if (isNative(wanted)) {
      await lookForRuntime(wanted);
      const { pack: _, ...options } = nativeOptionsOf(wanted);
      result = { ...(await checkNative({ ...(await forNative(open, wanted)), ...options, converts: true })), preset: wanted };
    } else {
      const { pack: _, copies: __, ...options } = optionsOf(wanted, {});
      result = { ...(await checkGame({ ...(await shared(open)), ...options })), preset: wanted, anew: [] };
    }
  } catch (error) {
    result = error instanceof Error ? error : new Error(String(error));
  }
  if (own !== turn) return;
  batch(() => { checked.value = result; isChecking.value = false; });
}

// The export itself

export interface Job {
  readonly preset: ExportPreset;
  readonly steps: readonly ExportStep[];
  /** When it began, in milliseconds. */
  readonly start: number;
  readonly end: number | null;
  readonly error: unknown;
  readonly game: ExportedGame | NativeGame | null;
  /** The name of what it makes. */
  readonly file: string;
  readonly isDebug: boolean;
  /** Which state of the project it has. */
  readonly version: number;
}
export const job = signal<Job | null>(null);
export const isExporting = computed(() => job.value !== null && job.value.end === null);

export interface Last { readonly at: number; readonly size: number; readonly file: string }
const lasts = kept<Readonly<Record<string, Last>>>('export.last', {});
export const last = computed((): Last | null => lasts.value[project.value?.info.id ?? ''] ?? null);

export const opensGame = kept('export.open', true);
export const showsFolder = kept('export.showFolder', false);

let stopping: AbortController | null = null;
export const cancel = (): void => stopping?.abort(new DOMException('The export was canceled', 'AbortError'));
beforeClose.push(() => { cancel(); batch(() => { job.value = null; checked.value = null; }); });

/** Lets the page show what has changed. A page that nobody sees draws nothing, so it doesn't wait for that. */
const nextFrame = (): Promise<void> => new Promise((resolve) => {
  const timer = setTimeout(resolve, 50);
  requestAnimationFrame(() => { clearTimeout(timer); setTimeout(resolve); });
});

/** The name of the file or the folder, with its ending. */
export const outputOf = (each: ExportPreset, open: OpenProject, isDebug = false): string => outputNameOf(each, open.settings.value.value.name, isDebug ? '-debug' : '');

/** Asks for Triangle's runtime if it isn't on this computer. False if someone would rather not download it. */
async function hasRuntime({ runtime, target = '' }: ExportPreset): Promise<boolean> {
  if (runtime === 'own') return true;
  // Someone can have taken it away since the editor has asked for it.
  await findRuntimes();
  const { place } = runtimes.peek()[target]!;
  if (place === 'none') throw new SolvableError('Triangle on the web can’t get its runtime by itself. Download it, unpack it, and choose its folder with “Own runtime…”', { label: 'Download', run: () => openDownload(target) }, { label: 'Own runtime…', run: () => useOwn(true) });
  return place === 'here' || askForRuntime(target);
}

/** A debug build is the same game with source maps, scripts that can be read, and `Debug`. */
export async function run(isDebug = false): Promise<void> {
  if (isExporting.peek()) return;
  const open = project.peek()!;
  const own = preset.peek();
  const wanted: ExportPreset = isDebug ? { ...own, minify: false, sourceMaps: true } : own;
  const make = makeOf(wanted);
  const isProgram = isNative(wanted);
  const file = outputOf(wanted, open, isDebug);
  if (make === 'folder' && !canBrowse(make)) throw new SolvableError('This browser can’t write to a folder of your computer. Chrome and Edge can', { label: 'Make a zip instead', fixes: true, run: () => { setPreset('make', 'zip'); return run(isDebug); } });
  // The browser's own questions have to come right after the click.
  if (isProgram && wanted.runtime === 'own' && ownRuntime.peek()?.isClosed === true) await openOwn();
  await prepare(own.name, make, file);
  if (isProgram) {
    await lookForRuntime(wanted);
    if (!(await hasRuntime(wanted)) || isExporting.peek()) return;
  }
  const stop = (stopping = new AbortController());
  const packer = startPacker();
  stop.signal.addEventListener('abort', () => packer.end());
  const set = (change: Partial<Job>): void => { if (stopping === stop) job.value = { ...job.peek()!, ...change }; };
  job.value = { preset: own, steps: [], start: Date.now(), end: null, error: null, game: null, file, isDebug, version: open.history.version.peek() };
  let where: string | null = null;
  let size = 0;
  try {
    /** Writes the files, or those of them that are asked for. `program` is the one that starts a native game. */
    const write = (program?: string) => ({
      text: `Write ${file}`,
      async run({ files }: { readonly files: ReadonlyMap<string, Bytes> }) {
        if (make === 'folder') {
          where = await writeFolder(own.name, file, files, program === undefined ? ['index.html', 'engine', 'game'] : [NOTICES]);
          size = [...files.values()].reduce((total, { length }) => total + length, 0);
          return;
        }
        const data = make === 'html' ? files.get('index.html')! : make === 'program' ? files.get(program!)! : await zip(files, { programs: program === undefined ? [] : [program] });
        stop.signal.throwIfAborted();
        size = data.length;
        where = await writeOne(own.name, make, file, data);
      },
    });
    const common = { signal: stop.signal, onSteps: async (steps: readonly ExportStep[]) => { set({ steps }); await nextFrame(); } };
    const game = isProgram
      ? await exportNative({
        ...(await forNative(open, wanted)), ...nativeOptionsOf(wanted, { pack: packer }), ...common,
        write: {
          text: `Write ${file}`,
          async run(made) {
            const beside = [...made.files.keys()].filter((path) => path !== made.program && path !== NOTICES);
            if (make === 'program' && beside.length > 0) throw new SolvableError(`${runtimeName(wanted)} needs files beside its program: ${beside.join(', ')}`, { label: 'Make a zip instead', fixes: true, run: () => { setPreset('make', undefined); return run(isDebug); } });
            await write(made.program).run(made);
          },
        },
      })
      : await exportGame({ ...(await shared(open)), ...optionsOf(wanted, { pack: packer, brotli: packer.compressBrotli }), ...common, write: write() });
    set({ game, end: Date.now() });
    lasts.value = { ...lasts.peek(), [open.info.id]: { at: Date.now(), size, file } };
    void ('program' in game ? finishNative(game, file, wanted, where) : finish(game, file, make, where));
  } catch (error) {
    if (stop.signal.aborted) {
      if (stopping === stop) job.value = null;
      return;
    }
    if (!(error instanceof ExportError)) console.error(error);
    set({ error, end: Date.now() });
    // The Export window says it itself, with all that helps.
    if (workspace.peek() !== 'Export') toast('bad', 'Export failed', messageOf(error), { label: 'Try again', run: () => run(isDebug) }, { label: 'Open the Export window', run: () => { workspace.value = 'Export'; } });
  } finally {
    packer.end();
  }
}

const NOTICES = 'THIRD-PARTY-NOTICES.txt';

const isShown = async (file: string, where: string | null): Promise<boolean> => showsFolder.peek() && canShowFolder() && where === null && (await showFolder(file));
const showIt = (file: string, where: string | null, wasShown: boolean): readonly Action[] => (canShowFolder() && where === null && !wasShown ? [{ label: 'Show the folder', run: () => showOrTell(file) }] : []);
const placeOf = (where: string | null): string => (where === null ? 'It is in the downloads of your browser.' : `It is in ${where}.`);

/** Says how to start a native game, since no page can do that. */
async function finishNative({ program }: NativeGame, file: string, wanted: ExportPreset, where: string | null): Promise<void> {
  const make = makeOf(wanted);
  const [name, system] = [make === 'program' ? file : program, systemOf(wanted.target)];
  // Only a zip can say that a file is a program.
  const allow = system === 'windows' || make === 'zip' ? '' : ` Your system starts it after “chmod +x ${/\s/.test(name) ? `'${name}'` : name}”.`;
  const start = make === 'program' ? 'The whole game is in it.' : `${make === 'zip' ? 'Unpack it, and start' : 'Start'} “${name}”${make === 'zip' ? '' : ' in it'}.`;
  toast('good', `Exported ${file}`, `${placeOf(where)} ${start}${allow}`, ...showIt(file, where, await isShown(file, where)));
}

/** What someone has asked for after the export. */
async function finish(game: ExportedGame, file: string, make: Make, where: string | null): Promise<void> {
  const isOpen = opensGame.peek() && (await openGame(game));
  const wasShown = await isShown(file, where);
  const place = placeOf(where);
  toast('good', `Exported ${file}`, make === 'html' ? place : `${place} ${make === 'zip' ? 'Unpack it on a web server, or upload it to a site for games.' : 'Put the folder on any web server.'}`,
    ...(isOpen ? [] : [{ label: 'Open the game', run: () => openOrTell(game) }]), ...showIt(file, where, wasShown));
}

/** False if the browser didn't allow the new tab, as some do when the click is long ago. */
async function openGame(game: ExportedGame): Promise<boolean> {
  const address = URL.createObjectURL(new Blob([await game.asPage()], { type: 'text/html' }));
  const page = window.open(address, '_blank');
  // The tab needs it until it has read the page.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
  return page !== null;
}
const openOrTell = async (game: ExportedGame): Promise<void> => { if (!(await openGame(game))) throw new Error('The browser doesn’t let the editor open a tab. Allow it in the address bar, or open the exported file yourself'); };

/** Only the server of the editor can open a folder, and only if it runs on this computer. */
export const canShowFolder = (): boolean => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

async function showFolder(file: string): Promise<boolean> {
  const response = await fetch(new URL('show-download', document.baseURI), { method: 'POST', body: file }).catch(() => null);
  return response?.ok ?? false;
}
/** The game itself is only there until the editor is closed. */
const lastPage = (): ExportedGame | null => { const game = job.value?.game ?? null; return game !== null && 'asPage' in game ? game : null; };
export const canOpenLast = (): boolean => lastPage() !== null;
export const openLast = (): Promise<void> => openOrTell(lastPage()!);
export const showLast = (): Promise<void> => showOrTell(last.peek()!.file);

const showOrTell = async (file: string): Promise<void> => { if (!(await showFolder(file))) throw new Error(`${file} isn’t in the Downloads folder of this computer. The browser may have another folder for downloads`); };

/** How large the last export was in all, or about how large the next one will be. */
export const room = computed((): { readonly sizes: ReadonlyMap<string, number>; readonly total: number; readonly isExact: boolean } | null => {
  const done = job.value;
  if (done?.game != null && done.preset === preset.value && done.version === project.value?.history.version.value) return { sizes: done.game.sizes, total: sum(done.game.sizes), isExact: true };
  const known = checked.value;
  if (known === null || known instanceof Error) return null;
  // In one HTML file, all but the scripts and the engine's code is written with 64 letters.
  const isPage = makeOf(known.preset) === 'html';
  const sizes = isPage ? new Map([...known.sizes].map(([path, size]) => [path, path.endsWith('.js') ? size : Math.ceil(size / 3) * 4] as const)) : known.sizes;
  return { sizes, total: sum(sizes), isExact: false };
});
