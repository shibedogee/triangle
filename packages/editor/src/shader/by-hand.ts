/**
 * Shaders that someone wrote in GLSL: which ones a project has, whether they work with its graphics
 * APIs, and how they are put away and brought back. Whoever calls it has started naga.
 */
import { checkWgsl, glslToWgsl, isGenerated, readGlsl, ShaderError, shaderToGlsl } from '@triangle/shaders';
import { FileError, kindOf, LoadError } from 'triangle/files';
import { API_NAMES, type GraphicsApi } from '../project/graphics.ts';
import { nameOf, type OpenProject } from '../project/project.ts';
import { messageOf } from '../state.ts';
import { checkGlsl } from './gl-check.ts';

const ARCHIVED = /(?:\.(\d+))?\.archived$/;
export const isArchived = (file: string): boolean => ARCHIVED.test(file);

/** The shader that a file belongs to, by the name that scripts use: `a.wgsl` for `a.wgsl.glsl` and for `a.wgsl.glsl.archived`. */
export const shaderOf = (file: string): string => file.replace(ARCHIVED, '').replace(/(\.wgsl)\.glsl$/i, '$1');

/** Where the GLSL of a shader is, if it was written by hand. */
export const glslPathOf = (shader: string): string => (shader.endsWith('.glsl') ? shader : `${shader}.glsl`);

/** The file with what someone wrote in GLSL for a shader, or null if its GLSL is made from the WGSL. */
export function byHandOf(open: OpenProject, shader: string): string | null {
  const path = glslPathOf(shader);
  const text = open.text(path);
  return text === null || (path !== shader && isGenerated(text)) ? null : path;
}

export const allByHand = (open: OpenProject): string[] => open.filesOfKind('shader').flatMap((shader) => byHandOf(open, shader) ?? []);

// Whether it works

export interface Mistake {
  readonly message: string;
  /** From 1, or 0 if nobody knows. */
  readonly line: number;
  readonly column: number;
  /** The one that doesn't take it, if it is only one of them. */
  readonly api: GraphicsApi | null;
}

export function mistakeOf(error: unknown): Mistake {
  const [, message = '', line = 0, column = 0] = /^(?:[^\n:]*\.glsl(?:\.\d+)?(?:\.archived)?: )?([\s\S]*?)(?: \(line (\d+), column (\d+)\))?$/.exec(messageOf(error)) ?? [];
  return { message, line: Number(line), column: Number(column), api: error instanceof ShaderError ? error.api : null };
}

/** What keeps GLSL from working with these graphics APIs. WebGPU takes it as WGSL, if that can be made from it. */
export function mistakeIn(path: string, glsl: string, apis: readonly GraphicsApi[]): Mistake | null {
  try {
    readGlsl(path, glsl, null);
    if (apis.includes('webgl2')) checkGlsl(path, glsl);
    if (apis.includes('webgpu')) glslToWgsl(path, glsl);
    return null;
  } catch (error) {
    return mistakeOf(error);
  }
}

/** The mistake in a shader that an error tells of, or null if it is about something else. */
export function shaderMistake(chain: readonly Error[]): (Mistake & { readonly path: string }) | null {
  const load = chain.findLast((each) => each instanceof LoadError);
  if (load === undefined || !/\.(wgsl|glsl)$/i.test(load.path)) return null;
  const cause = chain.slice(chain.indexOf(load)).find((each) => each instanceof ShaderError || each instanceof FileError);
  if (cause === undefined) return null;
  return { ...mistakeOf(cause), path: load.path };
}

/** What was found out about texts of shaders, since naga takes a few milliseconds for each. */
const runsOnlyOnWebGpu = new Map<string, boolean>();
/** Whether WebGPU takes WGSL that no GLSL can be made from, such as with `textureGather`. */
export function isOnlyForWebGpu(wgsl: string): boolean {
  let is = runsOnlyOnWebGpu.get(wgsl);
  if (is === undefined) {
    const works = (build: () => unknown): boolean => { try { build(); return true; } catch { return false; } };
    is = !works(() => shaderToGlsl(wgsl)) && works(() => checkWgsl(wgsl));
    if (runsOnlyOnWebGpu.size > 200) runsOnlyOnWebGpu.clear();
    runsOnlyOnWebGpu.set(wgsl, is);
  }
  return is;
}

// Putting away and bringing back

