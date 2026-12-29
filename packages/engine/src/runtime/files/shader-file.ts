import type { ShaderSetting, ShaderSource } from '../../render/types.ts';
import { Place } from './check.ts';

/** How many numbers each type has, and at which multiple of 4 bytes it has to start in a struct. */
const TYPES: Readonly<Record<string, readonly [count: number, align: number]>> = {
  f32: [1, 1],
  'vec2<f32>': [2, 2],
  vec2f: [2, 2],
  'vec3<f32>': [3, 4],
  vec3f: [3, 4],
  'vec4<f32>': [4, 4],
  vec4f: [4, 4],
};

const withoutComments = (wgsl: string): string =>
  wgsl.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * Finds the settings of a shader file: the fields of `struct Settings`, and its textures. They are
 * numbers of 32 bits, alone or up to four together.
 */
export function readShader(path: string, wgsl: string, glsl: string | null): ShaderSource {
  const at = new Place(path);
  const code = withoutComments(wgsl);
  if (!/\bfn\s+apply\s*\(/.test(code)) {
    at.fail('must have a function "fn apply(color: vec4f, uv: vec2f) -> vec4f"');
  }
  const settings: ShaderSetting[] = [];
  let offset = 0;
  const body = /\bstruct\s+Settings\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
  for (const field of body.split(',')) {
    if (field.trim() === '') continue;
    const [, name = '', type = ''] = /^\s*(\w+)\s*:\s*([\w<>]+)\s*$/.exec(field.replace(/\s*<\s*f32\s*>/, '<f32>')) ?? [];
    const [count, align] = TYPES[type] ?? at.fail(`has a setting "${field.trim()}", but settings are f32, vec2f, vec3f or vec4f`);
    offset = Math.ceil(offset / align) * align;
    settings.push({ name, offset, count });
    offset += count;
  }
  const textures = [...code.matchAll(/\bvar\s+(\w+)\s*:\s*texture_2d<f32>/g)].map((match) => match[1]!);
  return { name: path, wgsl, glsl, settings, size: Math.max(Math.ceil(offset / 4) * 4, 4), textures };
}
