/** Gets the files that Dart publishes for web pages. Only for Node. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

export const VERSION = '3.14.5';
const ADDRESS = `https://storage.googleapis.com/dart-archive/channels/stable/release/${VERSION}/dartpad/dartpad.zip`;
const SHA256 = 'e82b1461daf9e130fce97c0f07b52a9ba98f355289dfa651b69b7bbc24b58a41';
/** The compiler for playing and the language server, Dart's libraries for these two, and the same for the game. */
export const PUBLISHED = ['worker.js', 'worker.wasm', 'sdk.tar', 'dart_sdk.js'] as const;
/** The compiler for exported games, which is a part of this repository. Some servers don't know the ending `.mjs`. */
export const OWN = { 'dart2js.js': 'dart2js.mjs', 'dart2js.wasm': 'dart2js.wasm', 'dart2js_platform.dill': 'dart2js_platform.dill' } as const;

const folder = join(import.meta.dirname, '../../../.cache/dart', VERSION);
/** What is downloaded, in bytes, until the server says it. */
const SIZE = 40_359_367;

/**
 * Where Dart is for a page with the editor, as `dart/state.json` says it: on this computer, on the web server with the
 * editor, to be downloaded first, or nowhere, since this copy of the editor was built without it.
 */
export type DartPlace = 'here' | 'online' | 'missing' | 'none';

/** Whether the files that Dart publishes are on this computer. */
export const isInstalled = (): boolean => PUBLISHED.every((name) => existsSync(join(folder, name)));

type OnProgress = (bytes: number, all: number) => void;

/** The download that is going on. All who ask for it share it, and it stops when nobody wants it any longer. */
let current: { readonly done: Promise<void>; readonly wants: Map<object, OnProgress>; readonly stop: AbortController; at: readonly [bytes: number, all: number] } | null = null;

/** Downloads the files if they aren't there yet: 40 MB, once for each version. */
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

let drafts = 0;

async function download(onProgress: OnProgress, signal: AbortSignal): Promise<void> {
  console.log(`Getting Dart ${VERSION}, 40 MB. This happens only once.`);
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
  const draft = `${folder}.part${(drafts += 1)}`;
  await rm(draft, { recursive: true, force: true });
  await mkdir(draft, { recursive: true });
  for (const name of PUBLISHED) await writeFile(join(draft, name), files.get(`dartpad/${name}`)!);
  await rm(folder, { recursive: true, force: true });
  await rename(draft, folder);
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
