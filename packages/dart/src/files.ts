/** Gets the files that Dart publishes for web pages. Only for Node. */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

export const VERSION = '3.14.5';
const ADDRESS = `https://storage.googleapis.com/dart-archive/channels/stable/release/${VERSION}/dartpad/dartpad.zip`;
const SHA256 = 'e82b1461daf9e130fce97c0f07b52a9ba98f355289dfa651b69b7bbc24b58a41';
/** The compiler for playing and the language server, Dart's libraries for these two, and the same for the game, each with its SHA-256. */
const SUMS = {
  'worker.js': '84d633a69e12f96cb61a46aac4f95e664cd9d779875665795ab701e80892dd21',
  'worker.wasm': 'cb4e1b7821a00bdc48eeda8d96bf2f560e7dbfcc7b51ec35e7f63a48902ccf85',
  'sdk.tar': '5d4570cd699e54c666c886f25d75ded2780f0f6811dec5e1e15cb3758418aca6',
  'dart_sdk.js': 'db9fcf308cd19852a44c1a40daf3978ff28c396088934c35b70bb7a57965ee7c',
} as const;
export const PUBLISHED = Object.keys(SUMS) as readonly (keyof typeof SUMS)[];
/** The compiler for exported games, which is a part of this repository. Some servers don't know the ending `.mjs`. */
export const OWN = { 'dart2js.js': 'dart2js.mjs', 'dart2js.wasm': 'dart2js.wasm', 'dart2js_platform.dill': 'dart2js_platform.dill' } as const;

/** Where programs keep what they can get again. The installer deletes the same folder when it takes Triangle away. */
function caches(): string {
  const { LOCALAPPDATA = '', XDG_CACHE_HOME = '' } = process.env;
  if (process.platform === 'win32') return isAbsolute(LOCALAPPDATA) ? LOCALAPPDATA : join(homedir(), 'AppData/Local');
  if (process.platform === 'darwin') return join(homedir(), 'Library/Caches');
  return isAbsolute(XDG_CACHE_HOME) ? XDG_CACHE_HOME : join(homedir(), '.cache');
}

/** All copies of Triangle on this computer share it, so a new one doesn't download Dart again. It has a folder for each version. */
const store = join(caches(), 'Triangle/dart');
const folder = join(store, VERSION);
/** Up to version 1.0, each copy of Triangle had its own. */
const former = join(import.meta.dirname, '../../../.cache/dart');
/** What is downloaded, in bytes, until the server says it. */
const SIZE = 40_359_367;

/**
 * Where Dart is for a page with the editor, as `dart/state.json` says it: on this computer, on the web server with the
 * editor, to be downloaded first, there in another version than this Triangle needs, or nowhere, since this copy of the editor was built without it.
 */
export type DartPlace = 'here' | 'online' | 'missing' | 'old' | 'none';

/** The files that were right when they were read, by their folder, sizes and times. */
let checked = '';

/** Whether this folder has the files of this version. They are only read when they have changed, which takes a moment. */
function isRight(place: string): boolean {
  try {
    const now = [place, ...PUBLISHED.map((name) => { const { size, mtimeMs } = statSync(join(place, name)); return `${size} ${mtimeMs}`; })].join();
    if (now === checked) return true;
    if (!PUBLISHED.every((name) => createHash('sha256').update(readFileSync(join(place, name))).digest('hex') === SUMS[name])) return false;
    checked = now;
    return true;
  } catch {
    return false;
  }
}

/** Takes over what a Triangle up to version 1.0 has downloaded into its own folder. */
function adopt(): boolean {
  const own = join(former, VERSION);
  if (!isRight(own)) return false;
  try {
    mkdirSync(store, { recursive: true });
    rmSync(folder, { recursive: true, force: true });
    try {
      renameSync(own, folder);
    } catch {
      // It can be on another disk.
      cpSync(own, folder, { recursive: true });
      rmSync(own, { recursive: true, force: true });
    }
    for (const each of [former, dirname(former)]) if (readdirSync(each).length === 0) rmdirSync(each);
  } catch {
    // What counts is whether it is there now.
  }
  return isRight(folder);
}

