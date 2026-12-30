/** Exports the open project, and looks at it before that. */
import { batch, computed, signal } from '@preact/signals';
import { checkGame, type CheckedGame, type ExportedGame, exportGame, ExportError, type ExportOptions, type ExportStep, type FileSource, optionsOf, zip } from '@triangle/export';
import { exportTools, getDart } from '../scripts/dart.ts';
import { dartPlace, lacksDart, usesDart } from '../scripts/dart-install.ts';
import { esbuild } from '../scripts/build.ts';
import { checkGlsl } from '../shader/gl-check.ts';
import { startNaga } from '../shader/naga.ts';
import type { Bytes } from '../project/store.ts';
import type { OpenProject } from '../project/project.ts';
import { beforeClose, kept, messageOf, project, SolvableError, toast, workspace } from '../state.ts';
import { startPacker } from './packer.ts';
import { canBrowse, prepare, writeFolder, writeOne } from './places.ts';
import { ENDINGS, type ExportPreset, type Make, nameFor, preset, setPreset } from './presets.ts';

/** The built engine lies beside the editor, and never changes while the editor is open. */
const loaded = new Map<string, Promise<Bytes>>();
const engine: FileSource = {
  list: async () => JSON.parse(new TextDecoder().decode(await load('engine/list.json'))) as string[],
  read: (path) => load(`engine/${path}`),
};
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

/** What each build of a game needs from the editor. */
export async function shared(open: OpenProject): Promise<Pick<ExportOptions, 'esbuild' | 'dart' | 'engine' | 'checkGlsl' | 'source'>> {
  const [compiler] = await Promise.all([esbuild(), startNaga()]);
  return { esbuild: compiler, dart: exportTools, engine, checkGlsl, source: sourceOf(open) };
}

// What is known before an export

export interface Checked extends CheckedGame {
  readonly preset: ExportPreset;
  /** About as much as there will be, since nothing is packed yet. */
  readonly sizes: ReadonlyMap<string, number>;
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
    const { pack: _, copies: __, ...options } = optionsOf(wanted, {});
    result = { ...(await checkGame({ ...(await shared(open)), ...options })), preset: wanted };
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
  readonly game: ExportedGame | null;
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
export const outputOf = (each: ExportPreset, open: OpenProject, isDebug = false): string =>
  `${nameFor(each, open.settings.value.value)}${isDebug ? '-debug' : ''}${ENDINGS[each.make ?? 'html']}`;

/** A debug build is the same game with source maps, scripts that can be read, and `Debug`. */
export async function run(isDebug = false): Promise<void> {
  if (isExporting.peek()) return;
  const open = project.peek()!;
  const own = preset.peek();
  const wanted: ExportPreset = isDebug ? { ...own, minify: false, sourceMaps: true } : own;
  const make: Make = wanted.make ?? 'html';
  const file = outputOf(wanted, open, isDebug);
  if (make === 'folder' && !canBrowse(make)) throw new SolvableError('This browser can’t write to a folder of your computer. Chrome and Edge can', { label: 'Make a zip instead', fixes: true, run: () => { setPreset('make', 'zip'); return run(isDebug); } });
  // The browser's own questions have to come right after the click.
  await prepare(own.name, make, file);
  const stop = (stopping = new AbortController());
  const packer = startPacker();
  stop.signal.addEventListener('abort', () => packer.end());
  const set = (change: Partial<Job>): void => { if (stopping === stop) job.value = { ...job.peek()!, ...change }; };
  job.value = { preset: own, steps: [], start: Date.now(), end: null, error: null, game: null, file, isDebug, version: open.history.version.peek() };
  let where: string | null = null;
  let size = 0;
  try {
    const game = await exportGame({
      ...(await shared(open)), ...optionsOf(wanted, { pack: packer, brotli: packer.compressBrotli }), signal: stop.signal,
      onSteps: async (steps) => { set({ steps }); await nextFrame(); },
      write: {
        text: `Write ${file}`,
        async run({ files }) {
          if (make === 'folder') {
            where = await writeFolder(own.name, file, files);
            size = [...files.values()].reduce((total, { length }) => total + length, 0);
            return;
          }
          const data = make === 'html' ? files.get('index.html')! : await zip(files);
          stop.signal.throwIfAborted();
          size = data.length;
          where = await writeOne(own.name, make, file, data);
        },
      },
    });
    set({ game, end: Date.now() });
    lasts.value = { ...lasts.peek(), [open.info.id]: { at: Date.now(), size, file } };
    void finish(game, file, make, where);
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

/** What someone has asked for after the export. */
async function finish(game: ExportedGame, file: string, make: Make, where: string | null): Promise<void> {
  const isOpen = opensGame.peek() && (await openGame(game));
  const wasShown = showsFolder.peek() && canShowFolder() && where === null && (await showFolder(file));
  const place = where === null ? 'It is in the downloads of your browser.' : `It is in ${where}.`;
  toast('good', `Exported ${file}`, make === 'html' ? place : `${place} ${make === 'zip' ? 'Unpack it on a web server, or upload it to a site for games.' : 'Put the folder on any web server.'}`,
    ...(isOpen ? [] : [{ label: 'Open the game', run: () => openOrTell(game) }]), ...(canShowFolder() && where === null && !wasShown ? [{ label: 'Show the folder', run: () => showOrTell(file) }] : []));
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
export const canOpenLast = (): boolean => job.value?.game != null;
export const openLast = (): Promise<void> => openOrTell(job.peek()!.game!);
export const showLast = (): Promise<void> => showOrTell(last.peek()!.file);

const showOrTell = async (file: string): Promise<void> => { if (!(await showFolder(file))) throw new Error(`${file} isn’t in the Downloads folder of this computer. The browser may have another folder for downloads`); };

/** How large the last export was in all, or about how large the next one will be. */
export const room = computed((): { readonly sizes: ReadonlyMap<string, number>; readonly total: number; readonly isExact: boolean } | null => {
  const done = job.value;
  if (done?.game != null && done.preset === preset.value && done.version === project.value?.history.version.value) return { sizes: done.game.sizes, total: sum(done.game.sizes), isExact: true };
  const known = checked.value;
  if (known === null || known instanceof Error) return null;
  // In one HTML file, all but the scripts and the engine's code is written with 64 letters.
  const isPage = (known.preset.make ?? 'html') === 'html';
  const sizes = isPage ? new Map([...known.sizes].map(([path, size]) => [path, path.endsWith('.js') ? size : Math.ceil(size / 3) * 4] as const)) : known.sizes;
  return { sizes, total: sum(sizes), isExact: false };
});
