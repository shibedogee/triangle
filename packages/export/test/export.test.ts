import { dartTools } from '@triangle/dart/node';
import * as esbuild from 'esbuild';
import { inflateRawSync } from 'node:zlib';
import { INCLINE_NAMES } from '@triangle/scripts';
import { ShaderError } from '@triangle/shaders';
import { describe, expect, test } from 'vitest';
import { type ExportError, exportGame, type ExportOptions, type FileSource, zip } from '../src/index.ts';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (data: Uint8Array | undefined) => new TextDecoder().decode(data);

const sourceOf = (files: Record<string, string>): FileSource => ({
  list: async () => Object.keys(files),
  read: async (path) => (files[path] === undefined ? null : encode(files[path])),
});

const engine = sourceOf({
  'page.js': 'export const runPage = (options) => (globalThis.page = options);',
  // Scripts that aren't made short import all names.
  'incline.js': INCLINE_NAMES.map((name) => `export class ${name} {}`).join('\n'),
  'THIRD-PARTY-NOTICES.txt': 'Licenses',
});

const project = (more: object = {}) =>
  JSON.stringify({ format: 1, name: 'Fish & <chips>', startScene: 'main.scene', ...more });
const scene = (...nodes: object[]) => JSON.stringify({ format: 1, name: 'Main', nodes });
const SCRIPT = 'import { Node2D } from "incline"; export default class A extends Node2D {}';

const run = (files: Record<string, string>, options: Partial<ExportOptions> = {}) =>
  exportGame({ esbuild, engine, source: sourceOf({ 'project.triangle': project(), ...files }), ...options });

test('a folder has the page, the engine, the scripts and the files of the game', async () => {
  const { files, unused, warnings } = await run(
    {
      'main.scene': scene({ name: 'A', script: { file: 'scripts/a.ts' }, sprite: { texture: 'fish.png' } }),
      'scripts/a.ts': `${SCRIPT}; const level = 'level_2.scene';`,
      'scripts/unused.ts': 'this is not a script',
      'level_2.scene': scene({ name: 'B', prefab: 'c.prefab' }),
      'c.prefab': JSON.stringify({ format: 1, node: { name: 'C', sprite: { texture: 'art/sea.png' } } }),
      ...{ 'fish.png': 'png', 'fish.sheet': '{"format":1}', 'art/sea.png': 'png', 'art/old.png': 'png' },
      ...{ '.git/config': '', 'node_modules/x/index.js': '', 'README.md': '', 'package.json': '{}' },
      'glow.wgsl': 'fn apply(color: vec4f, uv: vec2f) -> vec4f { return color; }',
    },
    { renderer: 'webgl2' },
  );
  expect([...files.keys()].sort()).toEqual([
    'THIRD-PARTY-NOTICES.txt',
    'embed.js',
    'engine/incline.js',
    'engine/page.js',
    ...['art/old.png', 'art/sea.png', 'c.prefab', 'fish.png', 'fish.sheet', 'glow.wgsl', 'glow.wgsl.glsl', 'level_2.scene', 'main.scene', 'project.triangle'].map((path) => `game/${path}`),
    'index.html',
    'scripts.js',
    'start.js',
  ]);
  expect(warnings).toEqual([]);
  expect([...unused].sort()).toEqual(['art/old.png', 'glow.wgsl', 'scripts/unused.ts']);
  expect(JSON.parse(decode(files.get('game/project.triangle'))).files).toContain('art/sea.png');
  expect(decode(files.get('index.html'))).toContain('<title>Fish &amp; &lt;chips&gt;</title>');
  expect(decode(files.get('start.js'))).toContain("loadScript, renderer: \"webgl2\" });");
  expect(decode(files.get('embed.js'))).toContain("new URL(\"game/project.triangle\", import.meta.url), loadScript, renderer: \"webgl2\", ...options }");
  expect(decode(files.get('game/glow.wgsl.glsl'))).toContain('#version 300 es');
});

