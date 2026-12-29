import { readShader } from '../../engine/src/runtime/files/shader-file.ts';
import { ShaderError, shaderToGlsl } from './index.ts';
import { isGlslName } from './words.ts';

/** A setting that is called something else in GLSL, where its name means something. */
export interface Renamed {
  readonly from: string;
  readonly to: string;
}

/** What naga calls the settings of a project's shader, and its textures. */
const BLOCK = '_group_1_binding_0_fs';
const TEXTURE = /\b_group_1_binding_(\d+)_fs\b/g;
/** The parts of a program that the engine puts around a shader. */
const ENGINES = /^(?:struct (?:TrianglePass|TriangleCorner|Settings)\b|layout\(|uniform |smooth in |precision |#version|vec[24] (?:triangle_\w+|picture|pictureSize)\(|void main\()/;
const HELP = ['apply', 'picture', 'pictureSize'];

/** Not the names of fields, and not those between marks. */
const every = (name: string): RegExp => new RegExp(String.raw`(?<![.\0])\b${name}\b`, 'g');

/**
 * Makes the GLSL of a shader into something to go on with by hand: without what is the engine's,
 * and with the names of the author. `path` is for messages.
 */
export function glslFromWgsl(path: string, wgsl: string): { readonly glsl: string; readonly renamed: readonly Renamed[] } {
  const program = shaderToGlsl(wgsl);
  const { settings, textures } = readShader(path, wgsl, program);
  // A part is one line, or goes on to the first brace that is as far to the left as its start.
  const parts = program.match(/^\S.*\{\n(?:[ \t].*\n)*\}.*$|^\S.*$/gm)!.filter((part) => !ENGINES.test(part));
  const taken = new Set([...HELP, ...parts.map((part) => /(\w+)\s*(?:\(|=|;|\{|\[)/.exec(part)?.[1] ?? '')]);

  const renamed: Renamed[] = [];
  const names = new Map<string, string>();
  for (const { name } of [...settings, ...textures]) {
    let to = name;
    while (!isGlslName(to) || taken.has(to)) to += '_';
    if (to !== name) renamed.push({ from: name, to });
    names.set(name, to);
    taken.add(to);
  }
  // naga can have changed the names of the fields, but not their order.
  const fields = [...(/^struct Settings \{\n([^}]*)\}/m.exec(program)?.[1] ?? '').matchAll(/(\w+);/g)].map(([, field]) => field!);
  const settingOf = (field: string): string => names.get(settings[fields.indexOf(field)]!.name)!;

  const body = parts.map((part) => {
    if (!part.includes('\n') || part.startsWith('struct ')) return part;
    // What is read from the settings can't change, so it needs no variable of its own. The marks keep it apart from the names here.
    const read = new Map<string, string>();
    let text = part.replace(new RegExp(String.raw`^[ \t]+\w+ (_e\d+) = ${BLOCK}\.(\w+);\n`, 'gm'), (_, variable: string, field: string) => {
      read.set(variable, `\0${settingOf(field)}\0`);
      return '';
    });
    text = text.replace(/\b_e\d+\b/g, (variable) => read.get(variable) ?? variable)
      .replace(new RegExp(String.raw`\b${BLOCK}\.(\w+)`, 'g'), (_, field: string) => `\0${settingOf(field)}\0`)
      .replace(TEXTURE, (whole, binding: string) => { const texture = textures.find((each) => each.binding === Number(binding)); return texture === undefined ? whole : `\0${names.get(texture.name)}\0`; });
    // naga gives each name only once in a program, and adds something to those that end in a digit.
    const used = new Set(text.replace(/\0\w+\0/g, '').match(/\b[A-Za-z]\w*\b/g));
    for (const name of [...used]) {
      const short = /^([A-Za-z]\w*?)_\d*$/.exec(name)?.[1];
      const next = short !== undefined && isGlslName(short) && !used.has(short) && !taken.has(short) ? short : taken.has(name) && !HELP.includes(name) && [...names.values()].includes(name) ? `${name}_here` : null;
      if (next === null || text.includes(`${name}(`)) continue;
      used.add(next);
      text = text.replace(every(name), next);
    }
    return text.replaceAll('\0', '');
  }).join('\n\n');
  if (body.includes(BLOCK)) throw new ShaderError('It takes all settings at once, which can’t be written in GLSL. Read them one by one, such as "settings.strength"');

  const comments = new Map(settings.map(({ name }) => [name, new RegExp(String.raw`\b${name}\s*:[^\n/]*(//.*)`).exec(wgsl)?.[1]]));
  const uniforms = [
    ...settings.map(({ name, count }) => `uniform ${count === 1 ? 'float' : `vec${count}`} ${names.get(name)};${comments.get(name) === undefined ? '' : ` ${comments.get(name)}`}\n`),
    ...textures.map(({ name }) => `uniform sampler2D ${names.get(name)};\n`),
  ].join('');
  return { glsl: `${uniforms}${uniforms === '' ? '' : '\n'}${body}\n`, renamed };
}
