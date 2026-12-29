import type { Renderer, ShaderSource, Texture, TextureFilter, TextureSource } from '../render/types.ts';
import { parseJson, type Place } from './files/check.ts';
import { type BitmapFont, readFont } from './files/font-file.ts';
import { relativePath } from './files/paths.ts';
import { readPrefab, resolvePrefab } from './files/prefab-file.ts';
import { type NodeDef, readScene, type SceneFile } from './files/scene-file.ts';
import { readSheet, type SheetFile } from './files/sheet-file.ts';
import { readShader } from './files/shader-file.ts';
import { exposedOptions } from './expose.ts';
import { Node2D } from './node.ts';
import { filesOf } from './parts.ts';

/** The class that a script file exports. */
export type ScriptClass = new () => Node2D;

export type LoadScript = (path: string) => Promise<unknown>;

/** A font that the browser can write with, under the name `family`. */
export interface LoadedFont {
  readonly family: string;
  remove(): void;
}

export interface AssetSources {
  readonly fetch: (url: string) => Promise<Response>;
  readonly decodeImage: (blob: Blob) => Promise<TextureSource>;
  readonly loadScript: LoadScript;
  readonly loadFont: (family: string, bytes: ArrayBuffer) => Promise<LoadedFont>;
  readonly loadSound: (path: string) => Promise<void>;
}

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
  ts: 'script', js: 'script', mjs: 'script', coffee: 'script',
  scene: 'scene', prefab: 'prefab', sheet: 'sheet',
  json: 'json', tileset: 'json', tilemap: 'json', tmj: 'json', tsj: 'json',
  txt: 'text', csv: 'text', md: 'text', xml: 'text', svg: 'text',
  ttf: 'font', otf: 'font', woff: 'font', woff2: 'font', fnt: 'bitmapFont',
  wgsl: 'shader',
  mp3: 'sound', wav: 'sound', ogg: 'sound', m4a: 'sound', aac: 'sound', flac: 'sound', opus: 'sound', webm: 'sound',
};

export function kindOf(path: string): FileKind {
  const ending = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  return KINDS[ending] ?? 'bytes';
}

/** The address of a file, with characters such as `#` and `?` in its name made safe. */
export function urlOf(path: string, baseUrl: string): string {
  return new URL(path.split('/').map(encodeURIComponent).join('/'), baseUrl).href;
}

export async function fetchFile(
  fetch: AssetSources['fetch'],
  url: string,
  path: string,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error) {
    throw new Error(`${path} could not be loaded: ${messageOf(error)}`, { cause: error });
  }
  if (!response.ok) {
    throw new Error(`${path} could not be loaded: the server answered ${response.status}`);
  }
  return response;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isNodeClass(value: unknown): value is ScriptClass {
  return typeof value === 'function' && value.prototype instanceof Node2D;
}

/** What a loaded file turned into. */
interface Loaded {
  readonly value: unknown;
  readonly free?: () => void;
}

export interface AssetOptions {
  readonly baseUrl: string;
  readonly filter: TextureFilter;
  /** All files of the project, if it lists them. Then a file's name alone finds it. */
  readonly files: readonly string[];
}

/** Loads the files of a game, each one once, and owns the textures. */
export class Assets {
  readonly #sources: AssetSources;
  readonly #options: AssetOptions;
  readonly #renderer: Renderer;
  /** By path. A file that is still loading has a promise but isn't among the loaded ones. */
  readonly #loading = new Map<string, Promise<void>>();
  readonly #loaded = new Map<string, Loaded>();
  /** From a file's name alone to its path, or to null if several files have it. */
  readonly #names = new Map<string, string | null>();
  readonly #listed: ReadonlySet<string>;
  /** Textures that scripts made. */
  readonly #made = new Set<Texture>();
  #destroyed = false;

  constructor(sources: AssetSources, renderer: Renderer, options: AssetOptions) {
    this.#sources = sources;
    this.#renderer = renderer;
    this.#options = options;
    this.#listed = new Set(options.files);
    for (const path of options.files) this.#remember(path);
  }

