/** Gets what not everybody needs, and what is too large to come along. Only for Node. */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

/** Where programs keep what they can get again. The installer deletes the same folders when it takes Triangle away. */
function caches(): string {
  const { LOCALAPPDATA = '', XDG_CACHE_HOME = '' } = process.env;
  if (process.platform === 'win32') return isAbsolute(LOCALAPPDATA) ? LOCALAPPDATA : join(homedir(), 'AppData/Local');
  if (process.platform === 'darwin') return join(homedir(), 'Library/Caches');
  return isAbsolute(XDG_CACHE_HOME) ? XDG_CACHE_HOME : join(homedir(), '.cache');
}

/** What is downloaded: a zip, and what of it is needed. */
export interface Wanted {
  /** What people call it, as the beginning of a sentence. */
  readonly name: string;
  /** Its folder in the one of Triangle, which has a folder for each version. */
  readonly folder: string;
  readonly version: string;
  readonly address: string;
  /** Of the zip, as `sha256` below. */
  readonly size: number;
  readonly sha256: string;
  /** Where the files are in the zip, with a slash at the end. Default at its top. */
  readonly inZip?: string;
  /** Each file by its path, with its SHA-256. */
  readonly files: Readonly<Record<string, string>>;
}

/** On this computer, there in another version than this Triangle needs, or not there. */
export type Place = 'here' | 'old' | 'missing';
export type OnProgress = (bytes: number, all: number) => void;

const hashOf = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** All copies of Triangle on this computer share what one of them has downloaded. */
export class Download {
  readonly wanted: Wanted;
  /** The folder of all versions, and the one of this version. */
  readonly store: string;
  readonly folder: string;
  /** The files that were right when they were read, by their folder, sizes and times. */
  #checked = '';
  /** The download that is going on. All who ask for it share it, and it stops when nobody wants it any longer. */
  #current: { readonly done: Promise<void>; readonly wants: Map<object, OnProgress>; readonly stop: AbortController; at: readonly [bytes: number, all: number] } | null = null;

  constructor(wanted: Wanted) {
    this.wanted = wanted;
    this.store = join(caches(), 'Triangle', wanted.folder);
    this.folder = join(this.store, wanted.version);
  }

  /** Whether a folder has the files of this version, as they were published. They are only read when they have changed, which takes a moment. */
  isRight(folder: string): boolean {
    const files = Object.entries(this.wanted.files);
    try {
      const now = [folder, ...files.map(([name]) => { const { size, mtimeMs } = statSync(join(folder, name)); return `${size} ${mtimeMs}`; })].join();
      if (now === this.#checked) return true;
      if (!files.every(([name, hash]) => hashOf(readFileSync(join(folder, name))) === hash)) return false;
      this.#checked = now;
      return true;
    } catch {
      return false;
    }
  }

  isInstalled(): boolean {
    return this.isRight(this.folder);
  }

  place(): Place {
    if (this.isInstalled()) return 'here';
    return existsSync(this.store) && readdirSync(this.store).some((name) => /^\d/.test(name) && name !== this.wanted.version) ? 'old' : 'missing';
  }

  /** One of the files. It never downloads any: people are asked before that. */
  read(name: string): Promise<Buffer> {
    if (!this.isInstalled()) throw new Error(`${this.wanted.name} isn’t on this computer yet`);
    return readFile(join(this.folder, name));
  }

  /** Downloads the files if the right ones aren't there yet, once for each version. */
  async install(onProgress: OnProgress = () => {}, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.isInstalled()) return;
    if (this.#current === null) {
      const [wants, stop] = [new Map<object, OnProgress>(), new AbortController()];
      const own = {
        wants, stop, at: [0, this.wanted.size] as readonly [number, number],
        done: this.#download((...at) => { own.at = at; for (const each of wants.values()) each(...at); }, stop.signal).finally(() => { if (this.#current === own) this.#current = null; }),
      };
      this.#current = own;
    }
    const { done, wants, stop, at } = this.#current;
    const key = {};
    wants.set(key, onProgress);
    onProgress(...at);
    const left = new Promise<never>((_, reject) => {
      signal?.addEventListener('abort', () => {
        wants.delete(key);
        if (wants.size === 0) { stop.abort(); if (this.#current?.done === done) this.#current = null; }
        reject(signal.reason as Error);
      }, { once: true });
    });
    // The other one of the two can still fail.
    done.catch(() => {});
    left.catch(() => {});
    try {
      await Promise.race([done, left]);
    } catch (error) {
      if (signal?.aborted) throw error;
      const failed = `${this.wanted.name} couldn’t be downloaded from ${new URL(this.wanted.address).hostname}`;
      // What `fetch` throws says no more than that it failed.
      const cause = error instanceof Error ? (error.cause as Error | undefined) : undefined;
      throw new Error(cause === undefined ? `${failed}: ${error instanceof Error ? error.message : String(error)}` : `${failed}. Is there an internet connection? (${cause.message})`);
    }
  }

  async #download(onProgress: OnProgress, signal: AbortSignal): Promise<void> {
    const { name, version, address, size, sha256, inZip = '', files: hashes } = this.wanted;
    console.log(`${name} ${version} is being downloaded from ${address}, ${Math.round(size / 1e6)} MB. All copies of Triangle on this computer use it.`);
    const response = await fetch(address, { signal });
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    const all = Number(response.headers.get('Content-Length')) || size;
    const parts: Uint8Array[] = [];
    let bytes = 0;
    for await (const part of response.body!) {
      parts.push(part);
      bytes += part.length;
      onProgress(bytes, all);
    }
    const data = Buffer.concat(parts);
    if (hashOf(data) !== sha256) throw new Error('the file isn’t the one that it should be');
    const names = Object.keys(hashes);
    const files = unzip(data, names.map((each) => inZip + each));
    signal.throwIfAborted();
    // It gets its place when it is complete.
    await mkdir(this.store, { recursive: true });
    const draft = await mkdtemp(join(this.store, 'part-'));
    for (const each of names) {
      await mkdir(dirname(join(draft, each)), { recursive: true });
      await writeFile(join(draft, each), files.get(inZip + each)!);
    }
    await rm(this.folder, { recursive: true, force: true });
    await rename(draft, this.folder);
    // Other versions, and what was left when a download ended halfway. It is no harm if one of them is in use and stays.
    for (const each of readdirSync(this.store)) if (each !== version) await rm(join(this.store, each), { recursive: true, force: true }).catch(() => {});
  }
}

/** Takes files out of a zip whose directory says where they are. */
function unzip(data: Buffer, names: readonly string[]): Map<string, Buffer> {
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const files = new Map<string, Buffer>();
  let at = data.readUInt32LE(end + 16);
  for (let count = data.readUInt16LE(end + 10); count > 0; count--) {
    const [method, size] = [data.readUInt16LE(at + 10), data.readUInt32LE(at + 20)];
    const [nameLength, extraLength, commentLength, entry] = [data.readUInt16LE(at + 28), data.readUInt16LE(at + 30), data.readUInt16LE(at + 32), data.readUInt32LE(at + 42)];
    const name = data.toString('utf8', at + 46, at + 46 + nameLength);
    if (names.includes(name)) {
      const start = entry + 30 + data.readUInt16LE(entry + 26) + data.readUInt16LE(entry + 28);
      const packed = data.subarray(start, start + size);
      files.set(name, method === 0 ? packed : inflateRawSync(packed));
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}