/** What was put away of a shader, the newest first. */
export function archivesOf({ paths }: OpenProject, shader: string): string[] {
  const path = glslPathOf(shader);
  const numbered = paths.value.flatMap((each) => {
    const match = each.startsWith(`${path}.`) ? ARCHIVED.exec(each) : null;
    return match?.index === path.length ? [{ each, number: Number(match[1] ?? 1) }] : [];
  });
  return numbered.sort((a, b) => b.number - a.number).map(({ each }) => each);
}

function nextArchive(open: OpenProject, path: string): string {
  const [newest] = archivesOf(open, shaderOf(path));
  return newest === undefined ? `${path}.archived` : `${path}.${Number(ARCHIVED.exec(newest)![1] ?? 1) + 1}.archived`;
}

/** Changes nothing in the picture, but has the same settings, which scripts go on to set. */
function stubFor(path: string, glsl: string, archived: string): string {
  let uniforms = '';
  try {
    const { settings, textures } = readGlsl(path, glsl, null);
    const commentOf = (name: string): string => new RegExp(String.raw`\buniform\b[^;]*\b${name}\b[^;]*;[ \t]*(//.*)`).exec(glsl)?.[1] ?? '';
    uniforms = `${[...settings.map(({ name, count }) => `uniform ${count === 1 ? 'float' : `vec${count}`} ${name}; ${commentOf(name)}`.trimEnd()), ...textures.map(({ name }) => `uniform sampler2D ${name};`), ''].join('\n')}`;
  } catch {
    // Nobody can tell what its settings are.
  }
  return `// What was written here can't run with the graphics API of the project.\n// It is in ${nameOf(archived)} now.\n// This leaves the picture as it is, with the same settings.\n${uniforms}\nvec4 apply(vec4 color, vec2 uv) {\n  return color;\n}\n`;
}

/** Whether a shader only holds the place of one that was put away. */
export function drawsNothing(open: OpenProject, shader: string): boolean {
  const [archived] = archivesOf(open, shader);
  return archived !== undefined && shader.endsWith('.glsl') && open.text(shader) === stubFor(shader, open.text(archived)!, archived);
}

/** Puts what someone wrote aside, unchanged. Its shader goes on with the GLSL that is made from its WGSL, or without any effect. */
export async function archive(open: OpenProject, path: string): Promise<string> {
  const glsl = open.text(path)!;
  const to = nextArchive(open, path);
  if (kindOf(path) === 'shader') await open.writeAll(new Map([[to, glsl], [path, stubFor(path, glsl, to)]]));
  else {
    await open.write(to, glsl);
    await open.remove(path);
  }
  return to;
}

/** Uses what was put away again. What someone wrote in the meantime is put away for it. */
export async function putBack(open: OpenProject, archived: string): Promise<void> {
  const path = archived.replace(ARCHIVED, '');
  const [glsl, now] = [open.text(archived)!, open.text(path)];
  const isOurs = now === null || now === glsl || now === stubFor(path, glsl, archived) || (kindOf(path) !== 'shader' && isGenerated(now));
  await open.writeAll(new Map([...(isOurs ? [] : [[nextArchive(open, path), now] as const]), [path, glsl]]));
  await open.remove(archived);
}

// What games ask for

/**
 * What belongs beside the shaders of a project, and is made when a game asks for it. `text` gives
 * the files of the project. It is null for everything else, and for what isn't there.
 */
export async function shaderFile(path: string, text: (path: string) => string | null, apis: readonly GraphicsApi[]): Promise<Response | null> {
  /** Says which file has the mistake, which isn't always the one that was asked for. */
  const made = (file: string, api: GraphicsApi, make: () => string): Response => {
    try {
      return new Response(make());
    } catch (error) {
      throw new LoadError(file, `${file} can’t run on ${API_NAMES[api]}: ${messageOf(error).replace(`${file}: `, '')}`, { cause: error });
    }
  };
  const before = path.slice(0, -'.wgsl'.length);
  if (/\.glsl\.wgsl$/i.test(path)) {
    const glsl = text(before);
    return glsl === null ? null : made(before, 'webgpu', () => glslToWgsl(before, glsl));
  }
  if (!path.endsWith('.glsl')) return null;
  const glsl = text(path);
  const isBeside = path.endsWith('.wgsl.glsl');
  if (glsl !== null && !(isBeside && isGenerated(glsl))) return made(path, 'webgl2', () => { if (apis.includes('webgl2')) checkGlsl(path, glsl); return glsl; });
  const wgsl = isBeside ? text(before) : null;
  return wgsl === null ? null : made(before, 'webgl2', () => shaderToGlsl(wgsl));
}
