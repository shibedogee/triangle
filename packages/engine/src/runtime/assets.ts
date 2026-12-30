import { LoadError, NameError } from '../errors.ts';
import type { Renderer, ShaderSource, Texture, TextureFilter, TextureSource } from '../render/types.ts';
import { parseJson, type Place } from './files/check.ts';
import { type FileKind, FileNames, kindOf, outlinedImages, readFile, type Uses, usesOf } from './files/files.ts';
import type { BitmapFont } from './files/font-file.ts';
import { resolvePrefab } from './files/prefab-file.ts';
import type { NodeDef, SceneFile } from './files/scene-file.ts';
import type { SheetFile } from './files/sheet-file.ts';
import { readGlsl } from './files/glsl-file.ts';
import { readShader } from './files/shader-file.ts';
import type { PackedFile } from './files/project-file.ts';
import { Atlases } from './atlases.ts';
import { exposedOptions } from './expose.ts';
import { allowCameras } from './camera.ts';
import { type CameraTextureDef, isLiveTexture, liveTextureName, liveTexturesIn, MOST_LIVE_PIXELS } from './live-texture.ts';
import { SceneNode } from './node.ts';
import { Silhouettes } from './silhouettes.ts';
import type { TextCanvas } from './text-block.ts';

/** The class that a script file exports. */
export type ScriptClass = new () => SceneNode;

export type LoadScript = (path: string) => Promise<unknown>;

/** A font that the browser can write with, under the name `family`. */
export interface LoadedFont {
  readonly family: string;
  remove(): void;
}

export interface AssetSources {
  readonly fetch: (url: string) => Promise<Response>;
  readonly decodeImage: (blob: Blob) => Promise<TextureSource>;
  /** Copies a part of a picture. Only games that are exported with atlases need it. */
  readonly cutImage?: ((picture: TextureSource, area: NonNullable<PackedFile['area']>) => Promise<TextureSource>) | undefined;
  readonly loadScript: LoadScript;
  readonly loadFont: (family: string, bytes: ArrayBuffer) => Promise<LoadedFont>;
  readonly loadSound: (path: string) => Promise<void>;
  /** Makes a canvas for writing text. */
  readonly createCanvas: () => TextCanvas;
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
    // What fetches it may know better what is wrong, as the editor does for shaders.
    if (error instanceof LoadError) throw error;
    throw new LoadError(path, `${path} could not be loaded: ${messageOf(error)}`, { cause: error });
  }
  if (!response.ok) {
    throw new LoadError(path, `${path} could not be loaded: the server answered ${response.status}`, { isMissing: response.status === 404 });
  }
  return response;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isNodeClass(value: unknown): value is ScriptClass {
  return typeof value === 'function' && value.prototype instanceof SceneNode;
}

/** What a loaded file turned into. */
interface Loaded {
  readonly value: unknown;
  readonly free?: () => void;
  /** The files without which it can't be used. */
  readonly needs?: Uses;
  /** The nodes in it. */
  readonly nodes?: readonly NodeDef[];
  /** For an image, how the file beside it said that it is drawn. */
  readonly look?: string;
}

/** What about a texture can't be changed once it is made. */
const lookOf = ({ filter, wrap }: Partial<SheetFile> = {}): string => `${filter} ${wrap}`;

export interface AssetOptions {
  readonly baseUrl: string;
  readonly filter: TextureFilter;
  /** All files of the project, if it lists them. Then a file's name alone finds it. */
  readonly files: readonly string[];
  /** Files whose content an export has put into others. */
  readonly packed?: ReadonlyMap<string, PackedFile>;
  /** Whether what can be seen of an image matters for all of them. By default only where it casts a shadow. */
  readonly looksAtImages?: boolean;
}

