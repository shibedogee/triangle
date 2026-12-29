import type { ShaderSetting, ShaderSource, ShaderTexture } from '../../render/types.ts';
import { effectModule } from '../../render/effects/module.ts';
import { Place } from './check.ts';

/** How many numbers each type has. */
const TYPES: Readonly<Record<string, number>> = { f32: 1, 'vec2<f32>': 2, vec2f: 2, 'vec3<f32>': 3, vec3f: 3, 'vec4<f32>': 4, vec4f: 4 };

const withoutComments = (wgsl: string): string =>
  wgsl.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

/** Reads the comment `= 0.5 [0, 1]` or `= #FFD24A` after a setting, which is its usual value and its range. */
export function usualOf(comment: string, count: number): Pick<ShaderSetting, 'first' | 'range'> {
  const number = String.raw`-?[\d.]+`;
  const [, text, least, most] = new RegExp(String.raw`^\s*=\s*(#[\da-f]{6}|${number}(?:\s*,\s*${number})*)(?:\s*\[\s*(${number})\s*,\s*(${number})\s*\])?`, 'i').exec(comment) ?? [];
  const range = least === undefined ? undefined : ([Number(least), Number(most)] as const);
  if (text === undefined) return { first: undefined, range };
  const color = Number.parseInt(text.slice(1), 16);
  const parts = text.startsWith('#') ? [color >> 16, (color >> 8) & 255, color & 255].map((part) => part / 255) : text.split(',').map(Number);
  // An alpha that isn't given is 1.
  if (text.startsWith('#') && count === 4) parts.push(1);
  if (parts.length !== count || parts.some(Number.isNaN)) return { first: undefined, range };
  return { first: count === 1 ? parts[0]! : parts, range };
}

/** Puts settings one after the other as both shader languages do. Its result is their size in numbers. */
export class SettingList {
  readonly settings: ShaderSetting[] = [];
  #offset = 0;

  add(name: string, count: number, comment: string): void {
    // Three numbers start where four would.
    const align = count === 3 ? 4 : count;
    const offset = Math.ceil(this.#offset / align) * align;
    this.settings.push({ name, offset, count, ...usualOf(comment, count) });
    this.#offset = offset + count;
  }

  get size(): number {
    return Math.max(Math.ceil(this.#offset / 4) * 4, 4);
  }
}

const VARIABLE = /@group\(\s*(\d+)\s*\)\s*@binding\(\s*(\d+)\s*\)\s*var\s*(?:<\s*uniform\s*>)?\s*(\w+)\s*:\s*([\w<>]+)/g;

/**
 * Finds the settings of a shader file: the fields of `struct Settings`, and its textures. They are
 * numbers of 32 bits, alone or up to four together.
 */
export function readShader(path: string, wgsl: string, glsl: string | null): ShaderSource {
  const at: Place = new Place(path);
  const code = withoutComments(wgsl);
  if (!/\bfn\s+apply\s*\(/.test(code)) {
    at.fail('must have a function "fn apply(color: vec4f, uv: vec2f) -> vec4f"');
  }
  const list = new SettingList();
  const body = /\bstruct\s+Settings\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
  for (const field of body.split(',')) {
    if (field.trim() === '') continue;
    const [, name = '', type = ''] = /^\s*(\w+)\s*:\s*([\w<>]+)\s*$/.exec(field.replace(/\s*<\s*f32\s*>/, '<f32>')) ?? [];
    const count = TYPES[type] ?? at.fail(`has a setting "${field.trim()}", but settings are f32, vec2f, vec3f or vec4f`);
    list.add(name, count, new RegExp(String.raw`\b${name}\s*:[^\n/]*//(.*)`).exec(wgsl)?.[1] ?? '');
  }
  const variables = [...code.matchAll(VARIABLE)].map(([, group, binding, name, type]) => ({
    group: Number(group),
    binding: Number(binding),
    name: name!,
    type: type!,
  }));
  const textures: ShaderTexture[] = [];
  for (const { group, binding, name, type } of variables) {
    if (group !== 1) at.fail(`has "${name}" in group ${group}, but only group 1 is free for shaders`);
    if (type === 'Settings' && binding !== 0) at.fail(`has its settings at binding ${binding}, but they must be at binding 0`);
    if (type !== 'texture_2d<f32>') continue;
    const sampler = variables.find((other) => other.type === 'sampler' && other.binding === binding + 1);
    if (sampler === undefined) {
      at.fail(`needs a sampler right after the texture "${name}": "@group(1) @binding(${binding + 1}) var ${name}Sampler: sampler;"`);
    }
    textures.push({ name, binding, sampler: sampler.binding });
  }
  return { name: path, wgsl: effectModule(wgsl), glsl, settings: list.settings, size: list.size, textures };
}
