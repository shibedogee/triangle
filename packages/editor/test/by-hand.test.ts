import { describe, expect, test } from 'vitest';
import { LoadError } from 'triangle/files';
import { decode, encode, OpenProject, PROJECT_FILE } from '../src/project/project.ts';
import type { Bytes, FileStore } from '../src/project/store.ts';
import { archive, archivesOf, byHandOf, drawsNothing, mistakeIn, putBack, shaderFile, shaderOf } from '../src/shader/by-hand.ts';
import { fromLog } from '../src/shader/gl-check.ts';

const WGSL = 'fn apply(color: vec4f, uv: vec2f) -> vec4f { return color; }\n';
const GLSL = 'uniform float strength; // = 0.5 [0, 2]\nvec4 apply(vec4 color, vec2 uv) {\n  return color * strength;\n}\n';
/** WebGL2 takes it, and WebGPU doesn't. */
const ONLY_GL = 'uniform sampler2D ramp;\nuniform vec3 tint; // = #FF0000\nvec4 twice(sampler2D from, vec2 uv) {\n  return texture(from, uv) * 2.0;\n}\nvec4 apply(vec4 color, vec2 uv) {\n  return twice(ramp, uv);\n}\n';
const MADE = '#version 300 es\nsmooth in vec2 _vs2fs_location0;\nvoid main() {}\n';

async function open(files: Record<string, string>): Promise<{ project: OpenProject; stored: () => Record<string, string> }> {
  const kept = new Map<string, Bytes>(Object.entries({ [PROJECT_FILE]: JSON.stringify({ format: 1, name: 'Test', startScene: 'a.scene', display: { width: 640, height: 360 } }), ...files }).map(([path, text]) => [path, encode(text)]));
  const store: FileStore = {
    readAll: async () => new Map(kept), read: async (path) => kept.get(path) ?? null,
    writeAll: async (all) => { for (const [path, data] of all) kept.set(path, data); }, remove: async (path) => { kept.delete(path); },
  };
  const project = await OpenProject.open({ id: 'x', name: 'Test', kind: 'browser', opened: 0, renderer: 'auto' }, store);
  return { project, stored: () => Object.fromEntries([...kept].filter(([path]) => path !== PROJECT_FILE).map(([path, data]) => [path, decode(data)])) };
}

