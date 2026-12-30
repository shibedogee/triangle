/** Downloads from a server that is played here, into a folder that is thrown away. */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { zip } from '../../export/src/zip.ts';
import { Download } from '../src/downloads.ts';

const NAMES = ['worker.js', 'windows/game.exe'];
const sum = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const textOf = (name: string, version: string): string => `${name} of ${version}`;

let base = '';
let store = '';
let send: (part: Uint8Array) => void = () => {};
let isStopped = false;
const server = vi.fn<(url: string, options: { readonly signal: AbortSignal }) => Promise<Response>>();

/** What a copy of Triangle needs, and the server that has it. */
async function triangle(version = '3.0.0'): Promise<{ readonly tool: Download; readonly published: Uint8Array<ArrayBuffer> }> {
  const published = await zip(new Map([...NAMES, 'more.txt'].map((name) => [`tool/${name}`, new TextEncoder().encode(textOf(name, version))])));
  server.mockImplementation(async () => new Response(published));
  const files = Object.fromEntries(NAMES.map((name) => [name, sum(textOf(name, version))]));
  return { published, tool: new Download({ name: 'Tool', folder: 'tool', version, address: 'https://example.com/tool.zip', size: 100, sha256: sum(published), inZip: 'tool/', files }) };
}

/** The server sends what `send` gets, until it is `end`ed. */
function sendInParts(): { readonly end: () => void } {
  let end = (): void => {};
  server.mockImplementation(async (_, { signal }) => new Response(new ReadableStream({
    start(controller) {
      send = (part) => controller.enqueue(part);
      end = () => controller.close();
      signal.addEventListener('abort', () => { isStopped = true; controller.error(signal.reason); });
    },
  }), { headers: { 'Content-Length': '100' } }));
  return { end: () => end() };
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'triangle-download-'));
  for (const name of ['XDG_CACHE_HOME', 'LOCALAPPDATA', 'HOME']) vi.stubEnv(name, base);
  store = join(base, process.platform === 'darwin' ? 'Library/Caches' : '', 'Triangle/tool');
  isStopped = false;
  server.mockReset();
  vi.stubGlobal('fetch', server);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); rmSync(base, { recursive: true, force: true }); });

test('another copy of Triangle finds what the first one has downloaded', async () => {
  const { tool: first } = await triangle();
  expect(first.place()).toBe('missing');
  await expect(async () => first.read('worker.js')).rejects.toThrow('Tool isn’t on this computer yet');
  await first.install();
  expect(first.place()).toBe('here');
  const { tool: second } = await triangle();
  await second.install();
  expect(String(await second.read('windows/game.exe'))).toBe('windows/game.exe of 3.0.0');
  expect(readdirSync(join(store, '3.0.0')).sort()).toEqual(['windows', 'worker.js']);
  expect(server).toHaveBeenCalledTimes(1);
});

test('another version is out of date, and goes when the right one is there', async () => {
  const { tool: old } = await triangle('2.9.0');
  await old.install();
  mkdirSync(join(store, 'part-half'));
  const { tool } = await triangle('3.0.0');
  expect(tool.place()).toBe('old');
  await tool.install();
  expect(tool.place()).toBe('here');
  expect(readdirSync(store)).toEqual(['3.0.0']);
});

test('a file that was damaged or is missing isn’t used, and is downloaded again', async () => {
  const { tool } = await triangle();
  await tool.install();
  writeFileSync(join(store, '3.0.0/worker.js'), 'half of it');
  expect(tool.place()).toBe('missing');
  await tool.install();
  expect(tool.place()).toBe('here');
  rmSync(join(store, '3.0.0/windows/game.exe'));
  expect(tool.place()).toBe('missing');
  await tool.install();
  expect(server).toHaveBeenCalledTimes(3);
});

test('two windows share a download, and it goes on until nobody wants it', async () => {
  const { tool } = await triangle();
  sendInParts();
  const [one, two] = [new AbortController(), new AbortController()];
  const seen: number[] = [];
  const first = tool.install(() => {}, one.signal);
  const second = tool.install((bytes) => void seen.push(bytes), two.signal);
  await vi.waitFor(() => expect(server).toHaveBeenCalledTimes(1));
  send(new Uint8Array(40));
  await vi.waitFor(() => expect(seen.at(-1)).toBe(40));
  one.abort();
  await expect(first).rejects.toThrow(/abort/i);
  expect(isStopped).toBe(false);
  two.abort();
  await expect(second).rejects.toThrow(/abort/i);
  expect(isStopped).toBe(true);
});

test('a file that isn’t the right one is refused, and the next try starts anew', async () => {
  const { tool, published } = await triangle();
  const { end } = sendInParts();
  const first = tool.install();
  await vi.waitFor(() => expect(server).toHaveBeenCalledTimes(1));
  send(new Uint8Array(100));
  end();
  await expect(first).rejects.toThrow('Tool couldn’t be downloaded from example.com. Is there an internet connection? (the file isn’t the one that it should be)');
  server.mockRejectedValueOnce(new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') }));
  await expect(tool.install()).rejects.toThrow('Is there an internet connection? (getaddrinfo ENOTFOUND)');
  server.mockResolvedValueOnce(new Response(published));
  await tool.install();
  expect(server).toHaveBeenCalledTimes(3);
});