/** Loads the files of a game, each one once, and owns the textures. */
export class Assets {
  readonly #sources: AssetSources;
  #loadScript: LoadScript;
  readonly #options: AssetOptions;
  readonly #renderer: Renderer;
  /** By path. A file that is still loading has a promise but isn't among the loaded ones. */
  readonly #loading = new Map<string, Promise<Loaded>>();
  readonly #loaded = new Map<string, Loaded>();
  readonly #names: FileNames;
  /** The files that textures come from. */
  readonly #paths = new Map<Texture, string>();
  /** Images of which `silhouettes` has to know what can be seen, by their names and paths. */
  readonly #outlined = new Set<string>();
  readonly silhouettes: Silhouettes;
  /** Textures that scripts made. */
  readonly #made = new Set<Texture>();
  /** Textures that cameras of scenes draw on, by their size and name, and which one a name stands for now. */
  readonly #live = new Map<string, Texture>();
  readonly #liveNames = new Map<string, Texture>();
  readonly #atlases: Atlases;
  #canvas: TextCanvas | null = null;
  #softDot: Texture | null = null;
  #destroyed = false;

  constructor(sources: AssetSources, renderer: Renderer, options: AssetOptions) {
    this.#sources = sources;
    this.#loadScript = sources.loadScript;
    this.#renderer = renderer;
    this.#options = options;
    this.#names = new FileNames(options.files);
    this.#atlases = new Atlases((file) => this.#readImage(file), sources.cutImage ?? (async (picture) => picture));
    this.silhouettes = new Silhouettes(
      (texture) => {
        const path = this.#paths.get(texture);
        return path === undefined ? null : this.#fetchImage(path);
      },
      sources.createCanvas,
    );
  }

  /** The path that the game knows a file by. `res://` and a file's name alone are allowed. */
  resolve(name: string): string {
    return this.#names.resolve(name);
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
    await this.#loadAll(usesOf(nodes, place), onProgress, undefined, nodes);
  }

  /** Loads files of any kind, with everything that they use. */
  async load(paths: readonly string[], onProgress?: (progress: number) => void): Promise<void> {
    await this.#loadAll(new Map(paths.map((path) => [path, []])), onProgress);
  }

  /** Loads a scene with everything that it uses, whatever its file is called. */
  async loadScene(path: string, onProgress?: (progress: number) => void): Promise<void> {
    await this.#loadAll(new Map([[path, []]]), onProgress, 'scene');
  }