describe('GLSL that is written by hand', () => {
  test('is a file of its own or lies beside its WGSL, but isn’t what a build has made', async () => {
    const { project } = await open({ 'a.glsl': GLSL, 'b.wgsl': WGSL, 'b.wgsl.glsl': GLSL, 'c.wgsl': WGSL, 'c.wgsl.glsl': MADE, 'd.wgsl': WGSL });
    expect(['a.glsl', 'b.wgsl', 'c.wgsl', 'd.wgsl'].map((path) => byHandOf(project, path))).toEqual(['a.glsl', 'b.wgsl.glsl', null, null]);
    expect(project.filesOfKind('shader')).toEqual(['a.glsl', 'b.wgsl', 'c.wgsl', 'd.wgsl']);
    // The game takes those that are listed for written by hand.
    expect(project.runnable().files).toEqual(['a.glsl', 'b.wgsl', 'b.wgsl.glsl', 'c.wgsl', 'd.wgsl']);
    expect(['a.glsl', 'a.glsl.archived', 'b.wgsl.glsl', 'b.wgsl.glsl.2.archived', 'b.wgsl'].map(shaderOf)).toEqual(['a.glsl', 'a.glsl', 'b.wgsl', 'b.wgsl', 'b.wgsl']);
  });

  test('is fine or has a mistake at a place, for the graphics APIs that are asked for', () => {
    expect(mistakeIn('a.glsl', GLSL, ['webgpu', 'webgl2'])).toBeNull();
    expect(mistakeIn('a.glsl', ONLY_GL, ['webgl2'])).toBeNull();
    expect(mistakeIn('a.glsl', ONLY_GL, ['webgpu', 'webgl2'])).toMatchObject({ line: 3, api: 'webgpu' });
    expect(mistakeIn('a.glsl', '\nuniform int a;\nvec4 apply(vec4 color, vec2 uv) { return color; }', ['webgl2'])).toMatchObject({ line: 2, column: 1, message: expect.stringMatching(/^has a uniform "a"/) });
  });

  test('is put away beside the WGSL, whose own GLSL is used from then on', async () => {
    const { project, stored } = await open({ 'b.wgsl': WGSL, 'b.wgsl.glsl': ONLY_GL });
    // What isn't saved yet counts too.
    project.textDoc('b.wgsl.glsl').value.value = `${ONLY_GL}// new\n`;
    expect(await archive(project, 'b.wgsl.glsl')).toBe('b.wgsl.glsl.archived');
    expect(stored()).toEqual({ 'b.wgsl': WGSL, 'b.wgsl.glsl.archived': `${ONLY_GL}// new\n` });
    expect(byHandOf(project, 'b.wgsl')).toBeNull();
    expect(archivesOf(project, 'b.wgsl')).toEqual(['b.wgsl.glsl.archived']);
    expect(drawsNothing(project, 'b.wgsl')).toBe(false);
    await putBack(project, 'b.wgsl.glsl.archived');
    expect(stored()).toEqual({ 'b.wgsl': WGSL, 'b.wgsl.glsl': `${ONLY_GL}// new\n` });
  });

  test('that has no WGSL leaves a shader in its place that changes nothing, with the same settings', async () => {
    const { project, stored } = await open({ 'fx/a.glsl': ONLY_GL });
    await archive(project, 'fx/a.glsl');
    const stub = stored()['fx/a.glsl']!;
    expect(stored()['fx/a.glsl.archived']).toBe(ONLY_GL);
    expect(stub).toContain('a.glsl.archived');
    // Nothing of it is cut off in the editor.
    expect(Math.max(...stub.split('\n').map(({ length }) => length))).toBeLessThan(90);
    expect(stub).toContain('uniform vec3 tint; // = #FF0000\nuniform sampler2D ramp;\n');
    expect(stub).toMatch(/vec4 apply\(vec4 color, vec2 uv\) \{\n  return color;\n\}\n$/);
    expect(mistakeIn('fx/a.glsl', stub, ['webgpu', 'webgl2'])).toBeNull();
    expect(drawsNothing(project, 'fx/a.glsl')).toBe(true);
    await putBack(project, 'fx/a.glsl.archived');
    expect(stored()).toEqual({ 'fx/a.glsl': ONLY_GL });
    expect(drawsNothing(project, 'fx/a.glsl')).toBe(false);
  });

  test('never takes the place of another one that was put away, or of what was written since', async () => {
    const { project, stored } = await open({ 'a.glsl': ONLY_GL });
    await archive(project, 'a.glsl');
    await project.write('a.glsl', GLSL);
    expect(await archive(project, 'a.glsl')).toBe('a.glsl.2.archived');
    expect(archivesOf(project, 'a.glsl')).toEqual(['a.glsl.2.archived', 'a.glsl.archived']);
    await project.write('a.glsl', `${GLSL}// third\n`);
    await putBack(project, 'a.glsl.archived');
    expect(stored()).toEqual({ 'a.glsl': ONLY_GL, 'a.glsl.2.archived': GLSL, 'a.glsl.3.archived': `${GLSL}// third\n` });
  });

  test('moves with its shader, and so does what was put away', async () => {
    const { project } = await open({ 'b.wgsl': WGSL, 'b.wgsl.glsl': GLSL, 'b.wgsl.glsl.archived': ONLY_GL, 'b.wgsl.txt': 'other', 'a.glsl': GLSL, 'a.glsl.2.archived': ONLY_GL });
    await project.rename('b.wgsl', 'fx/glow.wgsl');
    await project.rename('a.glsl', 'fx/fog.glsl');
    expect(project.paths.value).toEqual(['fx/fog.glsl', 'fx/fog.glsl.2.archived', 'fx/glow.wgsl', 'fx/glow.wgsl.glsl', 'fx/glow.wgsl.glsl.archived', 'b.wgsl.txt', PROJECT_FILE]);
  });
});