/** Whether the files that Dart publishes are on this computer, in the version that this Triangle needs and as Dart made them. */
export const isInstalled = (): boolean => isRight(folder) || adopt();

/** Whether they are there, or only those of another version, or none. */
export function dartPlace(): 'here' | 'old' | 'missing' {
  if (isInstalled()) return 'here';
  return existsSync(store) && readdirSync(store).some((name) => /^\d/.test(name) && name !== VERSION) ? 'old' : 'missing';
}

type OnProgress = (bytes: number, all: number) => void;

/** The download that is going on. All who ask for it share it, and it stops when nobody wants it any longer. */
let current: { readonly done: Promise<void>; readonly wants: Map<object, OnProgress>; readonly stop: AbortController; at: readonly [bytes: number, all: number] } | null = null;

/** Downloads the files if the right ones aren't there yet: 40 MB, once for each version. */
export async function install(onProgress: OnProgress = () => {}, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (isInstalled()) return;
  if (current === null) {
    const [wants, stop] = [new Map<object, OnProgress>(), new AbortController()];
    const own = {
      wants, stop, at: [0, SIZE] as readonly [number, number],
      done: download((...at) => { own.at = at; for (const each of wants.values()) each(...at); }, stop.signal).finally(() => { if (current === own) current = null; }),
    };
    current = own;
  }
  const { done, wants, stop, at } = current;
  const key = {};
  wants.set(key, onProgress);
  onProgress(...at);
  const left = new Promise<never>((_, reject) => {
    signal?.addEventListener('abort', () => {
      wants.delete(key);
      if (wants.size === 0) { stop.abort(); if (current?.done === done) current = null; }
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
    const reason = error instanceof Error ? ((error.cause as Error | undefined)?.message ?? error.message) : String(error);
    throw new Error(`Dart couldn’t be downloaded from storage.googleapis.com. Is there an internet connection? (${reason})`);
  }
}

async function download(onProgress: OnProgress, signal: AbortSignal): Promise<void> {
  console.log(`Getting Dart ${VERSION}, 40 MB. All copies of Triangle on this computer use it.`);
  const response = await fetch(ADDRESS, { signal });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  const all = Number(response.headers.get('Content-Length')) || SIZE;
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for await (const part of response.body!) {
    parts.push(part);
    bytes += part.length;
    onProgress(bytes, all);
  }
  const data = Buffer.concat(parts);
  if (createHash('sha256').update(data).digest('hex') !== SHA256) throw new Error('the file isn’t the one that it should be');
  const files = unzip(data, PUBLISHED.map((name) => `dartpad/${name}`));
  signal.throwIfAborted();
  // It gets its place when it is complete.
  await mkdir(store, { recursive: true });
  const draft = await mkdtemp(join(store, 'part-'));
  for (const name of PUBLISHED) await writeFile(join(draft, name), files.get(`dartpad/${name}`)!);
  await rm(folder, { recursive: true, force: true });
  await rename(draft, folder);
  // Other versions, and what was left when a download ended halfway. It is no harm if one of them is in use and stays.
  for (const name of readdirSync(store)) if (name !== VERSION) await rm(join(store, name), { recursive: true, force: true }).catch(() => {});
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

/** One of the files that a page needs for Dart, or null if there is no such file. It never downloads any: people are asked before that. */
export async function dartFile(name: string): Promise<Buffer | null> {
  if (Object.hasOwn(OWN, name)) return readFile(new URL(`../dart2js/${OWN[name as keyof typeof OWN]}`, import.meta.url));
  if (!(PUBLISHED as readonly string[]).includes(name)) return null;
  if (!isInstalled()) throw new Error('Dart isn’t on this computer yet');
  return readFile(join(folder, name));
}

/** Incline for Dart, and Dart's license, for the page. */
export async function inclineFiles(): Promise<{ readonly files: Readonly<Record<string, string>>; readonly license: string }> {
  const text = (path: string): Promise<string> => readFile(new URL(path, import.meta.url), 'utf8');
  const [incline, bridge, license] = await Promise.all([text('../../incline/dart/lib/incline.dart'), text('../../incline/dart/lib/src/bridge.dart'), text('../LICENSE-DART.txt')]);
  return { license, files: { 'incline.dart': incline, 'src/bridge.dart': bridge } };
}