  /**
   * Loads files and what they use, side by side. A file can use another that uses it in turn, so
   * no file waits for another: this goes on until there is none left that it hasn't seen.
   */
  #loadAll(files: Uses, onProgress?: (progress: number) => void, kind?: FileKind, nodes: readonly NodeDef[] = []): Promise<void> {
    return this.#atlases.during(() => this.#loadEach(files, onProgress, kind, nodes));
  }

  async #loadEach(files: Uses, onProgress?: (progress: number) => void, kind?: FileKind, nodes: readonly NodeDef[] = []): Promise<void> {
    const seen = new Set<string>();
    const errors: LoadError[] = [];
    let done = 0;
    let progress = 0;
    const visitAll = (needs: Uses, within: readonly NodeDef[], as?: FileKind): Promise<void>[] => {
      const outlined = outlinedImages(within);
      return [...needs].filter(([name]) => !isLiveTexture(name)).map(async ([name, places]) => {
        if (outlined.has(name)) this.#outlined.add(name);
        await visit(name, places, as);
        if (outlined.has(name)) await this.#findOutline(name);
      });
    };
    const visit = async (name: string, places: readonly string[], as?: FileKind): Promise<void> => {
      try {
        const path = this.resolve(name);
        if (this.#outlined.has(name)) this.#outlined.add(path);
        if (seen.has(path)) return;
        seen.add(path);
        const { needs = new Map(), nodes = [] } = await this.#need(path, as);
        const waiting = visitAll(needs, nodes);
        done += 1;
        progress = Math.max(progress, done / seen.size);
        onProgress?.(progress);
        await Promise.all(waiting);
      } catch (error) {
        const more = places.length > 1 ? ` and ${places.length - 1} more` : '';
        const used = places.length === 0 ? '' : `. It is used in ${places[0]}${more}`;
        const { path = name, isMissing = false } = error instanceof LoadError ? error : {};
        errors.push(new LoadError(path, messageOf(error) + used, { cause: error, isMissing, usedIn: places }));
      }
    };
    onProgress?.(files.size === 0 ? 1 : 0);
    // All are waited for, also after one failed, so that nothing arrives after the cleanup.
    await Promise.all(visitAll(files, nodes, kind));
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      // They fail in the order in which they arrive, which is another one each time.
      const order = [...seen];
      errors.sort((a, b) => order.indexOf(a.path) - order.indexOf(b.path));
      const list = errors.map((error) => `- ${error.message}`).join('\n');
      throw new AggregateError(errors, `${errors.length} files could not be loaded:\n${list}`);
    }
  }

  /** Other nodes can have loaded the image before, without a need for its outline. */
  async #findOutline(name: string): Promise<void> {
    try {
      const texture = (await this.#loading.get(this.resolve(name)))?.value;
      if (texture !== undefined) await this.silhouettes.find(texture as Texture);
    } catch { /* It couldn't be loaded, which is an error already. */ }
  }

  #need(path: string, kind = kindOf(path)): Promise<Loaded> {
    const known = this.#loading.get(path);
    if (known !== undefined) return known;
    const promise = this.#read(path, kind);
    this.#loading.set(path, promise);
    // A file that failed is tried again the next time.
    promise.catch(() => this.#loading.delete(path));
    return promise;
  }

  async #read(path: string, kind: FileKind): Promise<Loaded> {
    const loaded = await this.#convert(path, kind);
    if (this.#destroyed) {
      loaded.free?.();
      throw new Error(`${path} was still loading when the game ended`);
    }
    this.#loaded.set(path, loaded);
    this.#names.remember(path);
    if (kind === 'sheet') this.#forgetImageOf(path, loaded.value as SheetFile);
    return loaded;
  }

  /** In the editor, a file that was changed comes again while its image stays, which has to be made anew if it is drawn in another way now. */
  #forgetImageOf(path: string, sheet: SheetFile): void {
    this.release([...this.#loaded].filter(([, { look, needs }]) => look !== undefined && needs!.has(path) && look !== lookOf(sheet)).map(([image]) => image));
  }

  async #convert(path: string, kind: FileKind): Promise<Loaded> {
    if (kind === 'script') return this.#convertScript(path);
    if (kind === 'sound') {
      await this.#sources.loadSound(path);
      return { value: null };
    }
    if (kind === 'texture') return this.#convertImage(path);
    const response = await fetchFile(this.#sources.fetch, urlOf(path, this.#options.baseUrl), path);
    switch (kind) {
      case 'font': {
        const family = `triangle ${path}`;
        try {
          const font = await this.#sources.loadFont(family, await response.arrayBuffer());
          return { value: font.family, free: () => font.remove() };
        } catch (error) {
          throw new LoadError(path, `${path} is not a font that the browser can read`, { cause: error });
        }
      }
      case 'shader':
        return { value: await this.#convertShader(path, await response.text()) };
      case 'prefab': {
        const file = readFile(path, kind, await response.text());
        return { ...file, nodes: [file.value as NodeDef] };
      }
      case 'scene': {
        const file = readFile(path, kind, await response.text());
        return { ...file, nodes: (file.value as SceneFile).nodes };
      }
      case 'bitmapFont':
      case 'sheet':
      case 'json':
        return readFile(path, kind, await response.text());
      case 'text':
        return { value: await response.text() };
      default:
        return { value: new Uint8Array(await response.arrayBuffer()) };
    }
  }

  /** Loads an image, wherever it is now. If it was there before, the browser most likely still has the file. */
  #fetchImage(path: string): Promise<TextureSource> {
    const { file = path, area } = this.#options.packed?.get(path) ?? {};
    return area === undefined ? this.#readImage(file, path) : this.#atlases.picture(file, area);
  }

  /** `path` is what the game calls it. */
  async #readImage(file: string, path = file): Promise<TextureSource> {
    const response = await fetchFile(this.#sources.fetch, urlOf(file, this.#options.baseUrl), path);
    try {
      return await this.#sources.decodeImage(await response.blob());
    } catch (error) {
      throw new LoadError(path, `${path} is not an image that the browser can read`, { cause: error });
    }
  }

  async #convertImage(path: string): Promise<Loaded> {
    // How it is drawn, the names of its parts and its animations are in a file beside it.
    const sheet = path.replace(/\.[^.]+$/, '.sheet');
    const hasSheet = this.#names.isListed(sheet);
    // What is wrong with that file is told where it is needed, below.
    const [image, about] = await Promise.all([this.#fetchImage(path), hasSheet ? this.#need(sheet).catch(() => null) : null]);
    try {
      if (this.#destroyed) throw new Error(`${path} was still loading when the game ended`);
      const own = (about?.value ?? {}) as Partial<SheetFile>;
      const { filter = this.#options.filter, wrap } = own;
      const texture = this.#renderer.createTexture(image, { filter, ...(wrap !== undefined && { wrap }) });
      if (this.#options.looksAtImages === true || this.#outlined.has(path)) this.silhouettes.read(texture, image);
      this.#paths.set(texture, path);
      const free = (): void => {
        this.#paths.delete(texture);
        texture.destroy();
      };
      return { value: texture, free, needs: new Map(hasSheet ? [[sheet, [path]]] : []), ...(hasSheet && { look: lookOf(own) }) };
    } finally {
      if ('close' in image) image.close();
    }
  }

  async #convertScript(path: string, load = this.#loadScript): Promise<Loaded> {
    let module: unknown;
    try {
      module = await load(path);
    } catch (error) {
      // CoffeeScript sets the fields of a class body on the class, where what can only be read fails.
      const hint =
        path.endsWith('.coffee') && error instanceof TypeError && /getter|readonly/.test(error.message)
          ? '. What a node only has for reading, such as "sprite" or "scene", can\'t be a field in the class body'
          : '';
      throw new LoadError(path, `${path} could not be loaded: ${messageOf(error)}${hint}`, { cause: error });
    }
    const script = checkScript(module, path);
    return { value: script, needs: exposedFiles(script, path) };
  }

  async #convertShader(path: string, text: string): Promise<ShaderSource> {
    const isWebGpu = this.#renderer.backend === 'webgpu';
    const read = async (each: string): Promise<string> => (await fetchFile(this.#sources.fetch, urlOf(each, this.#options.baseUrl), each)).text();
    // Only one that was written by hand is listed. Its uniforms are the settings then, on WebGPU too.
    const byHand = path.endsWith('.glsl') ? path : `${path}.glsl`;
    if (byHand === path || this.#names.isListed(byHand)) {
      return { ...readGlsl(byHand, byHand === path ? text : await read(byHand), isWebGpu ? await read(`${byHand}.wgsl`) : null), name: path };
    }
    // The build made this one from the WGSL.
    return readShader(path, text, isWebGpu ? null : await read(byHand));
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

  /** Whether a file and everything that it uses are loaded. Something it uses may have been released. */
  hasAll(name: string, seen = new Set<string>()): boolean {
    if (isLiveTexture(name)) return true;
    const path = this.resolve(name);
    if (seen.has(path)) return true;
    seen.add(path);
    const loaded = this.#loaded.get(path);
    return loaded !== undefined && [...(loaded.needs?.keys() ?? [])].every((each) => this.hasAll(each, seen));
  }

  has(name: string): boolean {
    if (isLiveTexture(name)) return this.#liveNames.has(liveTextureName(name));
    return this.#loaded.has(this.resolve(name));
  }

  /** An image that is loaded, or what a camera draws, by `camera:` and the name of its texture. */
  texture(path: string): Texture {
    if (!isLiveTexture(path)) return this.#get(path, 'texture') as Texture;
    const name = liveTextureName(path);
    const texture = this.#liveNames.get(name);
    if (texture !== undefined) return texture;
    const known = [...this.#liveNames.keys()].join(', ') || 'none';
    throw new NameError(`No camera draws a texture called "${name}". Those of the scene's cameras are: ${known}`, 'camera', name, this.#liveNames.keys());
  }

  /** Makes the textures of all cameras in these nodes, so that others can show them. */
  addLiveTextures(nodes: readonly NodeDef[]): void {
    for (const def of liveTexturesIn(nodes)) this.liveTexture(def);
  }

  /** The texture of a camera. Another scene can have one with the same name and another size. */
  liveTexture({ name, width, height }: CameraTextureDef): Texture {
    const key = `${width} x ${height} ${name}`;
    let texture = this.#live.get(key);
    if (texture === undefined) this.#live.set(key, (texture = this.#createTarget(width, height)));
    this.#liveNames.set(name, texture);
    return texture;
  }

  /** Frees the textures of all cameras that came from descriptions. */
  forgetLiveTextures(): void {
    for (const texture of this.#live.values()) texture.destroy();
    this.#live.clear();
    this.#liveNames.clear();
  }

  /** For a camera that a script sets up. */
  createCameraTexture(width: number, height: number): Texture {
    const texture = this.#createTarget(width, height);
    this.#made.add(texture);
    return texture;
  }

  #createTarget(width: number, height: number): Texture {
    if (Math.max(width, height) > MOST_LIVE_PIXELS) {
      throw new RangeError(`A camera can draw on at most ${MOST_LIVE_PIXELS} pixels per side, not on ${width} x ${height}`);
    }
    return allowCameras(this.#renderer.createTarget(width, height, { filter: this.#options.filter }));
  }

  script(path: string): ScriptClass {
    return this.#get(path, 'script') as ScriptClass;
  }

  /** Loads all scripts again, with their new code. If one fails, all stay as they are. */
  async replaceScripts(loadScript: LoadScript): Promise<void> {
    const paths = [...this.#loaded.keys()].filter((path) => kindOf(path) === 'script');
    const scripts = await Promise.all(
      paths.map(async (path) => [path, await this.#convertScript(path, loadScript)] as const),
    );
    await Promise.all(scripts.map(([, { needs = new Map() }]) => this.#loadAll(needs)));
    this.#loadScript = loadScript;
    for (const [path, loaded] of scripts) {
      this.#loaded.set(path, loaded);
      this.#loading.set(path, Promise.resolve(loaded));
    }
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

  /** The same for a texture. One that a script made has none. */
  sheetOfTexture(texture: Texture): SheetFile | null {
    const path = this.#paths.get(texture);
    return path === undefined ? null : this.sheetOf(path);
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

  /** One canvas is enough for all texts, because each is copied into a texture at once. */
  get textCanvas(): TextCanvas {
    return (this.#canvas ??= this.#sources.createCanvas());
  }

  /** A white circle that fades out to its edge, for lights and particles. */
  get softDot(): Texture {
    if (this.#softDot !== null) return this.#softDot;
    const size = 128;
    const data = new Uint8Array(size * size * 4).fill(255);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const far = Math.min(((x + 0.5 - size / 2) ** 2 + (y + 0.5 - size / 2) ** 2) / (size / 2) ** 2, 1);
        data[(y * size + x) * 4 + 3] = Math.round((1 - far) ** 2 * 255);
      }
    }
    this.#softDot = this.#renderer.createTexture({ width: size, height: size, data }, { filter: 'linear' });
    return this.#softDot;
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
    this.forgetLiveTextures();
    for (const texture of this.#made) texture.destroy();
    this.#softDot?.destroy();
    this.#loaded.clear();
    this.#made.clear();
  }
}

function checkScript(module: unknown, path: string): ScriptClass {
  const exported = (module as { default?: unknown } | null | undefined)?.default;
  if (isNodeClass(exported)) return exported;
  if (path.endsWith('.dart')) throw new LoadError(path, `${path} must have a class that extends Node2D, such as "class Player extends Node2D { … }", or one that extends an element such as Button`);
  throw new LoadError(
    path,
    `${path} must have a class that extends Node2D as its default export, such as ` +
      '"export default class Player extends Node2D { … }", or one that extends an element such as Button',
  );
}


/** The prefabs, images and so on that fields of a script name as their first value. */
function exposedFiles(script: ScriptClass, path: string): Uses {
  const typed = [...exposedOptions(script)].filter(([, { type }]) =>
    ['prefab', 'texture', 'sound', 'font', 'animation', 'shader'].includes(type ?? ''),
  );
  const uses = new Map<string, string[]>();
  if (typed.length === 0) return uses;
  let fields: Record<string, unknown>;
  try {
    fields = new script() as unknown as Record<string, unknown>;
  } catch {
    // Making the real node will fail too, and say where.
    return uses;
  }
  for (const [name] of typed) {
    const file = fields[name];
    if (typeof file === 'string' && file !== '') uses.set(file, [`${path}: ${name}`]);
  }
  return uses;
}


export async function fetchJson(
  fetch: AssetSources['fetch'],
  url: string,
  path: string,
): Promise<unknown> {
  const response = await fetchFile(fetch, url, path);
  return parseJson(await response.text(), path);
}
