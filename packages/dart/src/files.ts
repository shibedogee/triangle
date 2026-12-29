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
let ready: Promise<void> | null = null;

/** Downloads them if they aren't there yet: 40 MB, once for each version. */
export function getPublished(): Promise<void> {
  ready ??= (PUBLISHED.every((name) => existsSync(join(folder, name))) ? Promise.resolve() : download()).catch((error: unknown) => {
    // The next one tries again.
    ready = null;
    const reason = error instanceof Error ? ((error.cause as Error | undefined)?.message ?? error.message) : String(error);
    throw new Error(`Dart couldn't be downloaded from storage.googleapis.com: ${reason}`);
  });
  return ready;
}

async function download(): Promise<void> {
  console.log(`Getting Dart ${VERSION}, 40 MB. This happens only once.`);
  const response = await fetch(ADDRESS);
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== SHA256) throw new Error('the file isn’t the one that it should be');
  const files = unzip(data, PUBLISHED.map((name) => `dartpad/${name}`));
  // It gets its place when it is complete.
  const draft = `${folder}.part`;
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

/** One of the files that a page needs for Dart, or null if there is no such file. */
export async function dartFile(name: string): Promise<Buffer | null> {
  if (Object.hasOwn(OWN, name)) return readFile(new URL(`../dart2js/${OWN[name as keyof typeof OWN]}`, import.meta.url));
  if (!(PUBLISHED as readonly string[]).includes(name)) return null;
  await getPublished();
  return readFile(join(folder, name));
}

/** Incline for Dart, and Dart's license, for the page. */
export async function inclineFiles(): Promise<{ readonly files: Readonly<Record<string, string>>; readonly license: string }> {
  const text = (path: string): Promise<string> => readFile(new URL(path, import.meta.url), 'utf8');
  const [incline, bridge, license] = await Promise.all([text('../../incline/dart/lib/incline.dart'), text('../../incline/dart/lib/src/bridge.dart'), text('../LICENSE-DART.txt')]);
  return { license, files: { 'incline.dart': incline, 'src/bridge.dart': bridge } };
}
