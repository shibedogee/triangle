/** The runtimes that native games are made with: whether Triangle's own is on this computer, getting it, and those of others. */
import { batch, type Signal, signal } from '@preact/signals';
import type { ExportPreset } from 'triangle/files';
import { type FileSource, type NativeRuntime, type NativeTarget, readRuntime, systemOf } from '@triangle/export';
import type { RuntimeState } from '@triangle/native/runtime';
import { chooseFiles } from '../files.ts';
import { downloadBy } from '../server-download.ts';
import { askForFolder, type Bytes, canOpenFolders, fileIn, keepFolder, type KeptFolder, keptFolder, mayRead, pickToRead } from '../project/store.ts';
import { messageOf } from '../state.ts';

/** What people call the systems, by the beginning of a target. */
const SYSTEMS: Readonly<Record<string, string>> = { web: 'Web', windows: 'Windows', linux: 'Linux', macos: 'macOS' };
export const titleOf = (system: string): string => SYSTEMS[system] ?? system;
/** Those that Triangle has a runtime for. */
export const OWN_SYSTEMS = ['windows', 'linux'];

// Triangle's own runtime

const addressOf = (path: string): string => new URL(`native/${path}`, document.baseURI).href;

/** By their targets, and empty until the server has said it. */
export const runtimes: Signal<Readonly<Record<string, RuntimeState>>> = signal({});

/** Asks the server which are there. Another window can have got one since the last time. */
export async function findRuntimes(): Promise<void> {
  const found = await fetch(addressOf('state.json'), { cache: 'no-store' }).then(async (response) => (response.ok ? ((await response.json()) as typeof runtimes.value) : null)).catch(() => null);
  if (found !== null) runtimes.value = found;
}

/** A download that goes on, or how it failed, by the target. */
interface Getting { readonly progress: readonly [bytes: number, all: number] | null; readonly problem: string | null }
export const getting: Signal<Readonly<Record<string, Getting>>> = signal({});
const stopping = new Map<string, AbortController>();
export const stopGetting = (target: string): void => stopping.get(target)?.abort();

/** Lets the editor's own server download the runtime for a target. False if it was canceled or has failed, which `getting` says. */
export async function getRuntime(target: string): Promise<boolean> {
  if (stopping.has(target)) return false;
  const stop = new AbortController();
  stopping.set(target, stop);
  const set = (now: Getting): void => { getting.value = { ...getting.peek(), [target]: now }; };
  set({ progress: [0, runtimes.peek()[target]?.size ?? 1], problem: null });
  try {
    await downloadBy(addressOf(`install/${target}`), (...progress) => set({ progress, problem: null }), stop.signal);
    batch(() => {
      set({ progress: null, problem: null });
      runtimes.value = { ...runtimes.peek(), [target]: { ...runtimes.peek()[target]!, place: 'here' } };
    });
    return true;
  } catch (error) {
    set({ progress: null, problem: stop.signal.aborted ? null : messageOf(error) });
    return false;
  } finally {
    stopping.delete(target);
  }
}

/** Where the zip is, for an editor whose server can't download it. */
export const openDownload = (target: string): void => void window.open(runtimes.peek()[target]!.address, '_blank', 'noopener');

/** Its files. What it is made for is known before it is there. */
const triangles = (target: string): FileSource => ({
  list: async () => [],
  async read(path) {
    if (path === 'runtime.json') return new TextEncoder().encode(JSON.stringify(runtimes.peek()[target]!.runtime));
    const response = await fetch(addressOf(`runtime/${target}/${path}`));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(await response.text());
    return new Uint8Array(await response.arrayBuffer());
  },
  sizeOf: async () => runtimes.peek()[target]!.inGame,
});

/** What is asked before a download, if someone exports without the runtime. */
export const runtimeQuestion: Signal<{ readonly target: string; readonly answer: (isThere: boolean) => void } | null> = signal(null);
export const askForRuntime = (target: string): Promise<boolean> => new Promise((resolve) => {
  runtimeQuestion.value = { target, answer: (isThere) => { runtimeQuestion.value = null; resolve(isThere); } };
});

// A runtime of one's own

