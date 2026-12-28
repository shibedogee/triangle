import type { Renderer, Texture, TextureFilter, TextureSource } from '../render/types.ts';
import { parseJson } from './files/check.ts';
import type { NodeDef } from './files/scene-file.ts';
import { Node2D } from './node.ts';

/** The class that a script file exports. */
export type ScriptClass = new () => Node2D;

export type LoadScript = (path: string) => Promise<unknown>;

export interface AssetSources {
  readonly fetch: (url: string) => Promise<Response>;
  readonly decodeImage: (blob: Blob) => Promise<TextureSource>;
  readonly loadScript: LoadScript;
}

/** The files that some nodes need, each with the places that name it. */
interface NeededFiles {
  readonly textures: Map<string, string[]>;
  readonly scripts: Map<string, string[]>;
}

function addPlace(files: Map<string, string[]>, path: string, place: string): void {
  const places = files.get(path);
  if (places === undefined) files.set(path, [place]);
  else places.push(place);
}

function collectFiles(nodes: readonly NodeDef[], path: string, files: NeededFiles): NeededFiles {
  nodes.forEach((node, index) => {
    const at = `${path}[${index}]`;
    if (node.sprite) addPlace(files.textures, node.sprite.texture, `${at}.sprite.texture`);
    if (node.script) addPlace(files.scripts, node.script.file, `${at}.script.file`);
    collectFiles(node.children ?? [], `${at}.children`, files);
  });
  return files;
}

function isNodeClass(value: unknown): value is ScriptClass {
  return typeof value === 'function' && value.prototype instanceof Node2D;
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

/** Loads the files of a game, each one once, and owns the textures. */
export class Assets {
  readonly #sources: AssetSources;
  readonly #baseUrl: string;
  readonly #renderer: Renderer;
  readonly #filter: TextureFilter;
  /** By path. A file that is still loading has a promise but isn't among the loaded ones. */
  readonly #loadingTextures = new Map<string, Promise<Texture>>();
  readonly #loadingScripts = new Map<string, Promise<ScriptClass>>();
  readonly #textures = new Map<string, Texture>();
  readonly #scripts = new Map<string, ScriptClass>();
  #destroyed = false;

  constructor(sources: AssetSources, baseUrl: string, renderer: Renderer, filter: TextureFilter) {
    this.#sources = sources;
    this.#baseUrl = baseUrl;
    this.#renderer = renderer;
    this.#filter = filter;
  }

  /**
   * Loads all textures and scripts that the nodes and those below them use, side by side.
   * `place` says where the list of nodes is. If files fail, the error names all of them.
   */
  async loadFor(nodes: readonly NodeDef[], place: string): Promise<void> {
    const files = collectFiles(nodes, place, { textures: new Map(), scripts: new Map() });
    const usedIn = async (file: Promise<unknown>, places: readonly string[]): Promise<void> => {
      try {
        await file;
      } catch (error) {
        const more = places.length > 1 ? ` and ${places.length - 1} more` : '';
        throw new Error(`${messageOf(error)}. It is used in ${places[0]}${more}`, { cause: error });
      }
    };
    // Waiting for all of them, also after one failed, means nothing arrives after the cleanup.
    const results = await Promise.allSettled([
      ...[...files.textures].map(([path, places]) => usedIn(this.loadTexture(path), places)),
      ...[...files.scripts].map(([path, places]) => usedIn(this.#loadScript(path), places)),
    ]);
    const errors = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as Error] : [],
    );
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      const list = errors.map((error) => `- ${error.message}`).join('\n');
      throw new AggregateError(errors, `${errors.length} files could not be loaded:\n${list}`);
    }
  }

  loadTexture(path: string): Promise<Texture> {
    return once(this.#loadingTextures, path, async () => {
      const url = urlOf(path, this.#baseUrl);
      const response = await fetchFile(this.#sources.fetch, url, path);
      let image: TextureSource;
      try {
        image = await this.#sources.decodeImage(await response.blob());
      } catch (error) {
        throw new Error(`${path} is not an image that the browser can read`, { cause: error });
      }
      try {
        if (this.#destroyed) throw new Error(`${path} was still loading when the game ended`);
        const texture = this.#renderer.createTexture(image, { filter: this.#filter });
        this.#textures.set(path, texture);
        return texture;
      } finally {
        if ('close' in image) image.close();
      }
    });
  }

  #loadScript(path: string): Promise<ScriptClass> {
    return once(this.#loadingScripts, path, async () => {
      let module: unknown;
      try {
        module = await this.#sources.loadScript(path);
      } catch (error) {
        throw new Error(`${path} could not be loaded: ${messageOf(error)}`, { cause: error });
      }
      const exported = (module as { default?: unknown } | null | undefined)?.default;
      if (!isNodeClass(exported)) {
        throw new Error(
          `${path} must have a class that extends Node2D as its default export, such as ` +
            '"export default class Player extends Node2D { … }"',
        );
      }
      this.#scripts.set(path, exported);
      return exported;
    });
  }

  texture(path: string): Texture {
    return this.#textures.get(path) ?? notLoaded(path);
  }

  script(path: string): ScriptClass {
    return this.#scripts.get(path) ?? notLoaded(path);
  }

  destroy(): void {
    this.#destroyed = true;
    for (const texture of this.#textures.values()) texture.destroy();
    this.#textures.clear();
  }
}

/** Loads a file only the first time. A file that failed is tried again the next time. */
function once<T>(
  loading: Map<string, Promise<T>>,
  path: string,
  load: () => Promise<T>,
): Promise<T> {
  const known = loading.get(path);
  if (known !== undefined) return known;
  const promise = load();
  loading.set(path, promise);
  promise.catch(() => loading.delete(path));
  return promise;
}

function notLoaded(path: string): never {
  throw new Error(
    `${path} isn't loaded, because nothing in the scene used it at the start. ` +
      'Wait for "scene.preload(…)" before spawning nodes that need it',
  );
}

export async function fetchJson(
  fetch: AssetSources['fetch'],
  url: string,
  path: string,
): Promise<unknown> {
  const response = await fetchFile(fetch, url, path);
  return parseJson(await response.text(), path);
}
