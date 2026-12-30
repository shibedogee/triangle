import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cutImage, fetchFile, GAME, NativeBlob } from '../../src/native/files.ts';
import { fileFor, NativeSaves, NativeSettings } from '../../src/native/saves.ts';
import { NativeUrl } from '../../src/native/url.ts';

/** The folder with the player's files. */
let disk: Map<string, Uint8Array>;
let isFull = false;

beforeEach(() => {
  disk = new Map();
  isFull = false;
  vi.stubGlobal('nativeSavedSize', (name: string) => disk.get(name)?.length ?? -1);
  vi.stubGlobal('nativeLoad', (name: string, bytes: Uint8Array) => (bytes.set(disk.get(name)!), 1));
  vi.stubGlobal('nativeSave', (name: string, bytes: Uint8Array) => (isFull ? 0 : (disk.set(name, bytes.slice()), 1)));
  vi.stubGlobal('nativeRemove', (name: string) => (disk.delete(name) ? 1 : 0));
  vi.stubGlobal('nativeList', () => [...disk.keys()].join('\n'));
  const files: Record<string, string> = { 'data/two words.json': '{ "a": 1 }' };
  vi.stubGlobal('nativeFileSize', (path: string) => files[path]?.length ?? -1);
  vi.stubGlobal('nativeReadFile', (path: string, bytes: Uint8Array) => new TextEncoder().encodeInto(files[path]!, bytes));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const save = (slot: string, data: unknown) => ({ slot, version: 2, time: 5, label: 'Here', data }) as unknown as Parameters<NativeSaves['put']>[0];

test('saved games come back, and the list has all but their data', async () => {
  const saves = new NativeSaves();
  await saves.put(save('one', { at: new Map([['x', 1]]) }));
  await saves.put(save('Two / 2', [1, 2]));
  expect(await saves.get('one')).toEqual(save('one', { at: new Map([['x', 1]]) }));
  expect(await saves.get('missing')).toBeNull();
  const { data: _, ...info } = save('Two / 2', null) as unknown as Record<string, unknown>;
  expect((await saves.list())[1]).toEqual(info);
  await saves.remove('one');
  expect((await saves.list()).map(({ slot }) => slot)).toEqual(['Two / 2']);
});

test('a damaged saved game is left out of the list with a warning', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const saves = new NativeSaves();
  await saves.put(save('good', 1));
  disk.set('save-bad', new Uint8Array([200, 0, 0, 0, 1]));
  expect((await saves.list()).map(({ slot }) => slot)).toEqual(['good']);
  expect(warn).toHaveBeenCalledOnce();
});

test('a full disk is an error with the reason', async () => {
  isFull = true;
  await expect(new NativeSaves().put(save('one', 1))).rejects.toThrow('The disk may be full');
});

test('each slot has a file of its own that every system can write', () => {
  const slots = ['a', 'A', 'ä', 'a b', '../up', 'con', '', 'x'.repeat(500), `${'x'.repeat(500)}y`];
  const names = slots.map(fileFor);
  expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(slots.length);
  for (const name of names) expect(name).toMatch(/^[a-z0-9_.-]{1,160}$/);
});

test('settings are written once for all changes of a frame', () => {
  const settings = new NativeSettings();
  settings.write();
  expect(disk.size).toBe(0);
  settings.setItem('volume', '0.5');
  settings.setItem('name', 'Zoë');
  settings.setItem('gone', '1');
  settings.removeItem('gone');
  settings.write();
  const again = new NativeSettings();
  expect([again.getItem('volume'), again.getItem('name'), again.getItem('gone')]).toEqual(['0.5', 'Zoë', null]);
  disk.clear();
  settings.setItem('volume', '0.5');
  settings.write();
  expect(disk.size).toBe(0);
});

test('damaged settings don’t stop the game', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  disk.set('settings', new Uint8Array([123]));
  expect(new NativeSettings().getItem('volume')).toBeNull();
  expect(warn).toHaveBeenCalledOnce();
});

test('only the game’s own files can be fetched', async () => {
  const found = await fetchFile(`${GAME}data/two%20words.json`);
  expect([found.ok, await found.json()]).toEqual([true, { a: 1 }]);
  expect((await fetchFile(`${GAME}missing.json`)).status).toBe(404);
  await expect(fetchFile('https://example.com/')).rejects.toThrow('native games can’t load others');
});

test('a blob has the bytes of all its parts', async () => {
  const blob = new NativeBlob(['a€', new Uint8Array([98]), new NativeBlob([new Uint8Array([99]).buffer])], { type: 'text/plain' });
  expect([blob.size, blob.type, await blob.text()]).toEqual([6, 'text/plain', 'a€bc']);
});

test('cuts a rectangle out of an image', () => {
  const data = Uint8Array.from({ length: 3 * 2 * 4 }, (_, i) => i >> 2);
  const { width, height, data: cut } = cutImage({ width: 3, height: 2, data }, [1, 0, 2, 2]);
  expect([width, height, [...cut].filter((_, i) => i % 4 === 0)]).toEqual([2, 2, [1, 2, 4, 5]]);
});

test('addresses are read as in browsers', () => {
  const base = 'https://example.com/games/one/index.html?a=1#top';
  for (const url of ['a.png', './a.png', '../a b.png', '../../../x', '/root/', '..', '.', '', '?b=2', '#there', '//other.org', '//other.org/x/./y', 'https://a.b/c d?e#f', 'ä/ö.png', 'a%20b', 'mailto:someone']) {
    const [ours, theirs] = [new NativeUrl(url, base), new URL(url, base)];
    expect(ours.href, url).toBe(theirs.href);
    expect([ours.protocol, ours.pathname, ours.search, ours.hash], url).toEqual([theirs.protocol, theirs.pathname, theirs.search, theirs.hash]);
  }
  expect(new NativeUrl('sprites/../a.png', `${GAME}scenes/x`).href).toBe(`${GAME}scenes/a.png`);
  expect(() => new NativeUrl('a.png')).toThrow('isn’t a whole address');
});