test('a game for one graphics API leaves out what only the other one needs', async () => {
  const whole = sourceOf({
    'page.js': 'export const runPage = () => import("./webGpuBackend-1.js").catch(() => import("./webGl2Backend-2.js"));',
    ...{ 'incline.js': '', 'THIRD-PARTY-NOTICES.txt': 'Licenses', 'webGpuBackend-1.js': 'console.log("draws with WebGPU")', 'webGl2Backend-2.js': 'console.log("draws with WebGL2")' },
  });
  for (const [renderer, inFolder, inPage] of [['auto', 2, ['WebGPU', 'WebGL2']], ['webgpu', 1, ['WebGPU']], ['webgl2', 1, ['WebGL2']]] as const) {
    const files = { 'project.triangle': project({ rendering: { renderer } }), 'main.scene': scene() };
    const folder = await run(files, { engine: whole });
    expect([...folder.files.keys()].filter((path) => path.includes('Backend'))).toHaveLength(inFolder);
    const page = decode((await run(files, { engine: whole, shape: 'html' })).files.get('index.html'));
    expect(['WebGPU', 'WebGL2'].filter((name) => page.includes(`draws with ${name}`))).toEqual(inPage);
  }
});

test('files that nothing names can be left out', async () => {
  const { files } = await run(
    { 'main.scene': scene(), 'old.png': '', 'secret.json': '{}' },
    { onlyUsedFiles: true, debug: true },
  );
  expect([...files.keys()].filter((path) => path.startsWith('game/')).sort()).toEqual(['game/main.scene', 'game/project.triangle']);
  expect(files.has('scripts.js.map')).toBe(true);
});

test('a script that imports the engine anyway is noted, without a warning', async () => {
  const { notes, warnings } = await run({
    'main.scene': scene({ name: 'A', script: { file: 'a.js' } }, { name: 'B', script: { file: 'b.js' } }),
    'a.js': `\n${SCRIPT}`,
    'b.js': 'export default class B extends Node2D {}',
  });
  expect(notes).toEqual(['a.js:2: Engine classes are already imported, so this is ignored.']);
  expect(warnings).toEqual([]);
});

test('one HTML file holds everything', async () => {
  const { files } = await run(
    { 'main.scene': scene({ name: 'A', script: { file: 'a.js' } }), 'a.js': SCRIPT, 'i.png': 'icon' },
    { shape: 'html', icon: 'i.png' },
  );
  expect([...files.keys()]).toEqual(['index.html', 'THIRD-PARTY-NOTICES.txt']);
  const html = decode(files.get('index.html'));
  expect(html).toContain(`href="data:image/png;base64,${btoa('icon')}"`);
  expect(html).not.toMatch(/import .* from/);
});

test('the source map of one HTML file has the scripts, and not the files of the game once more', async () => {
  const picture = 'not a picture '.repeat(100);
  const files = { 'main.scene': scene({ name: 'A', script: { file: 'a.js' }, sprite: { texture: 'i.png' } }), 'a.js': SCRIPT, 'i.png': picture };
  const { files: out } = await run(files, { shape: 'html', debug: true });
  const html = decode(out.get('index.html'));
  const [, map] = /\/\/# sourceMappingURL=data:application\/json;base64,(\S+)\s*<\/script>/.exec(html)!;
  const { sources, sourcesContent } = JSON.parse(atob(map!)) as { sources: string[]; sourcesContent: string[] };
  expect(sources.some((path) => path.endsWith('a.js'))).toBe(true);
  expect(sources.filter((path) => path.includes('engine/'))).toEqual([]);
  expect(sourcesContent.join('')).not.toContain(btoa(picture));
  expect(html.split(btoa(picture)).length).toBe(2);
});

test('it is known what takes up the room, in a folder and in one HTML file', async () => {
  const files = { 'main.scene': scene({ name: 'A', script: { file: 'a.js' }, sprite: { texture: 'i.png' } }), 'a.js': SCRIPT, 'i.png': 'x'.repeat(3000) };
  const folder = await run(files);
  expect(folder.sizes).toEqual(new Map([...folder.files].map(([path, { length }]) => [path, length])));
  const { files: out, sizes } = await run(files, { shape: 'html', debug: true });
  expect(sizes.get('game/i.png')).toBeGreaterThanOrEqual(4000);
  expect(sizes.get('game/i.png')).toBeLessThan(4100);
  for (const path of ['game/main.scene', 'scripts.js', 'scripts.js.map', 'engine/', 'THIRD-PARTY-NOTICES.txt']) expect(sizes.get(path), path).toBeGreaterThan(0);
  expect([...sizes.values()].reduce((sum, size) => sum + size, 0)).toBe(out.get('index.html')!.length);
});

test('names of files can have any letters in one HTML file', async () => {
  const name = 'a</script><!--<script>ä.png';
  const { files } = await run({ 'main.scene': scene({ name: 'A', sprite: { texture: name } }), [name]: 'x' }, { shape: 'html' });
  const html = decode(files.get('index.html'));
  const [, text] = /<script type="application\/json" id="files">(.*?)<\/script>/s.exec(html)!;
  expect(Object.keys(JSON.parse(text!) as object)).toContain(name);
});

