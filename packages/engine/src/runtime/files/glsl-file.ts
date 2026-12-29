import { GLSL_HELP, GLSL_MAIN, GLSL_PASS } from '../../render/effects/module.ts';
import type { ShaderSetting, ShaderSource, ShaderTexture } from '../../render/types.ts';
import { Place } from './check.ts';
import { SettingList } from './shader-file.ts';

/** What someone wrote in a GLSL file, taken apart. */
export interface GlslParts {
  readonly settings: readonly ShaderSetting[];
  readonly size: number;
  readonly textures: readonly ShaderTexture[];
  /** The text without its uniforms, with everything else at the line and the column where it was. */
  readonly body: string;
}

const TYPES: Readonly<Record<string, number>> = { float: 1, vec2: 2, vec3: 3, vec4: 4 };
const UNIFORM = /(?:\blayout\s*\([^)]*\)\s*)?\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s*([^;{]*)([;{])/g;

/** Spaces in place of what isn't meant to be there, so that all lines and columns stay. */
const blank = (text: string): string => text.replace(/[^\n]/g, ' ');

/** Whether it is what the build makes from WGSL, which has a name of naga in it. By hand, only `apply` is written. */
export const isGenerated = (glsl: string): boolean => /\bin\s+vec2\s+_vs2fs_location0\b/.test(withoutComments(glsl));
const withoutComments = (glsl: string): string => glsl.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, blank);

/** Finds the settings and the textures of a shader in GLSL, which are its uniforms. */
export function takeApart(path: string, text: string): GlslParts {
  const code = withoutComments(text);
  const fail = (problem: string, index: number): never => {
    const before = text.slice(0, index).split('\n');
    return new Place(path).fail(`${problem} (line ${before.length}, column ${before.at(-1)!.length + 1})`);
  };
  const main = /\bvoid\s+main\s*\(/.exec(code);
  if (main !== null) fail('has a function "main", which the engine writes itself. Shaders of Triangle have a function "vec4 apply(vec4 color, vec2 uv)" in its place', main.index);
  if (!/\bvec4\s+apply\s*\(/.test(code)) new Place(path).fail('must have a function "vec4 apply(vec4 color, vec2 uv)"');
  const list = new SettingList();
  const textures: ShaderTexture[] = [];
  // Not by letters, since some of those are two for the places in a text.
  const body = text.split('');
  for (const match of code.matchAll(UNIFORM)) {
    const [whole, type = '', names = '', end] = match;
    if (end === '{') fail(`has a block "${type}", but settings are uniforms by themselves, such as "uniform float strength;"`, match.index);
    const after = match.index + whole.length;
    const comment = /^[ \t]*\/\/(.*)/.exec(text.slice(after))?.[1] ?? '';
    for (const each of names.split(',')) {
      const name = each.trim();
      const count = TYPES[type];
      if (!/^\w+$/.test(name) || (count === undefined && type !== 'sampler2D')) fail(`has a uniform "${name}" of the type ${type}, but uniforms are a single float, vec2, vec3, vec4 or sampler2D`, match.index);
      if (count !== undefined) list.add(name, count, comment);
      else textures.push({ name, binding: textures.length * 2 + 1, sampler: textures.length * 2 + 2 });
    }
    body.splice(match.index, whole.length, ...blank(whole));
  }
  // The version comes first in the whole program.
  return { settings: list.settings, size: list.size, textures, body: body.join('').replace(/^[ \t]*#[ \t]*version\b.*$/m, blank) };
}

/** All settings in one block, whose names are used as they are. It is empty without settings. */
export const blockOf = (settings: readonly ShaderSetting[]): string =>
  settings.length === 0 ? '' : `uniform TriangleSettings { ${settings.map(({ name, count }) => `${count === 1 ? 'float' : `vec${count}`} ${name};`).join(' ')} };\n`;

/** The program that is given to WebGL2. */
function programOf({ settings, textures, body }: GlslParts): string {
  const block = blockOf(settings);
  return `#version 300 es
precision highp float;
precision highp int;
layout(std140) ${GLSL_PASS}
uniform highp sampler2D triangle_texture;
${block === '' ? '' : `layout(std140) ${block}`}${textures.map(({ name }) => `uniform highp sampler2D ${name};\n`).join('')}in vec2 _vs2fs_location0;
#define triangle_corner _vs2fs_location0
out vec4 triangle_color;
${GLSL_HELP}${body}
${GLSL_MAIN}`;
}

/** How many lines are before the first one of the author in a program. */
export const linesBefore = (program: string): number => program.slice(0, program.indexOf(GLSL_HELP) + GLSL_HELP.length).split('\n').length - 1;

/**
 * Reads a shader that someone wrote in GLSL. `wgsl` is the module that was made from it for WebGPU,
 * where that is needed.
 */
export function readGlsl(path: string, text: string, wgsl: string | null): ShaderSource {
  const parts = takeApart(path, text);
  const { settings, size, textures } = parts;
  return {
    ...{ name: path, wgsl, glsl: programOf(parts), settings, size, textures },
    glNames: {
      0: { 0: 'TrianglePass', 1: 'triangle_texture' },
      1: Object.fromEntries([...(settings.length > 0 ? [[0, 'TriangleSettings']] : []), ...textures.map(({ name, binding }) => [binding, name])]),
    },
  };
}
