import { gunzipSync, inflateSync } from 'node:zlib';
import * as esbuild from 'esbuild';
import { INCLINE_NAMES } from '@triangle/scripts';
import { expect, test, vi } from 'vitest';
import { checkGame, exportGame, type ExportOptions, type ExportStep, type FileSource, optionsOf, type PackTools, type Pixels } from '../src/index.ts';
import { placeInAtlases } from '../src/pack.ts';
import { pictureSize } from '../src/picture-size.ts';
import { encodePng } from '../src/png.ts';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (data: Uint8Array | undefined) => new TextDecoder().decode(data);
type Files = Record<string, string | Uint8Array<ArrayBuffer>>;
const sourceOf = (files: Files): FileSource => ({
  list: async () => Object.keys(files),
  read: async (path) => {
    const file = files[path];
    return file === undefined ? null : typeof file === 'string' ? encode(file) : file;
  },
});
const engine = sourceOf({
  'page.js': 'export const runPage = (options) => (globalThis.page = options);',
  'incline.js': INCLINE_NAMES.map((name) => `export class ${name} {}`).join('\n'),
  'THIRD-PARTY-NOTICES.txt': 'Licenses',
});
const SCRIPT = 'import { Audio, Node2D } from "incline"; export default class A extends Node2D {}';
const scene = (...nodes: object[]) => JSON.stringify({ format: 1, name: 'Main', nodes });
const project = (more: object = {}) => JSON.stringify({ format: 1, name: 'Fish', startScene: 'main.scene', ...more });
const run = (files: Files, options: Partial<ExportOptions> = {}) =>
  exportGame({ esbuild, engine, source: sourceOf({ 'project.triangle': project(), 'main.scene': scene(), ...files }), ...options });

/** Undoes `encodePng`, for filters as in the format's description. */
function decodePng(file: Uint8Array): Pixels {
  const { width, height } = pictureSize(file)!;
  const view = new DataView(file.buffer, file.byteOffset);
  const rows = inflateSync(file.subarray(41, 41 + view.getUint32(33)));
  const data = new Uint8Array(width * height * 4);
  const stride = width * 4;
  for (let y = 0; y < height; y++) {
    const filter = rows[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const at = (row: number, column: number) => (row < 0 || column < 0 ? 0 : data[row * stride + column]!);
      const [a, b, c] = [at(y, x - 4), at(y - 1, x), at(y - 1, x - 4)];
      const [p, q, r] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const guess = [0, a, b, (a + b) >> 1, p <= q && p <= r ? a : q <= r ? b : c][filter]!;
      data[y * stride + x] = rows[y * (stride + 1) + 1 + x]! + guess;
    }
  }
  return { width, height, data };
}

const pixels = (width: number, height: number, seed: number): Pixels => ({
  ...{ width, height },
  data: Uint8Array.from({ length: width * height * 4 }, (_, at) => (at * seed + (at >> 6)) & 0xff),
});

/** Reads only what `encodePng` wrote, and writes files that are easy to tell apart. */
const tools: PackTools = {
  readPicture: async (data) => (data[0] === 0x89 ? decodePng(data) : null),
  encodeWebp: async ({ width, height }) => encode(`webp ${width}x${height}`),
  encodeVorbis: async (data) => (data.length > 100 ? { file: encode('ogg'), seconds: 1.5 } : null),
};
const pack = { tools, atlases: true, webp: true, vorbis: true };

test('a PNG file has exactly the pixels that went into it', async () => {
  const picture = pixels(13, 9, 7);
  expect(decodePng(await encodePng(picture))).toEqual(picture);
});