test('all mistakes in a project are found at once', async () => {
  const error = await run({
    'main.scene': scene({ name: 'A', script: { file: 'a.js' }, sprite: { texture: 'none.png' } }),
    'a.js': 'let x = ;',
    'other.scene': scene({ name: 'B', wrong: 1 }),
    'bad.wgsl': 'fn apply(color: vec4f, uv: vec2f) -> vec4f { return uv; }',
  }).catch((failure: unknown) => failure as Error);
  const { message } = error as Error;
  expect(message).toContain('main.scene: nodes[0].sprite.texture uses none.png, which is not in the project');
  expect(message).toContain('other.scene: nodes[0] has an unknown key "wrong"');
  expect(message).toContain('bad.wgsl: ');
  expect(message).toContain('a.js:1:9: Unexpected ";"');
  await expect(run({})).rejects.toThrow('startScene is main.scene, which is not in the project');
  await expect(run({ 'project.triangle': '{}' })).rejects.toThrow('project.triangle: format is missing');
});

test('a zip has the files as they were', async () => {
  const text = 'the same words again and again, '.repeat(50);
  const files = new Map([['a/ä.txt', encode(text)], ['b.bin', new Uint8Array([1, 2, 3])]]);
  const data = await zip(files);
  const view = new DataView(data.buffer);
  const found = new Map<string, Uint8Array>();
  // From the end: the list of files, and from there each file.
  const end = data.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  expect(view.getUint16(end + 10, true)).toBe(2);
  for (let at = view.getUint32(end + 16, true); at < end; ) {
    const [method, packed] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true)];
    const [nameLength, extraLength] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true)];
    const name = decode(data.subarray(at + 46, at + 46 + nameLength));
    const start = view.getUint32(at + 42, true);
    const from = start + 30 + nameLength + view.getUint16(start + 28, true);
    const body = data.subarray(from, from + packed);
    found.set(name, method === 8 ? new Uint8Array(inflateRawSync(body)) : body);
    at += 46 + nameLength + extraLength;
  }
  expect(decode(found.get('a/ä.txt'))).toBe(text);
  expect(found.get('b.bin')).toEqual(new Uint8Array([1, 2, 3]));
  expect(data.length).toBeLessThan(text.length);
});

test('the files in a zip have the date on which it was made', async () => {
  const date = new Date(2026, 11, 30, 17, 45, 31);
  const data = await zip(new Map([['a.txt', encode('a')], ['b.txt', encode('b')]]), { date });
  const view = new DataView(data.buffer);
  const list = view.getUint32(data.length - 6, true);
  // Each file says it twice: right before its data, and in the list at the end.
  for (const [at, name] of [[0, 30], [list, 46]] as const) {
    const fields = at === 0 ? 10 : list + 12;
    const [time, day] = [view.getUint16(fields, true), view.getUint16(fields + 2, true)];
    expect([(day >> 9) + 1980, (day >> 5) & 15, day & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2]).toEqual([2026, 12, 30, 17, 45, 30]);
    // The same in UTC, for computers in other time zones.
    const extra = at + name + 'a.txt'.length;
    expect([view.getUint16(extra, true), view.getUint16(extra + 2, true), view.getUint8(extra + 4), view.getUint32(extra + 5, true)]).toEqual([0x5455, 5, 1, date.getTime() / 1000]);
  }
  const now = new DataView((await zip(new Map([['a.txt', encode('a')]]))).buffer);
  expect(Math.abs(now.getUint32(30 + 'a.txt'.length + 5, true) - Date.now() / 1000)).toBeLessThan(5);
});

