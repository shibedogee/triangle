import * as esbuild from 'esbuild';
import { expect, test } from 'vitest';
import { checkGame, checkNative, exportNative, type FileSource, type PackTools, readRuntime, zip } from '../src/index.ts';
import { packParts, putInside } from '../src/inside.ts';
import { packFiles } from '../src/native.ts';
import { encodePng } from '../src/png.ts';

const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const folder = (files: Readonly<Record<string, string>>): FileSource => ({
  list: async () => Object.keys(files),
  read: async (path) => (files[path] === undefined ? null : encode(files[path])),
});

const RUNTIME = {
  ...{ format: 1, name: 'Test', version: '1.2.3', api: 1, notices: 'NOTICES.txt' },
  targets: [
    { id: 'windows-x64', title: 'Windows', program: 'run.exe', files: ['run.exe', 'lib/v8.dll'], shaders: ['wgsl'] },
    { id: 'linux-x64', title: 'Linux', program: 'run', files: ['run'], shaders: ['wgsl', 'glsl'] },
  ],
};
const runtimeWith = (changes: object = {}): FileSource =>
  folder({ 'runtime.json': JSON.stringify({ ...RUNTIME, ...changes }), 'NOTICES.txt': 'V8 is by others', 'windows-x64/run.exe': 'windows', 'windows-x64/lib/v8.dll': 'v8', 'linux-x64/run': 'linux' });
const engine = folder({ 'engine.js': 'export class Node2D {}\nexport const startNative = (settings) => globalThis.started = settings;', 'box2d.wasm': 'wasm', 'THIRD-PARTY-NOTICES.txt': 'Box2D is by others' });
const PROJECT = {
  'project.triangle': JSON.stringify({ format: 1, name: 'Größe: 2?', startScene: 'a.scene', display: { width: 300, height: 200 } }),
  'a.scene': JSON.stringify({ format: 1, name: 'A', nodes: [{ name: 'One', script: { file: 'one.ts' } }] }),
  'one.ts': 'export default class One extends Node2D {}',
};
/** The project with more files, which it says that the game loads. */
const using = (files: Readonly<Record<string, string>>): FileSource => folder({ ...PROJECT, ...files, 'project.triangle': JSON.stringify({ ...(JSON.parse(PROJECT['project.triangle']) as object), files: Object.keys(files) }) });
const make = (changes: Partial<Parameters<typeof exportNative>[0]> = {}) => exportNative({ esbuild, engine, source: folder(PROJECT), runtime: runtimeWith(), target: 'windows-x64', ...changes });

/** Reads a pack by the table in packages/native/src/pack.c. */
function unpack(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const files = new Map<string, string>();
  let at = Number(view.getBigUint64(24, true));
  for (let left = view.getUint32(20, true); left > 0; left--) {
    const [place, size, length] = [Number(view.getBigUint64(at, true)), Number(view.getBigUint64(at + 8, true)), view.getUint32(at + 16, true)];
    expect(place % 16).toBe(0);
    files.set(new TextDecoder().decode(bytes.subarray(at + 20, at + 20 + length)), new TextDecoder().decode(bytes.subarray(place, place + size)));
    at += 20 + length;
  }
  expect(at).toBe(bytes.length);
  return files;
}
const textAt = (bytes: Uint8Array, place: number): string => new TextDecoder().decode(bytes.subarray(place, bytes.indexOf(0, place)));

test('a native game has the program under its own name, what belongs to it, the game and all licenses', async () => {
  const { files, program } = await make();
  expect([...files.keys()].sort()).toEqual(['Größe 2.exe', 'THIRD-PARTY-NOTICES.txt', 'game.pack', 'lib/v8.dll']);
  expect([program, new TextDecoder().decode(files.get(program))]).toEqual(['Größe 2.exe', 'windows']);
  const notices = new TextDecoder().decode(files.get('THIRD-PARTY-NOTICES.txt'));
  expect(notices).toContain('Box2D is by others');
  expect(notices).toContain('V8 is by others');
  const pack = files.get('game.pack')!;
  expect([textAt(pack, 0).slice(0, 8), textAt(pack, 40), textAt(pack, 104)]).toEqual(['TRIANGLE', expect.stringMatching(/^groe-2-[0-9a-f]{8}$/), 'Größe: 2?']);
  const inside = unpack(pack);
  expect([...inside.keys()]).toEqual(['a.scene', 'game.js', 'project.triangle', 'triangle/box2d.wasm']);
  expect(JSON.parse(inside.get('project.triangle')!)).toMatchObject({ files: ['a.scene'] });
  // It runs as a script that isn't a module.
  const started = new Function(`${inside.get('game.js')}; return globalThis.started;`)() as { project: string; loadScript: (path: string) => unknown };
  expect(started.project).toBe('project.triangle');
});

