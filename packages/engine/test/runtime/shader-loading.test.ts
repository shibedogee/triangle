import { describe, expect, test } from 'vitest';
import { ShaderEffect } from '../../src/runtime/effects.ts';
import { kindOf } from '../../src/runtime/files/files.ts';
import { Node2D } from '../../src/runtime/node.ts';
import { startTestGame } from './fakes.ts';

const WGSL = 'struct Settings {\n  old: f32,\n}\n@group(1) @binding(0) var<uniform> settings: Settings;\nfn apply(color: vec4f, uv: vec2f) -> vec4f { return color * settings.old; }\n';
const GLSL = 'uniform float strength; // = 0.5 [0, 1]\nvec4 apply(vec4 color, vec2 uv) { return color * strength; }\n';

async function load(shader: string, renderer: 'webgpu' | 'webgl2', files: Record<string, string>, listed = Object.keys(files)) {
  let effect: ShaderEffect | null = null;
  const { game, requests } = await startTestGame({
    files, project: { files: listed, rendering: { renderer } },
    scripts: { 'a.js': class extends Node2D { static override exposed = { look: { type: 'shader' } }; look = shader; override onReady(): void { effect = new ShaderEffect(shader); } } },
    nodes: [{ name: 'A', script: { file: 'a.js' } }],
  });
  game.destroy();
  const { source, values } = effect!;
  return { source, values, asked: requests.map((url) => url.replace(/.*\/play\//, '')).filter((path) => /\.(wgsl|glsl)/.test(path)) };
}

describe('a shader that is written in GLSL by hand', () => {
  test('is a file of its own, which WebGL2 takes as it is', async () => {
    const { source, values, asked } = await load('glow.glsl', 'webgl2', { 'glow.glsl': GLSL });
    expect(asked).toEqual(['glow.glsl']);
    expect(source.settings.map(({ name }) => name)).toEqual(['strength']);
    expect(source.glsl).toContain('return color * strength;');
    expect(values.get('strength')).toBe(0.5);
  });

  test('has a translation beside it for WebGPU', async () => {
    const { source, values, asked } = await load('glow.glsl', 'webgpu', { 'glow.glsl': GLSL, 'glow.glsl.wgsl': 'the module' }, ['glow.glsl']);
    expect(asked.sort()).toEqual(['glow.glsl', 'glow.glsl.wgsl']);
    expect(source.wgsl).toBe('the module');
    expect(values.get('strength')).toBe(0.5);
  });

  test('takes the place of what is made from a WGSL file, by the same name', async () => {
    const files = { 'glow.wgsl': WGSL, 'glow.wgsl.glsl': GLSL };
    const gl = await load('glow.wgsl', 'webgl2', files);
    expect(gl.source.settings.map(({ name }) => name)).toEqual(['strength']);
    const gpu = await load('glow.wgsl', 'webgpu', { ...files, 'glow.wgsl.glsl.wgsl': 'the module' }, Object.keys(files));
    expect(gpu.source.settings.map(({ name }) => name)).toEqual(['strength']);
    expect(gpu.source.wgsl).toBe('the module');
  });

  test('is told apart from the GLSL that a build puts beside a WGSL file', async () => {
    const files = { 'glow.wgsl': WGSL, 'glow.wgsl.glsl': '#version 300 es\nvoid main() {}' };
    const { source } = await load('glow.wgsl', 'webgl2', files, ['glow.wgsl']);
    expect(source.settings.map(({ name }) => name)).toEqual(['old']);
    expect(source.glsl).toBe(files['glow.wgsl.glsl']);
  });

  test('is a shader by its ending, but what is beside a WGSL file is no other one', () => {
    expect(['a.glsl', 'a.wgsl', 'a.wgsl.glsl', 'a.glsl.wgsl'].map(kindOf)).toEqual(['shader', 'shader', 'text', 'text']);
  });
});