describe('shaders that are written in GLSL by hand', () => {
  const WGSL = 'fn apply(color: vec4f, uv: vec2f) -> vec4f { return color; }';
  const GLSL = 'uniform float strength;\nvec4 apply(vec4 color, vec2 uv) {\n  return color * strength;\n}\n';
  const ONLY_GL = 'uniform sampler2D ramp;\nvec4 twice(sampler2D from, vec2 uv) {\n  return texture(from, uv) * 2.0;\n}\nvec4 apply(vec4 color, vec2 uv) {\n  return twice(ramp, uv);\n}\n';
  const FILES = { 'main.scene': scene(), 'a.wgsl': WGSL, 'a.wgsl.glsl': GLSL, 'b.glsl': GLSL, 'c.wgsl': WGSL, 'old/d.glsl.archived': 'not in the game' };
  const shaders = (files: ReadonlyMap<string, unknown>) => [...files.keys()].filter((path) => /\.(wgsl|glsl)/.test(path)).map((path) => path.slice('game/'.length)).sort();
  const listed = (files: ReadonlyMap<string, Uint8Array>) => (JSON.parse(decode(files.get('game/project.triangle'))) as { files: string[] }).files.filter((path) => /\.(wgsl|glsl)/.test(path)).sort();

  test('go into the game with what WebGPU needs, and take the place of what is made from the WGSL', async () => {
    const { files } = await run(FILES);
    expect(shaders(files)).toEqual(['a.wgsl', 'a.wgsl.glsl', 'a.wgsl.glsl.wgsl', 'b.glsl', 'b.glsl.wgsl', 'c.wgsl', 'c.wgsl.glsl']);
    expect(decode(files.get('game/a.wgsl.glsl'))).toBe(GLSL);
    expect(decode(files.get('game/b.glsl.wgsl'))).toContain('fn triangle_fragment(');
    // The game knows by this list which are by hand.
    expect(listed(files)).toEqual(['a.wgsl', 'a.wgsl.glsl', 'b.glsl', 'c.wgsl']);
  });

  test('need no WGSL in a game for WebGL2 only, so they can use what WebGPU doesn’t have', async () => {
    const { files } = await run({ ...FILES, 'b.glsl': ONLY_GL }, { renderer: 'webgl2' });
    expect(shaders(files)).toEqual(['a.wgsl', 'a.wgsl.glsl', 'b.glsl', 'c.wgsl', 'c.wgsl.glsl']);
  });

  test('are a mistake with its line where WebGPU can’t take them', async () => {
    const error = await run({ ...FILES, 'b.glsl': ONLY_GL }).catch((failure: unknown) => failure as ExportError);
    expect((error as ExportError).problems).toMatchObject([{ kind: 'error', place: { path: 'b.glsl', line: 2 } }]);
  });

  test('are looked at by WebGL2 itself where that is there', async () => {
    const seen: string[] = [];
    const checkGlsl = (path: string): void => { seen.push(path); if (path === 'b.glsl') throw new ShaderError('no', 3, 1); };
    const error = await run(FILES, { renderer: 'webgl2', checkGlsl }).catch((failure: unknown) => failure as ExportError);
    expect(seen).toEqual(['a.wgsl.glsl', 'b.glsl']);
    expect((error as ExportError).problems).toMatchObject([{ message: 'b.glsl: no (line 3, column 1)', place: { path: 'b.glsl', line: 3 } }]);
  });

  test('go with their WGSL if only used files are wanted, and an old build beside it is made anew', async () => {
    const { files, unused } = await run({ ...FILES, 'main.scene': scene({ name: 'A', script: { file: 'a.js' } }), 'a.js': `${SCRIPT}; const look = 'a.wgsl', other = 'c.wgsl';`, 'c.wgsl.glsl': '#version 300 es\nsmooth in vec2 _vs2fs_location0;\nvoid main() {}' }, { onlyUsedFiles: true, renderer: 'webgl2' });
    expect(shaders(files)).toEqual(['a.wgsl', 'a.wgsl.glsl', 'c.wgsl', 'c.wgsl.glsl']);
    expect(decode(files.get('game/c.wgsl.glsl'))).toContain('_fs2p_location0');
    expect(unused).toEqual(['b.glsl']);
  });
});

test('a game with a script in Dart brings the license of Dart along, also in one file', async () => {
  const files = {
    'main.scene': scene({ name: 'A', script: { file: 'scripts/a.dart' } }),
    'scripts/a.dart': "import 'package:incline/incline.dart';\nclass A extends Node2D {}",
  };
  const { files: out, notes } = await run(files, { dart: dartTools });
  expect(decode(out.get('THIRD-PARTY-NOTICES.txt'))).toMatch(/^Licenses\n[\s\S]*\nDart\n\nCopyright 2012, the Dart project authors\./);
  expect(notes).toEqual(['scripts/a.dart:1: Engine classes are already imported, so this is ignored.']);
  const { files: single } = await run(files, { dart: dartTools, shape: 'html' });
  expect(decode(single.get('index.html'))).toContain('the Dart project authors');
}, 30_000);