test('the game goes into a program that has a place for it, beside what is inside already', async () => {
  const program = encode(`windows triangle inside${'\0'.repeat(17)} end`);
  const [game, parts] = [24, 32];
  const withParts = putInside(program, 'parts', await packParts(new Map([['v8.dll', encode('v8 '.repeat(50))]])));
  const runtime: FileSource = { ...runtimeWith(), read: async (path) => (path.endsWith('run.exe') ? withParts : runtimeWith().read(path)) };
  const { files, program: name } = await make({ runtime });
  expect([...files.keys()].sort()).toEqual(['Größe 2.exe', 'THIRD-PARTY-NOTICES.txt', 'lib/v8.dll']);
  const whole = files.get(name)!;
  const placeAt = (at: number): number => Number(new DataView(whole.buffer).getBigUint64(at, true));
  expect(new TextDecoder().decode(whole.subarray(0, 23))).toBe('windows triangle inside');
  const inside = unpack(whole.slice(placeAt(game)));
  expect([...inside.keys()]).toEqual(['a.scene', 'game.js', 'project.triangle', 'triangle/THIRD-PARTY-NOTICES.txt', 'triangle/box2d.wasm']);
  expect(inside.get('triangle/THIRD-PARTY-NOTICES.txt')).toContain('V8 is by others');
  const own = whole.slice(placeAt(parts), placeAt(game));
  expect(textAt(own, 40)).toMatch(/^[0-9a-f]{32}$/);

  expect(() => putInside(whole, 'game', new Uint8Array(1))).toThrow('has a game inside already');
  expect(() => putInside(encode('windows'), 'parts', new Uint8Array(1))).toThrow('this one has 0');
  expect(() => putInside(new Uint8Array([...program, ...program]), 'parts', new Uint8Array(1))).toThrow('this one has 2');
});

test('programs without an ending get a name without spaces, and zips let them run', async () => {
  const { files, program } = await make({ target: 'linux-x64', title: 'My  Game' });
  expect(program).toBe('my-game');
  const data = await zip(files, { programs: [program] });
  const view = new DataView(data.buffer);
  const rights = new Map<string, number>();
  for (let at = view.getUint32(data.length - 6, true); view.getUint32(at, true) === 0x02014b50; ) {
    const [name, extra] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true)];
    expect(view.getUint8(at + 5)).toBe(3);
    rights.set(new TextDecoder().decode(data.subarray(at + 46, at + 46 + name)), view.getUint32(at + 38, true) >>> 16);
    at += 46 + name + extra;
  }
  expect([rights.get('my-game'), rights.get('game.pack')]).toEqual([0o100755, 0o100644]);
});

test('games keep their saves apart, also when their names have no plain letters', async () => {
  const idOf = async (name: string): Promise<string> => {
    const source = folder({ ...PROJECT, 'project.triangle': JSON.stringify({ ...JSON.parse(PROJECT['project.triangle']), name }) });
    return textAt((await make({ source, title: 'Other' })).files.get('game.pack')!, 40);
  };
  const ids = await Promise.all(['Coins', 'ゲーム', '遊び', 'x'.repeat(80), 'x'.repeat(81)].map(idOf));
  expect(ids[0]).toBe('coins');
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^[a-z0-9][a-z0-9-]{0,62}$/);
});

test('files in a pack are in the order of their bytes, which the library searches', () => {
  const names = ['b', 'a/b', 'a', 'ä', 'a.b', 'Z', '👋', '\uffee'];
  const info = { id: 'a', title: 'x'.repeat(300), version: '1', width: 1, height: 1 };
  const pack = packFiles(info, new Map(names.map((name) => [name, encode(name)])));
  expect([...unpack(pack)].map(([path, data]) => (expect(data).toBe(path), path))).toEqual(['Z', 'a', 'a.b', 'a/b', 'b', 'ä', '\uffee', '👋']);
  expect(textAt(pack, 104)).toHaveLength(255);
});

test('says which files a native game can’t read, by what is in them', async () => {
  const source = using({ 'pictures/a.webp': 'RIFF\0\0\0\0WEBPVP8 ', 'pictures/b.webp': '\u0001PNG', 'c.woff2': 'wOF2' });
  await expect(make({ source })).rejects.toThrow('pictures/a.webp has to be a PNG or JPEG file, since native games can’t read this format\nc.woff2 has to be a TTF or OTF file, since native games can’t read this format');
  // One that nothing names doesn't stop the game.
  await expect(make({ source: folder({ ...PROJECT, 'c.woff2': 'wOF2' }) })).resolves.toMatchObject({ unused: ['c.woff2'] });
  // Some runtimes bring decoders of their own.
  await expect(make({ source, runtime: runtimeWith({ reads: ['webp', 'woff2'] }) })).resolves.toBeDefined();
});

