/** Triangle's own runtime for native games: where it is downloaded from, and its files. Only for Node. */
import { Download, type OnProgress, type Place } from '@triangle/downloads';
import published from './published.json' with { type: 'json' };

/** Each of them is a runtime folder of its own, which has the program for one system. `runtimes/sdl/build.ts` writes the list. */
export type RuntimeTarget = keyof typeof published.targets;

const downloads = Object.fromEntries(Object.entries(published.targets).map(([id, { title, size, sha256, files }]) => [id, new Download({
  ...{ name: `The runtime for ${title}`, folder: `runtime/${id}`, version: published.version, size, sha256, files },
  address: `https://github.com/shibedogee/triangle/releases/download/v${published.version}/triangle-runtime-${id}.zip`,
})])) as Readonly<Record<RuntimeTarget, Download>>;

export const isTarget = (id: string): id is RuntimeTarget => Object.hasOwn(downloads, id);

/** What the editor knows about a runtime, as `native/state.json` says it. */
export interface RuntimeState {
  readonly title: string;
  readonly version: string;
  /** Where to get it, and how many bytes that are. */
  readonly address: string;
  readonly size: number;
  /** How many bytes of it a game has. */
  readonly inGame: number;
  /** What its `runtime.json` says, also before it is there. */
  readonly runtime: object;
  /** `none` is a server that can't download anything. */
  readonly place: Place | 'none';
}

export const runtimeStates = (canDownload = true): Readonly<Record<RuntimeTarget, RuntimeState>> =>
  Object.fromEntries(Object.entries(downloads).map(([id, download]) => {
    const { version, address, size } = download.wanted;
    const { title, inGame, runtime } = published.targets[id as RuntimeTarget];
    return [id, { ...{ title, version, address, size, inGame, runtime }, place: canDownload ? download.place() : 'none' }];
  })) as Record<RuntimeTarget, RuntimeState>;

export const installRuntime = (target: RuntimeTarget, onProgress?: OnProgress, signal?: AbortSignal): Promise<void> => downloads[target].install(onProgress, signal);

/** A file of a runtime folder, or null if it has none with this name. */
export const runtimeFile = async (target: RuntimeTarget, path: string): Promise<Uint8Array<ArrayBuffer> | null> =>
  Object.hasOwn(downloads[target].wanted.files, path) ? new Uint8Array(await downloads[target].read(path)) : null;
