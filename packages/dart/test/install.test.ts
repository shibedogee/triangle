/** Getting Dart, with a server that is played here. Nothing is written, because no file is the right one. */
import { beforeEach, expect, test, vi } from 'vitest';
import { install } from '../src/files.ts';

vi.mock('node:fs', async (original) => ({ ...(await original<typeof import('node:fs')>()), statSync: () => { throw new Error('ENOENT'); } }));

let send: (part: Uint8Array<ArrayBuffer>) => void = () => {};
let end = (): void => {};
let isStopped = false;
const server = vi.fn(async (_url: string, { signal }: { signal: AbortSignal }) => new Response(new ReadableStream({
  start(controller) {
    send = (part) => controller.enqueue(part);
    end = () => controller.close();
    signal.addEventListener('abort', () => { isStopped = true; controller.error(signal.reason); });
  },
}), { headers: { 'Content-Length': '100' } }));

beforeEach(() => {
  isStopped = false;
  server.mockClear();
  vi.stubGlobal('fetch', server);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

test('two windows share a download, and it goes on until nobody wants it', async () => {
  const [one, two] = [new AbortController(), new AbortController()];
  const seen: number[] = [];
  const first = install(() => {}, one.signal);
  const second = install((bytes) => void seen.push(bytes), two.signal);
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
  const first = install();
  await vi.waitFor(() => expect(server).toHaveBeenCalledTimes(1));
  send(new Uint8Array(100));
  end();
  await expect(first).rejects.toThrow('Dart couldn’t be downloaded from storage.googleapis.com');
  server.mockRejectedValueOnce(new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') }));
  await expect(install()).rejects.toThrow('Is there an internet connection? (getaddrinfo ENOTFOUND)');
  expect(server).toHaveBeenCalledTimes(2);
});