test('says where a script needs a browser, and only for native games', async () => {
  const source = folder({ ...PROJECT, 'one.ts': 'export default class One extends Node2D {\n  onReady() { document.title = "1"; }\n}' });
  const { warnings } = await checkNative({ esbuild, engine, source, runtime: runtimeWith(), target: 'windows-x64' });
  expect(warnings).toEqual([{ kind: 'warning', about: 'scripts', message: 'one.ts:2: “document” is only there in browsers, and native games run without one. For files, Device.openFile and Device.saveFile work in both', place: { path: 'one.ts', line: 2, column: 15 } }]);
  // The script may do without it, so the game can be made all the same.
  await expect(make({ source })).resolves.toBeDefined();
  await expect(checkGame({ esbuild, source, engine })).resolves.toMatchObject({ warnings: [] });
});

test('pictures and sounds that a native game can’t read get another format where the export can read them', async () => {
  const pixels = { width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 4) };
  const tools: PackTools = {
    readPicture: async (data) => (new TextDecoder().decode(data).startsWith('RIFF') ? pixels : null),
    encodeWebp: async () => { throw new Error('A native game can’t read WebP'); },
    encodeVorbis: async (_, always) => (always === true ? { file: encode('OggS'), seconds: 1.5 } : null),
  };
  const pack = { tools, atlases: true, webp: true, vorbis: true };
  const source = folder({ ...PROJECT, 'a.webp': 'RIFF\0\0\0\0WEBPVP8 ', 'b.m4a': '\0\0\0\0ftypM4A ' });
  expect(await checkNative({ esbuild, engine, source, runtime: runtimeWith(), target: 'windows-x64', converts: true })).toMatchObject({ warnings: [], anew: ['a.webp', 'b.m4a'] });
  const inside = unpack((await make({ source, pack })).files.get('game.pack')!);
  expect([...inside.keys()]).toEqual(['a.png', 'a.scene', 'b.ogg', 'game.js', 'project.triangle', 'triangle/box2d.wasm']);
  expect(JSON.parse(inside.get('project.triangle')!)).toMatchObject({ files: ['a.scene', 'a.webp', 'b.m4a'], packed: { 'a.webp': { file: 'a.png' }, 'b.m4a': { file: 'b.ogg', seconds: 1.5 } } });

  // Not each browser reads each format, and none gives the letters of a font.
  const wrong = using({ 'a.avif': '\0\0\0\0ftypavif', 'c.woff2': 'wOF2' });
  expect((await checkNative({ esbuild, engine, source: wrong, runtime: runtimeWith(), target: 'windows-x64', converts: true })).warnings.map(({ message }) => message)).toEqual(['c.woff2 has to be a TTF or OTF file, since native games can’t read this format']);
  await expect(make({ source: using({ 'a.avif': '\0\0\0\0ftypavif' }), pack })).rejects.toThrow('a.avif has to be a PNG or JPEG file');
});

test('a native game knows its icon, and how its window begins', async () => {
  const flagsOf = async (changes: Parameters<typeof make>[0]): Promise<number> => new DataView((await make(changes)).files.get('game.pack')!.buffer).getUint32(392, true);
  expect(await Promise.all([{}, { startsFullscreen: true }, { fullscreen: false }].map(flagsOf))).toEqual([2, 3, 0]);
  const picture = await encodePng({ width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 4) });
  const sourceWith = (icon: Uint8Array<ArrayBuffer>): FileSource => ({ list: async () => [...Object.keys(PROJECT), 'icon.png'], read: async (path) => (path === 'icon.png' ? icon : folder(PROJECT).read(path)) });
  const { files } = await make({ source: sourceWith(picture), icon: 'icon.png' });
  expect([...unpack(files.get('game.pack')!).keys()]).toContain('triangle/icon.png');
  await expect(make({ source: sourceWith(encode('GIF89a')), icon: 'icon.png' })).rejects.toThrow('icon.png: The icon of a native game has to be a PNG');
  await expect(make({ icon: 'other.png' })).rejects.toThrow('The icon other.png is not in the project');
});

test('a folder that is no runtime, or a wrong one, says so', async () => {
  await expect(readRuntime(folder({}))).rejects.toThrow('This folder has no runtime.json');
  await expect(readRuntime(folder({ 'runtime.json': '{' }))).rejects.toThrow('can’t be read');
  await expect(readRuntime(runtimeWith({ api: 2 }))).rejects.toThrow('made for version 2 of the native API, and this version of Triangle has 1');
  const target = RUNTIME.targets[0]!;
  const wrong = [{ id: '../up' }, { program: 'other.exe' }, { files: ['run.exe', '../secret'] }, { files: ['run.exe', '/etc/passwd'] }, { shaders: ['metal'] }];
  for (const each of wrong) await expect(readRuntime(runtimeWith({ targets: [{ ...target, ...each }] })), JSON.stringify(each)).rejects.toThrow('runtime.json of the runtime');
  await expect(make({ target: 'mac' })).rejects.toThrow('The runtime has no mac, only windows-x64, linux-x64');
});