test('no two pictures share a place in an atlas', () => {
  const boxes = new Map<string, { width: number; height: number }>(Array.from({ length: 80 }, (_, index) => [`${index}`, { width: 1 + ((index * 37) % 200), height: 1 + ((index * 53) % 180) }] as const));
  const atlases = placeInAtlases(boxes, 512);
  expect(atlases.flatMap(({ places }) => places.map(([path]) => path)).sort()).toEqual([...boxes.keys()].sort());
  for (const { width, height, places } of atlases) {
    expect(Math.max(width, height)).toBeLessThanOrEqual(512);
    const areas = places.map(([path, x, y]) => ({ x, y, ...boxes.get(path)! }));
    for (const [index, a] of areas.entries()) {
      expect(a.x + a.width <= width && a.y + a.height <= height).toBe(true);
      for (const b of areas.slice(index + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
    }
  }
});

test('the size of a picture is in the first bytes of its file', async () => {
  const at = (bytes: readonly number[]) => pictureSize(Uint8Array.from([...bytes, ...new Array<number>(30).fill(0)]));
  expect(pictureSize(await encodePng(pixels(300, 7, 1)))).toEqual({ width: 300, height: 7 });
  expect(at([...encode('GIF89a'), 0x2c, 1, 5, 0])).toEqual({ width: 300, height: 5 });
  expect(at([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 17, 8, 0, 5, 1, 44])).toEqual({ width: 300, height: 5 });
  expect(at([...encode('RIFF    WEBPVP8L'), 0, 0, 0, 0, 0x2f, 0x2b, 0x01, 0x01, 0])).toEqual({ width: 300, height: 5 });
  expect(at([...encode('RIFF    WEBPVP8X'), 0, 0, 0, 0, 0, 0, 0, 0, 0x2b, 1, 0, 4, 0, 0])).toEqual({ width: 300, height: 5 });
  expect(at(encode('something else') as unknown as number[])).toBeNull();
});

test('a clip that is to stay as it is does so, also in a preset that encodes', async () => {
  const wav = new Uint8Array(200).fill(1);
  const { files } = await run({ 'project.triangle': project({ audio: { clips: { 'hit.wav': {}, 'theme.wav': { encode: false } } } }), 'hit.wav': wav, 'theme.wav': wav }, { pack });
  expect(JSON.parse(decode(files.get('game/project.triangle'))).packed).toEqual({ 'hit.wav': { file: 'hit.ogg', seconds: 1.5 } });
  expect(files.get('game/theme.wav')).toEqual(wav);
});

test('small pictures go into an atlas, larger ones become WebP, and the game knows where they are', async () => {
  const wav = new Uint8Array(200).fill(1);
  const { files, sizes } = await run({
    ...{ 'a.png': await encodePng(pixels(20, 10, 3)), 'b.png': await encodePng(pixels(12, 30, 5)), 'large.png': await encodePng(pixels(600, 4, 11)) },
    ...{ 'icon.png': await encodePng(pixels(16, 16, 3)), 'photo.jpg': 'jpg', 'large.webp': 'lossy', 'broken.png': 'png' },
    ...{ 'hit.wav': wav, 'short.wav': 'tiny', 'music.mp3': 'mp3' },
  }, { pack, icon: 'icon.png' });
  const { packed, files: listed } = JSON.parse(decode(files.get('game/project.triangle')));
  expect(packed).toEqual({
    'a.png': { file: 'atlases/1.webp', area: [12, 0, 20, 10] },
    'b.png': { file: 'atlases/1.webp', area: [0, 0, 12, 30] },
    // The project has another file with the name that it would get.
    'large.png': { file: 'large.png.webp' },
    'hit.wav': { file: 'hit.ogg', seconds: 1.5 },
  });
  // Scripts still find them by the names that they had.
  expect(listed).toEqual(expect.arrayContaining(['a.png', 'b.png', 'large.png', 'hit.wav']));
  expect([...files.keys()].filter((path) => path.startsWith('game/')).sort()).toEqual(['atlases/1.webp', 'broken.png', 'hit.ogg', 'icon.png', 'large.png.webp', 'large.webp', 'main.scene', 'music.mp3', 'photo.jpg', 'project.triangle', 'short.wav'].map((path) => `game/${path}`));
  expect(sizes.get('game/atlases/1.webp')).toBe('webp 32x30'.length);
});

test('an image can stay out of atlases, or as it is', async () => {
  const picture = await encodePng(pixels(20, 10, 3));
  const { files } = await run({
    ...{ 'a.png': picture, 'b.png': await encodePng(pixels(12, 30, 5)), 'alone.png': picture, 'same.png': picture },
    ...{ 'a.sheet': '{ "format": 1, "filter": "linear" }', 'alone.sheet': '{ "format": 1, "atlas": false }', 'same.sheet': '{ "format": 1, "encode": false }' },
  }, { pack });
  const { packed } = JSON.parse(decode(files.get('game/project.triangle')));
  expect(Object.fromEntries(Object.entries<{ file: string }>(packed).map(([path, { file }]) => [path, file]))).toEqual({ 'a.png': 'atlases/1.webp', 'b.png': 'atlases/1.webp', 'alone.png': 'alone.webp' });
  expect(files.get('game/same.png')).toEqual(picture);
});

test('an atlas without WebP has the exact pixels, and is only made where it is smaller', async () => {
  const [a, b] = [pixels(20, 10, 3), pixels(12, 30, 5)];
  // Not packed as well as they could be, like those of many programs.
  const loose = async (picture: Pixels) => Uint8Array.from([...await encodePng(picture), ...new Uint8Array(4000)]);
  const large = await run({ 'a.png': await loose(a), 'b.png': await loose(b) }, { pack: { ...pack, webp: false } });
  const atlas = decodePng(large.files.get('game/atlases/1.png')!);
  const cut = ([left, top, width, height]: readonly number[]) => Uint8Array.from({ length: width! * height! * 4 }, (_, at) => atlas.data[((top! + Math.floor(at / 4 / width!)) * atlas.width + left! + (Math.floor(at / 4) % width!)) * 4 + (at % 4)]!);
  const { packed } = JSON.parse(decode(large.files.get('game/project.triangle')));
  expect(cut(packed['a.png'].area)).toEqual(a.data);
  expect(cut(packed['b.png'].area)).toEqual(b.data);

  const small = await run({ 'a.png': await encodePng(pixels(1, 1, 3)), 'b.png': await encodePng(pixels(1, 1, 3)) }, { pack: { ...pack, webp: false, tools: { ...tools, readPicture: async () => pixels(40, 40, 97) } } });
  expect(JSON.parse(decode(small.files.get('game/project.triangle'))).packed).toBeUndefined();
});

test('it says what it does, one step after the other', async () => {
  const seen: (readonly ExportStep[])[] = [];
  const write = vi.fn(async () => {});
  await run({ 'a.ts': SCRIPT, 'main.scene': scene({ name: 'A', script: { file: 'a.ts' } }), 'a.png': await encodePng(pixels(20, 10, 3)), 'b.png': await encodePng(pixels(12, 30, 5)), 'hit.wav': new Uint8Array(200) }, {
    pack, onSteps: (steps) => void seen.push(steps), write: { text: 'Write fish.html', run: write },
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(seen.at(-1)!.map(({ text, state }) => `${state} ${text}`)).toEqual([
    'done Check project · 0 errors, 0 warnings',
    'done Build 1 script · 2 KB',
    'done Pack 2 textures into 1 atlas (32 × 30)',
    'done Encode 1 audio clip · 99 % smaller',
    'done Add the licenses of the engine’s parts (always included)',
    'done Write fish.html',
  ]);
  const during = seen.find((steps) => steps.some(({ kind, state }) => kind === 'textures' && state === 'now'))!;
  expect(during.map(({ state }) => state)).toEqual(['done', 'done', 'now', 'next', 'next', 'next']);
  expect(during[3]!.text).toBe('Encode 1 audio clip');
});

test('it ends at the step that fails, and at once when it is canceled', async () => {
  let last: readonly ExportStep[] = [];
  await expect(run({ 'main.scene': scene({ name: 'A', script: { file: 'a.ts' } }), 'a.ts': 'class {' }, { onSteps: (steps) => { last = steps; } })).rejects.toThrow('a.ts');
  expect(last.map(({ state }) => state)).toEqual(['done', 'failed', 'next']);

  const stop = new AbortController();
  const write = vi.fn(async () => {});
  await expect(run({ 'hit.wav': new Uint8Array(200) }, { signal: stop.signal, pack: { ...pack, tools: { ...tools, encodeVorbis: async () => { stop.abort(); return null; } } }, write: { text: 'Write', run: write } })).rejects.toThrow(/abort/i);
  expect(write).not.toHaveBeenCalled();
});

test('a folder can have copies for web servers that send Brotli and gzip', async () => {
  const text = 'The same words. '.repeat(200);
  const { files, sizes } = await run({ 'words.txt': text, 'a.jpg': text, 'tiny.txt': 'x' }, { copies: async (data) => data.slice(0, 10) });
  expect(decode(gunzipSync(files.get('game/words.txt.gz')!))).toBe(text);
  expect(files.get('game/words.txt.br')).toHaveLength(10);
  expect(files.has('game/a.jpg.gz') || files.has('game/tiny.txt.gz')).toBe(false);
  // They are the same files once more, so they don't count.
  expect(sizes.has('game/words.txt.gz')).toBe(false);
});

test('the page has the settings of a preset', async () => {
  const preset = { name: 'Kiosk', make: 'zip', canvas: 'fixed', loadingImage: 'art/start.png', noSupport: 'old.html', startScene: 'other.scene', pauseWhenHidden: false, compression: 'none' } as const;
  const { files } = await run({ 'project.triangle': project({ export: { presets: [preset] }, display: { width: 640, height: 360 } }), 'art/start.png': 'png', 'old.html': '<p>Sorry</p>', 'other.scene': scene() }, optionsOf(preset, {}));
  const html = decode(files.get('index.html'));
  expect(html).toContain('<img src="game/art/start.png" alt="">');
  expect(html).toContain('width: min(640px, 100%); height: min(360px, 100%)');
  expect(html).toContain('id="no-support">"\\u003cp>Sorry\\u003c/p>"</script>');
  expect(decode(files.get('start.js'))).toContain('loadScript, pauseWhenHidden: false, fullscreen: true }');
  const json = JSON.parse(decode(files.get('game/project.triangle')));
  expect(json.startScene).toBe('other.scene');
  // Players have no use for how it was exported.
  expect(json.export).toBeUndefined();
});

test('the picture for the loading screen is only once in one HTML file', async () => {
  const picture = 'a picture that is long enough to be found';
  const { files, sizes } = await run({ 'start.png': picture }, { shape: 'html', loadingImage: 'start.png' });
  const html = decode(files.get('index.html'));
  expect(html.split(btoa(picture))).toHaveLength(2);
  expect(html).toContain('["start.png"]=document.querySelector("#loading img").src');
  expect([...sizes.values()].reduce((sum, size) => sum + size, 0)).toBe(files.get('index.html')!.length);
});

test('presets name no files that the game needs, but the page gets its own', async () => {
  const presets = { export: { presets: [{ name: 'A', icon: 'icon.png' }, { name: 'B', loadingImage: 'start.png' }] } };
  const all = { 'project.triangle': project(presets), 'icon.png': 'png', 'start.png': 'png' };
  const { files, unused } = await run(all, { onlyUsedFiles: true, loadingImage: 'start.png' });
  expect([files.has('game/start.png'), files.has('game/icon.png')]).toEqual([true, false]);
  // The game doesn't lack it.
  expect(unused).toEqual([]);
  const { 'icon.png': _, ...fewer } = all;
  await expect(run(fewer, { icon: 'icon.png' })).rejects.toThrow('The icon icon.png is not in the project');
  const { warnings } = await checkGame({ esbuild, engine, source: sourceOf({ 'main.scene': scene(), ...fewer }), icon: 'icon.png', noSupport: 'old.html' });
  expect(warnings.map(({ error }) => (error as { usedIn?: unknown }).usedIn)).toEqual([['project.triangle: export.presets[0].icon'], ['project.triangle: export']]);
});

test('a check finds what an export would, without making one', async () => {
  const png = await encodePng(pixels(5000, 1, 1));
  const checked = await checkGame({ esbuild, engine, source: sourceOf({
    'project.triangle': project({ audio: { clips: { 'sounds/jump.wav': {} } }, input: { actions: { jump: { kind: 'button', bindings: [] }, run: { kind: 'button', bindings: ['KeyR'] } } } }),
    'main.scene': scene({ name: 'A', script: { file: 'a.ts' }, sprite: { texture: 'gone.png' } }), 'wide.png': png, 'sounds/jump.wav': 'wav', 'sounds/new.wav': 'wav',
    'a.ts': `import { Audio, Node2D } from 'incline';\nexport default class A extends Node2D {\n  onReady() {\n    Audio.play('jump.wav'); Audio.playOneShot("step.wav", 1);\n    // Audio.play('old.wav')\n    Audio.playSynced(['new.wav']);\n    Audio.play(\`step_\${1}.wav\`);\n  }\n}`,
  }) });
  expect(checked.warnings.map(({ about, kind, message }) => `${about} ${kind}: ${message}`)).toEqual([
    'input warning: project.triangle: the action "jump" has no key or button yet',
    'files error: main.scene: nodes[0].sprite.texture uses gone.png, which is not in the project',
    'textures warning: wide.png is 5000 × 1, and the graphics chips of some phones only take 4096',
    'sounds warning: a.ts:4 plays "step.wav", which is not in the project',
    'sounds warning: a.ts:6 plays "new.wav", which is not in the list of sounds of project.triangle',
  ]);
  expect(checked.counts).toEqual({ files: 5, scripts: new Map([['ts', 1]]), actions: 2, shaders: 0 });
  expect(checked.sizes.get('game/wide.png')).toBe(png.length);
});