export interface OwnRuntime {
  readonly folder: KeptFolder;
  /** Null if it can't be read, for one of the two reasons below. */
  readonly runtime: NativeRuntime | null;
  readonly problem: string | null;
  /** The browser wants to ask again before the page may read it. */
  readonly isClosed: boolean;
}
/** The one that was chosen last on this computer. */
export const ownRuntime: Signal<OwnRuntime | null> = signal(null);

const bytesIn = async (folder: KeptFolder, path: string): Promise<Bytes | null> => {
  const file = await fileIn(folder, path);
  return file === null ? null : new Uint8Array(await file.arrayBuffer());
};
const filesOf = (folder: KeptFolder): FileSource => ({
  list: async () => [],
  read: (path) => bytesIn(folder, path),
  sizeOf: async (path) => (await fileIn(folder, path))?.size ?? null,
});

async function lookAt(folder: KeptFolder): Promise<OwnRuntime> {
  if (folder.handle !== undefined && !(await mayRead(folder.handle))) return { folder, runtime: null, problem: null, isClosed: true };
  try {
    return { folder, runtime: await readRuntime(filesOf(folder)), problem: null, isClosed: false };
  } catch (error) {
    return { folder, runtime: null, problem: (error as Error).name === 'NotFoundError' ? `The folder ${folder.name} isn’t there any more` : messageOf(error), isClosed: false };
  }
}

/** Looks at the folder again, since whoever makes a runtime builds it anew. */
export async function findOwn(): Promise<OwnRuntime | null> {
  const folder = ownRuntime.peek()?.folder ?? (await keptFolder('runtime'));
  const found = folder === null ? null : await lookAt(folder);
  // Nothing has to be shown anew if nothing has changed.
  if (JSON.stringify(found) !== JSON.stringify(ownRuntime.peek())) ownRuntime.value = found;
  return found;
}

/** Lets the browser ask whether the page may read the folder, which only works right after a click. */
export async function openOwn(): Promise<void> {
  const { handle } = ownRuntime.peek()!.folder;
  if (handle !== undefined) await askForFolder(handle, 'read');
  await findOwn();
}

/** Lets someone choose a folder. False if there was none. */
export async function chooseOwn(): Promise<boolean> {
  let folder: KeptFolder;
  if (canOpenFolders()) folder = await pickToRead('triangle-runtime');
  else {
    const files = await chooseFiles({ folder: true });
    if (files.length === 0) return false;
    folder = { name: files[0]!.webkitRelativePath.split('/')[0]!, files: new Map(files.map((file) => [file.webkitRelativePath.split('/').slice(1).join('/'), file])) };
  }
  const found = await lookAt(folder);
  const { files } = folder;
  if (files !== undefined && found.runtime !== null) {
    // The browser gets a copy of the files, so only of those that belong to it.
    const { notices, targets } = found.runtime;
    const wanted = ['runtime.json', ...(notices === null ? [] : [notices]), ...targets.flatMap(({ id, files: names }) => names.map((name) => `${id}/${name}`))];
    folder = { name: folder.name, files: new Map(wanted.flatMap((path) => (files.has(path) ? [[path, files.get(path)!] as const] : []))) };
  }
  await keepFolder('runtime', folder);
  ownRuntime.value = { ...found, folder };
  return true;
}

/** Its programs for a system, with those for systems that have no button of their own. */
export const programsFor = (system: string, targets: readonly NativeTarget[] = ownRuntime.value?.runtime?.targets ?? []): readonly NativeTarget[] =>
  [...targets.filter(({ id }) => systemOf(id) === system), ...targets.filter(({ id }) => systemOf(id) !== system && !OWN_SYSTEMS.includes(systemOf(id)))];

// Both

/** The name of the runtime that a preset uses, with its version. */
export function runtimeName({ runtime, target }: ExportPreset): string {
  if (runtime !== 'own') return `Triangle ${runtimes.value[target!]?.version ?? ''}`.trimEnd();
  const own = ownRuntime.value?.runtime ?? null;
  return own === null ? 'Own runtime' : `${own.name} ${own.version}`;
}
export const runtimeFiles = ({ runtime, target }: ExportPreset): FileSource => (runtime === 'own' ? filesOf(ownRuntime.peek()!.folder) : triangles(target!));