  #remember(path: string): void {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const known = this.#names.get(name);
    if (known === undefined) this.#names.set(name, path);
    else if (known !== path) this.#names.set(name, null);
  }

  /** The path that the game knows a file by. `res://` and a file's name alone are allowed. */
  resolve(name: string): string {
    const path = name.startsWith('res://') ? name.slice(6) : name;
    if (path.includes('/') || this.#listed.has(path)) return path;
    const found = this.#names.get(path);
    if (found === null) throw new Error(`Several files are called "${path}". Use the whole path of one`);
    return found ?? path;
  }

  /**
   * Loads everything that the nodes and those below them use, side by side. `place` says where the
   * list of nodes is. If files fail, the error names all of them.
   */
  async loadFor(
    nodes: readonly NodeDef[],
    place: string,
    onProgress?: (progress: number) => void,
  ): Promise<void> {
    const files = new Map<string, string[]>();
    const add = (path: string, at: string): void => {
      const known = files.get(this.resolve(path));
      if (known === undefined) files.set(this.resolve(path), [at]);
      else known.push(at);
    };
    collectFiles(nodes, place, add);
    const usedIn = async (path: string, places: readonly string[]): Promise<void> => {
      try {
        await this.#need(path);
      } catch (error) {
        const more = places.length > 1 ? ` and ${places.length - 1} more` : '';
        throw new Error(`${messageOf(error)}. It is used in ${places[0]}${more}`, { cause: error });
      }
    };
    await allOf([...files].map(([path, places]) => usedIn(path, places)), onProgress);
  }

  /** Loads files of any kind, with everything that they use. */
  async load(paths: readonly string[], onProgress?: (progress: number) => void): Promise<void> {
    await allOf(paths.map((path) => this.#need(this.resolve(path))), onProgress);
  }

  /** Loads a scene with everything that it uses, whatever its file is called. */
  async loadScene(path: string, onProgress?: (progress: number) => void): Promise<void> {
    await allOf([this.#need(this.resolve(path), 'scene')], onProgress);
  }

  #need(path: string, kind = kindOf(path)): Promise<void> {
    const known = this.#loading.get(path);
    if (known !== undefined) return known;
    const promise = this.#read(path, kind);
    this.#loading.set(path, promise);
    // A file that failed is tried again the next time.
    promise.catch(() => this.#loading.delete(path));
    return promise;
  }

  async #read(path: string, kind: FileKind): Promise<void> {
    const loaded = await this.#convert(path, kind);
    if (this.#destroyed) {
      loaded.free?.();
      throw new Error(`${path} was still loading when the game ended`);
    }
    this.#loaded.set(path, loaded);
    this.#remember(path);
  }

  async #convert(path: string, kind: FileKind): Promise<Loaded> {
    if (kind === 'script') return this.#convertScript(path);
    if (kind === 'sound') {
      await this.#sources.loadSound(path);
      return { value: null };
    }
    const response = await fetchFile(this.#sources.fetch, urlOf(path, this.#options.baseUrl), path);
    switch (kind) {
      case 'texture':
        return this.#convertImage(path, response);
      case 'font': {
        const family = `triangle ${path}`;
        try {
          const font = await this.#sources.loadFont(family, await response.arrayBuffer());
          return { value: font.family, free: () => font.remove() };
        } catch (error) {
          throw new Error(`${path} is not a font that the browser can read`, { cause: error });
        }
      }
      case 'bitmapFont': {
        const font = readFont(await response.text(), path);
        await this.#need(font.page);
        return { value: font };
      }
      case 'shader':
        return { value: await this.#convertShader(path, await response.text()) };
      case 'prefab': {
        const node = readPrefab(parseJson(await response.text(), path), path);
        await this.loadFor([node], `${path}: node`);
        return { value: node };
      }
      case 'scene': {
        const scene = readScene(parseJson(await response.text(), path), path);
        await this.loadFor(scene.nodes, `${path}: nodes`);
        return { value: scene };
      }
      case 'sheet':
        return { value: readSheet(parseJson(await response.text(), path), path) };
      case 'json': {
        const value = parseJson(await response.text(), path);
        await this.#loadTiles(path, value);
        return { value };
      }
      case 'text':
        return { value: await response.text() };
      default:
        return { value: new Uint8Array(await response.arrayBuffer()) };
    }
  }

  async #convertImage(path: string, response: Response): Promise<Loaded> {
    let image: TextureSource;
    try {
      image = await this.#sources.decodeImage(await response.blob());
    } catch (error) {
      throw new Error(`${path} is not an image that the browser can read`, { cause: error });
    }
    try {
      if (this.#destroyed) throw new Error(`${path} was still loading when the game ended`);
      const texture = this.#renderer.createTexture(image, { filter: this.#options.filter });
      // The names of its parts and its animations are in a file beside it.
      const sheet = path.replace(/\.[^.]+$/, '.sheet');
      if (this.#listed.has(sheet)) await this.#need(sheet);
      return { value: texture, free: () => texture.destroy() };
    } finally {
      if ('close' in image) image.close();
    }
  }

  async #convertScript(path: string): Promise<Loaded> {
    let module: unknown;
    try {
      module = await this.#sources.loadScript(path);
    } catch (error) {
      throw new Error(`${path} could not be loaded: ${messageOf(error)}`, { cause: error });
    }
    const script = checkScript(module, path);
    await this.#loadExposed(script);
    return { value: script };
  }

  /** Loads the prefabs, images and so on that fields of a script name as their first value. */
  async #loadExposed(script: ScriptClass): Promise<void> {
    const typed = [...exposedOptions(script)].filter(([, { type }]) =>
      ['prefab', 'texture', 'sound', 'font', 'animation'].includes(type ?? ''),
    );
    if (typed.length === 0) return;
    let fields: Record<string, unknown>;
    try {
      fields = new script() as unknown as Record<string, unknown>;
    } catch {
      // Making the real node will fail too, and say where.
      return;
    }
    const paths = typed.map(([name]) => fields[name]).filter((value) => typeof value === 'string');
    // A prefab can have the script that names it, so this doesn't wait for it.
    for (const path of paths) this.#need(this.resolve(path)).catch(() => {});
  }

  async #convertShader(path: string, wgsl: string): Promise<ShaderSource> {
    if (this.#renderer.backend === 'webgpu') return readShader(path, wgsl, null);
    // The build made this one from the WGSL.
    const url = urlOf(`${path}.glsl`, this.#options.baseUrl);
    const response = await fetchFile(this.#sources.fetch, url, `${path}.glsl`);
    return readShader(path, wgsl, await response.text());
  }

  /** A map names its tilesets, and a tileset its image. Both are relative to the file, as in Tiled. */
  async #loadTiles(path: string, value: unknown): Promise<void> {
    if (typeof value !== 'object' || value === null) return;
    const names: string[] = [];
    const { image, tilesets, tileset } = value as Record<string, unknown>;
    const isTiles = /\.(tileset|tilemap|tmj|tsj)$/.test(path) || 'tiledversion' in value;
    if (!isTiles) return;
    if (typeof image === 'string') names.push(image);
    if (typeof tileset === 'string') names.push(tileset);
    if (Array.isArray(tilesets)) {
      for (const set of tilesets as Record<string, unknown>[]) {
        if (typeof set.source === 'string') names.push(set.source);
        if (typeof set.image === 'string') names.push(set.image);
      }
    }
    await allOf(names.map((name) => this.#need(relativePath(path, name))));
  }

  #get(name: string, ...kinds: readonly FileKind[]): unknown {
    const path = this.resolve(name);
    const loaded = this.#loaded.get(path);
    if (loaded === undefined) {
      throw new Error(
        `${path} isn't loaded, because nothing in the scene used it at the start. ` +
          'Wait for "scene.preload(…)" or "Assets.load(…)" first',
      );
    }
    if (kinds.length > 0 && !kinds.includes(kindOf(path))) {
      throw new Error(`${path} is no ${kinds.join(' or ')}`);
    }
    return loaded.value;
  }

  has(name: string): boolean {
    return this.#loaded.has(this.resolve(name));
  }

  texture(path: string): Texture {
    return this.#get(path, 'texture') as Texture;
  }

  async loadTexture(path: string): Promise<Texture> {
    await this.load([path]);
    return this.texture(path);
  }

  script(path: string): ScriptClass {
    return this.#get(path, 'script') as ScriptClass;
  }

  /** For the editor: the changed module of a script that is loaded. */
  replaceScript(path: string, module: unknown): ScriptClass {
    const script = checkScript(module, path);
    this.#loaded.set(path, { value: script });
    this.#loading.set(path, Promise.resolve());
    return script;
  }

  scene(path: string): SceneFile {
    return this.#get(path) as SceneFile;
  }

  prefab(path: string): NodeDef {
    return this.#get(path, 'prefab') as NodeDef;
  }

  /** Puts the prefabs into a description. */
  expand(def: NodeDef, at: Place): NodeDef {
    return resolvePrefab(def, at, (path) => {
      try {
        return this.prefab(path);
      } catch (error) {
        return at.key('prefab').fail(`can't be used: ${messageOf(error)}`, error);
      }
    });
  }

  shader(path: string): ShaderSource {
    return this.#get(path, 'shader') as ShaderSource;
  }

  /** The names and animations that belong to an image, if there are any. */
  sheetOf(image: string): SheetFile | null {
    const path = this.resolve(image).replace(/\.[^.]+$/, '.sheet');
    return (this.#loaded.get(path)?.value as SheetFile | undefined) ?? null;
  }

  sheet(path: string): SheetFile {
    return this.#get(path, 'sheet') as SheetFile;
  }

  /** The CSS family of a font file, or a bitmap font. */
  font(path: string): string | BitmapFont {
    return this.#get(path, 'font', 'bitmapFont') as string | BitmapFont;
  }

  json(path: string): unknown {
    return this.#get(path, 'json', 'sheet');
  }

  text(path: string): string {
    return this.#get(path, 'text') as string;
  }

  bytes(path: string): Uint8Array {
    return this.#get(path, 'bytes') as Uint8Array;
  }

  createTexture(source: TextureSource): Texture {
    const texture = this.#renderer.createTexture(source, { filter: this.#options.filter });
    this.#made.add(texture);
    return texture;
  }

  /** For textures that change often, such as text. Their maker destroys them. */
  createOwnTexture(source: TextureSource, filter: TextureFilter): Texture {
    return this.#renderer.createTexture(source, { filter });
  }

  release(paths: readonly string[]): void {
    for (const name of paths) {
      const path = this.resolve(name);
      this.#loaded.get(path)?.free?.();
      this.#loaded.delete(path);
      this.#loading.delete(path);
    }
  }

  destroy(): void {
    this.#destroyed = true;
    for (const { free } of this.#loaded.values()) free?.();
    for (const texture of this.#made) texture.destroy();
    this.#loaded.clear();
    this.#made.clear();
  }
}

function checkScript(module: unknown, path: string): ScriptClass {
  const exported = (module as { default?: unknown } | null | undefined)?.default;
  if (isNodeClass(exported)) return exported;
  throw new Error(
    `${path} must have a class that extends Node2D as its default export, such as ` +
      '"export default class Player extends Node2D { … }"',
  );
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
    if (node.script?.file) add(node.script.file, `${at}.script.file`);
    for (const [key, value] of Object.entries(node.script?.props ?? {})) {
      // A field of a script can hold a prefab or an image, by its path.
      const kind = typeof value === 'string' && value.includes('.') ? kindOf(value) : 'bytes';
      if (['prefab', 'texture', 'sheet', 'font', 'sound'].includes(kind)) {
        add(value as string, `${at}.script.props.${key}`);
      }
    }
    collectFiles(node.children ?? [], `${at}.children`, add);
  });
}

/** Waits for all, also after one failed, so that nothing arrives after the cleanup. */
async function allOf(
  files: readonly Promise<void>[],
  onProgress?: (progress: number) => void,
): Promise<void> {
  let done = 0;
  onProgress?.(files.length === 0 ? 1 : 0);
  const results = await Promise.allSettled(
    files.map((file) =>
      file.finally(() => {
        done++;
        onProgress?.(done / files.length);
      }),
    ),
  );
  const errors = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as Error] : [],
  );
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    const list = errors.map((error) => `- ${error.message}`).join('\n');
    throw new AggregateError(errors, `${errors.length} files could not be loaded:\n${list}`);
  }
}

export async function fetchJson(
  fetch: AssetSources['fetch'],
  url: string,
  path: string,
): Promise<unknown> {
  const response = await fetchFile(fetch, url, path);
  return parseJson(await response.text(), path);
}