describe('what a game asks for beside its shaders', () => {
  const files: Record<string, string> = { 'a.glsl': GLSL, 'b.wgsl': WGSL, 'b.wgsl.glsl': GLSL, 'c.wgsl': WGSL, 'c.wgsl.glsl': `${MADE}// old`, 'only.glsl': ONLY_GL };
  const ask = async (path: string, ...apis: ('webgpu' | 'webgl2')[]): Promise<string | null> => (await shaderFile(path, (each) => files[each] ?? null, apis))?.text() ?? null;

  test('is what was written by hand, or made from it', async () => {
    expect(await ask('a.glsl', 'webgpu', 'webgl2')).toBe(GLSL);
    expect(await ask('b.wgsl.glsl', 'webgl2')).toBe(GLSL);
    expect(await ask('a.glsl.wgsl', 'webgpu')).toContain('fn triangle_fragment(');
    expect(await ask('b.wgsl.glsl.wgsl', 'webgpu')).toContain('fn triangle_fragment(');
    // An old build doesn't count.
    expect(await ask('c.wgsl.glsl', 'webgl2')).toMatch(/^#version 300 es[\s\S]*_vs2fs_location0(?![\s\S]*\/\/ old)/);
    expect(await ask('b.wgsl', 'webgl2')).toBeNull();
    expect(await ask('none.wgsl.glsl', 'webgl2')).toBeNull();
  });

  test('says which file has the mistake, and where', async () => {
    const error = await ask('only.glsl.wgsl', 'webgpu').catch((failure: unknown) => failure as LoadError) as LoadError;
    expect(error).toBeInstanceOf(LoadError);
    expect(error.path).toBe('only.glsl');
    expect(error.message).toMatch(/^only\.glsl can’t run on WebGPU: .*\(line 3, column \d+\)$/);
    expect(error.cause).toMatchObject({ line: 3, api: 'webgpu' });
  });
});

test('the browser’s words for a mistake in GLSL become a message with the place of the author', () => {
  const glsl = 'vec4 apply(vec4 color, vec2 uv) {\n  return colour;\n}\n';
  expect(fromLog("ERROR: 0:14: 'colour' : undeclared identifier\nERROR: 0:14: 'return' : function return is not matching type:\n\0", 12, glsl)).toMatchObject({ line: 2, column: 10, api: 'webgl2', message: "'colour': undeclared identifier (line 2, column 10)" });
  expect(fromLog("ERROR: 0:15: '' : syntax error\n", 12, glsl)).toMatchObject({ line: 3, column: 1, message: 'syntax error (line 3, column 1)' });
  // Mesa, and NVIDIA's own compiler.
  expect(fromLog('0:14(9): error: `colour\' undeclared\n', 12, glsl)).toMatchObject({ line: 2, column: 9, message: "`colour' undeclared (line 2, column 9)" });
  expect(fromLog('0(14) : error C1503: undefined variable "colour"\n', 12, glsl)).toMatchObject({ line: 2, column: 10, message: 'undefined variable "colour" (line 2, column 10)' });
  expect(fromLog('Something else', 12, glsl)).toMatchObject({ line: 0, message: 'Something else' });
});

test('a mistake in an archived file is told without the name of the file, as in any other', () => {
  const wanted = { message: 'must have a function "vec4 apply(vec4 color, vec2 uv)"', line: 0 };
  for (const path of ['shaders/a.glsl', 'shaders/a.glsl.archived', 'shaders/a.wgsl.glsl.2.archived']) {
    const { message, line } = mistakeIn(path, '', ['webgpu'])!;
    expect({ message, line }, path).toEqual(wanted);
  }
});
