/** Where Dart is kept, with small files instead of Dart's, and copies of `files.ts` as they are in several folders with Triangle. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { zip } from '../../export/src/zip.ts';

type Files = typeof import('../src/files.ts');

const NAMES = ['worker.js', 'worker.wasm', 'sdk.tar', 'dart_sdk.js'];
const source = readFileSync(join(import.meta.dirname, '../src/files.ts'), 'utf8');
const sum = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const textOf = (name: string, version: string): string => `${name} of ${version}`;

let base = '';
let store = '';
let downloads = 0;
let published: Uint8Array;

/** A folder with a Triangle that needs this version of Dart. */
async function triangle(name: string, version = '3.0.0'): Promise<{ readonly dart: Files; readonly own: string }> {
  const folder = join(base, name);
  published = await zip(new Map(NAMES.map((each) => [`dartpad/${each}`, new TextEncoder().encode(textOf(each, version))])));
  let text = source.replace(/VERSION = '[^']+'/, `VERSION = '${version}'`).replace(/SHA256 = '\w+'/, `SHA256 = '${sum(published)}'`);
  for (const each of NAMES) text = text.replace(new RegExp(`('${each.replace('.', '\\.')}': )'\\w{64}'`), `$1'${sum(textOf(each, version))}'`);
  mkdirSync(join(folder, 'packages/dart/src'), { recursive: true });
  writeFileSync(join(folder, 'packages/dart/src/files.ts'), text);
  return { dart: (await import(/* @vite-ignore */ join(folder, 'packages/dart/src/files.ts'))) as Files, own: join(folder, '.cache/dart') };
}

function put(folder: string, version: string): void {
  mkdirSync(folder, { recursive: true });
  for (const each of NAMES) writeFileSync(join(folder, each), textOf(each, version));
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'triangle-dart-'));
  for (const name of ['XDG_CACHE_HOME', 'LOCALAPPDATA', 'HOME']) vi.stubEnv(name, join(base, 'person'));
  store = join(base, process.platform === 'darwin' ? 'person/Library/Caches' : 'person', 'Triangle/dart');
  downloads = 0;
  vi.stubGlobal('fetch', async () => { downloads += 1; return new Response(published as Uint8Array<ArrayBuffer>); });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); rmSync(base, { recursive: true, force: true }); });

test('another copy of Triangle finds the Dart that the first one has downloaded', async () => {
  const { dart: first } = await triangle('Triangle 1.0.1');
  expect(first.dartPlace()).toBe('missing');
  await first.install();
  expect(first.dartPlace()).toBe('here');
  const { dart: second } = await triangle('Triangle 1.0.2');
  expect(second.dartPlace()).toBe('here');
  await second.install();
  expect(String(await second.dartFile('sdk.tar'))).toBe('sdk.tar of 3.0.0');
  expect(downloads).toBe(1);
});

test('what a Triangle up to 1.0 has in its own folder is taken over', async () => {
  const { dart, own } = await triangle('Triangle');
  put(join(own, '3.0.0'), '3.0.0');
  expect(dart.dartPlace()).toBe('here');
  expect(readdirSync(join(store, '3.0.0')).sort()).toEqual([...NAMES].sort());
  expect(existsSync(join(own, '..'))).toBe(false);
  expect(downloads).toBe(0);
});

test('another version is out of date, and goes when the right one is there', async () => {
  const { dart: old } = await triangle('Triangle old', '2.9.0');
  await old.install();
  mkdirSync(join(store, 'part-half'));
  const { dart } = await triangle('Triangle', '3.0.0');
  expect(dart.dartPlace()).toBe('old');
  await dart.install();
  expect(dart.dartPlace()).toBe('here');
  expect(readdirSync(store)).toEqual(['3.0.0']);
});

test('a file that was damaged or is missing isn’t used, and is downloaded again', async () => {
  const { dart, own } = await triangle('Triangle');
  await dart.install();
  writeFileSync(join(store, '3.0.0/worker.wasm'), 'half of it');
  expect(dart.dartPlace()).toBe('missing');
  await expect(dart.dartFile('worker.wasm')).rejects.toThrow('isn’t on this computer yet');
  await dart.install();
  expect(dart.dartPlace()).toBe('here');
  rmSync(join(store, '3.0.0/sdk.tar'));
  // A damaged one in the former place doesn't help either.
  put(join(own, '3.0.0'), '2.9.0');
  expect(dart.dartPlace()).toBe('missing');
  await dart.install();
  expect(downloads).toBe(3);
});
