/** What kinds of files a project has, how those that are text are read, and which others they use. */
import { NameError } from '../../errors.ts';
import { soundsOf } from '../animator.ts';
import { isLiveTexture } from '../live-texture.ts';
import { filesOf, isOff } from '../parts.ts';
import { parseJson } from './check.ts';
import { readFont } from './font-file.ts';
import { relativePath } from './paths.ts';
import { readPrefab } from './prefab-file.ts';
import { type NodeDef, readScene } from './scene-file.ts';
import { readSheet } from './sheet-file.ts';
import { normalMapOf } from './tile-files.ts';

export type FileKind =
  | 'texture'
  | 'script'
  | 'scene'
  | 'prefab'
  | 'sheet'
  | 'json'
  | 'text'
  | 'font'
  | 'bitmapFont'
  | 'shader'
  | 'sound'
  | 'bytes';

const KINDS: Readonly<Record<string, FileKind>> = {
  png: 'texture', jpg: 'texture', jpeg: 'texture', webp: 'texture', gif: 'texture', avif: 'texture', bmp: 'texture',
  ts: 'script', js: 'script', mjs: 'script', coffee: 'script', dart: 'script',
  scene: 'scene', prefab: 'prefab', sheet: 'sheet',
  json: 'json', tileset: 'json', tilemap: 'json', tmj: 'json', tsj: 'json',
  txt: 'text', csv: 'text', md: 'text', xml: 'text', svg: 'text',
  ttf: 'font', otf: 'font', woff: 'font', woff2: 'font', fnt: 'bitmapFont',
  wgsl: 'shader', glsl: 'shader',
  mp3: 'sound', wav: 'sound', ogg: 'sound', m4a: 'sound', aac: 'sound', flac: 'sound', opus: 'sound', webm: 'sound',
};

export function kindOf(path: string): FileKind {
  // What belongs to a shader is no other one: the GLSL beside its WGSL, by hand or made from it, and the WGSL beside its GLSL.
  if (/\.(wgsl\.glsl|glsl\.wgsl)$/i.test(path)) return 'text';
  const ending = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  return KINDS[ending] ?? 'bytes';
}

/** The names that a project's files can be called by. */
export class FileNames {
  readonly #listed: ReadonlySet<string>;
  /** From a file's name alone to its path, or to null if several files have it. */
  readonly #paths = new Map<string, string | null>();

  /** `listed` are all files of the project, if they are known. */
  constructor(listed: readonly string[]) {
    this.#listed = new Set(listed);
    for (const path of listed) this.remember(path);
  }

  isListed(path: string): boolean {
    return this.#listed.has(path);
  }

  remember(path: string): void {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const known = this.#paths.get(name);
    if (known === undefined) this.#paths.set(name, path);
    else if (known !== path) this.#paths.set(name, null);
  }

  /** The path of a file. `res://` and a file's name alone are allowed. */
  resolve(name: string): string {
    const path = name.startsWith('res://') ? name.slice(6) : name;
    if (path.includes('/') || this.#listed.has(path)) return path;
    const found = this.#paths.get(path);
    if (found === null) {
      const known = [...this.#listed].filter((each) => each.endsWith(`/${path}`));
      throw new NameError(`Several files are called "${path}". Use the whole path of one`, 'file', path, known);
    }
    return found ?? path;
  }
}

/** Files by path, with the places where they are used. */
export type Uses = ReadonlyMap<string, readonly string[]>;

/** What is in a text file, and the files without which it can't be used. */
export interface FileContent {
  readonly value: unknown;
  readonly needs: Uses;
}

/** Reads and checks a file. If something is wrong with it, the error says where. */
export function readFile(
  path: string,
  kind: 'bitmapFont' | 'prefab' | 'scene' | 'sheet' | 'json',
  text: string,
): FileContent {
  if (kind === 'bitmapFont') {
    const font = readFont(text, path);
    return { value: font, needs: new Map([[font.page, [path]]]) };
  }
  const json = parseJson(text, path);
  switch (kind) {
    case 'prefab': {
      const node = readPrefab(json, path);
      return { value: node, needs: usesOf([node], `${path}: node`) };
    }
    case 'scene': {
      const scene = readScene(json, path);
      return { value: scene, needs: usesOf(scene.nodes, `${path}: nodes`) };
    }
    case 'sheet': {
      const sheet = readSheet(json, path);
      const sounds = [...soundsOf(sheet.animations)];
      return { value: sheet, needs: new Map(sounds.map(([sound, name]) => [sound, [`${path}: ${name}`]])) };
    }
    case 'json':
      return { value: json, needs: tileFiles(path, json) };
  }
}

/** The files that nodes and those below them name. */
export function usesOf(nodes: readonly NodeDef[], place: string): Uses {
  const uses = new Map<string, string[]>();
  collectFiles(nodes, place, (path, at) => {
    if (isLiveTexture(path)) return;
    const known = uses.get(path);
    if (known === undefined) uses.set(path, [at]);
    else known.push(at);
  });
  return uses;
}

/** The images among them that cast a shadow of their own shape, as far as the nodes themselves say. */
export function outlinedImages(nodes: readonly NodeDef[]): Set<string> {
  const images = new Set<string>();
  const visit = ({ sprite, occluder, children = [] }: NodeDef): void => {
    if (sprite?.texture !== undefined && occluder !== undefined && occluder.points === undefined) images.add(sprite.texture);
    children.forEach(visit);
  };
  nodes.forEach(visit);
  return images;
}

function collectFiles(
  nodes: readonly NodeDef[],
  path: string,
  add: (path: string, place: string) => void,
): void {
  nodes.forEach((node, index) => {
    const at = `${path}[${index}]`;
    if (node.prefab !== undefined) add(node.prefab, `${at}.prefab`);
    filesOf(node, (file, key) => add(file, `${at}.${key}`));
    const script = isOff(node, 'script') ? undefined : node.script;
    if (script?.file) add(script.file, `${at}.script.file`);
    for (const [key, value] of Object.entries(script?.props ?? {})) {
      // A field of a script can hold a file by its path, such as a prefab or an image.
      const kind = typeof value === 'string' && value.includes('.') ? kindOf(value) : 'bytes';
      if (['prefab', 'texture', 'sheet', 'font', 'bitmapFont', 'sound', 'shader', 'json'].includes(kind)) {
        add(value as string, `${at}.script.props.${key}`);
      }
    }
    collectFiles(node.children ?? [], `${at}.children`, add);
  });
}

/** A map names its tilesets, and a tileset its images. Both are relative to the file, as in Tiled. */
function tileFiles(path: string, value: unknown): Uses {
  const uses = new Map<string, string[]>();
  if (typeof value !== 'object' || value === null) return uses;
  const { image, normalMap, tilesets, tileset } = value as Record<string, unknown>;
  if (!/\.(tileset|tilemap|tmj|tsj)$/.test(path) && !('tiledversion' in value)) return uses;
  const add = (name: unknown): void => {
    if (typeof name === 'string') uses.set(relativePath(path, name), [path]);
  };
  add(image);
  add(normalMap ?? normalMapOf(value));
  add(tileset);
  for (const set of Array.isArray(tilesets) ? (tilesets as Record<string, unknown>[]) : []) {
    add(set.source);
    add(set.image);
    add(normalMapOf(set));
  }
  return uses;
}
