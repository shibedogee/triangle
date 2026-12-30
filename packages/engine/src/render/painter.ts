import { areaFor, BLOOM_REACH, boxAround, Lens, reachOf } from './areas.ts';
import { LIBRARY, type LibraryName } from './effects/library.ts';
import { effectModule } from './effects/module.ts';
import type {
  DrawnTexture,
  FlatDraw,
  OwnTexture,
  PaintDevice,
  PaintProgram,
  PaintScene,
  PassPlace,
  PixelArea,
  PixelSize,
  Rgba,
  SceneKind,
  Surface,
} from './paintDevice.ts';
import { TexturePool } from './texturePool.ts';
import type {
  DrawItem,
  EffectDraw,
  GroupDraw,
  LightDraw,
  Picture,
  RenderStats,
  ShaderSource,
  Texture,
  TextureView,
  View,
} from './types.ts';

const NOTHING: Rgba = [0, 0, 0, 0];
const BLACK: Rgba = [0, 0, 0, 1];

const channels = (color: number): [number, number, number] => [
  ((color >> 16) & 0xff) / 255,
  ((color >> 8) & 0xff) / 255,
  (color & 0xff) / 255,
];

const whole = ({ width, height }: PixelSize): PixelArea => ({ x: 0, y: 0, width, height });

const isOverlay = (item: DrawItem): boolean => 'blend' in item && item.blend === 'overlay';

const SCENE_KINDS: readonly SceneKind[] = ['picture', 'surface', 'glow'];

/**
 * The scenes for the canvas, or for one texture that cameras draw on. The same scene has the same part in
 * each frame, so that most of it can stay as it is.
 */
class SceneSet {
  readonly #scenes: Readonly<Record<SceneKind, PaintScene[]>> = { picture: [], surface: [], glow: [] };
  readonly #inUse: Record<SceneKind, number> = { picture: 0, surface: 0, glow: 0 };

  begin(): void {
    for (const kind of SCENE_KINDS) this.#inUse[kind] = 0;
  }

  next(kind: SceneKind, make: () => PaintScene): PaintScene {
    return (this.#scenes[kind][this.#inUse[kind]++] ??= make());
  }

  /** Drops what an earlier frame needed and this one doesn't. */
  end(): void {
    for (const kind of SCENE_KINDS) {
      const scenes = this.#scenes[kind];
      while (scenes.length > this.#inUse[kind] + 2) scenes.pop()!.destroy();
    }
  }

  dropBatches(): void {
    for (const kind of SCENE_KINDS) for (const scene of this.#scenes[kind]) scene.dropBatches();
  }

  destroy(): void {
    for (const kind of SCENE_KINDS) for (const scene of this.#scenes[kind].splice(0)) scene.destroy();
  }
}

/** Which textures an effect of the library needs, besides the picture. */
const SECOND: ReadonlySet<LibraryName> = new Set(['glow', 'add', 'mask', 'light', 'overlay']);

/**
 * Draws pictures: the views, and in them the groups, effects and lights, each of which is first
 * drawn on a texture of its own. A view without any of these goes straight to the canvas.
 */
export class Painter {
  readonly stats: RenderStats = { drawCalls: 0, sprites: 0 };
  readonly #device: PaintDevice;
  readonly #textures: Set<unknown>;
  readonly #pool: TexturePool;
  readonly #canvasScenes = new SceneSet();
  readonly #targetScenes = new Map<Texture, SceneSet>();
  /** Those of what is being drawn now. */
  #scenes = this.#canvasScenes;
  readonly #library = new Map<LibraryName, PaintProgram>();
  readonly #shaders = new Map<ShaderSource, PaintProgram>();
  #time = 0;

  /** `textures` are the ones that sprites and meshes may use. */
  constructor(device: PaintDevice, textures: Set<unknown>) {
    this.#device = device;
    this.#textures = textures;
    textures.add(device.white);
    this.#pool = new TexturePool(textures, device);
  }

  /** `target` has the size of `canvas`, and null is the canvas itself. */
  paint(picture: Picture, canvas: PixelSize, target: Texture | null, transparent: boolean): void {
    this.stats.drawCalls = 0;
    this.stats.sprites = 0;
    this.#time = picture.time ?? 0;
    const background: Rgba = transparent ? NOTHING : [...channels(picture.background), 1];
    for (const each of picture.textures ?? []) this.#paintTexture(each);
    this.#useScenes(this.#canvasScenes, () => this.#paintCanvas(picture, canvas, target, background, transparent));
    this.#pool.endFrame();
    this.#device.endPicture();
  }

  #useScenes(scenes: SceneSet, paint: () => void): void {
    this.#scenes = scenes;
    scenes.begin();
    paint();
    scenes.end();
  }

  #paintCanvas(picture: Picture, canvas: PixelSize, target: Texture | null, background: Rgba, transparent: boolean): void {
    const surface: Surface = { target, area: whole(canvas) };
    const effects = (picture.effects ?? []).filter(({ enabled }) => enabled);
    const place = picture.area ?? surface.area;
    if (effects.length === 0 && picture.area == null && picture.resolution == null) {
      this.#paintViews(picture.views, surface, background, transparent);
      return;
    }
    const { width, height } = picture.resolution ?? place;
    const max = this.#device.maxTextureSize;
    const drawn = whole({ width: Math.min(width, max), height: Math.min(height, max) });
    const first = this.#pool.take(drawn);
    this.#paintViews(picture.views, { target: first, area: drawn }, background, transparent);
    const [main] = picture.views;
    const meter = main === undefined ? 1 : drawn.width / main.camera.width;
    let last = this.#applyAll(effects, first, placeOf(drawn, drawn, meter));
    if (picture.resolution != null) {
      last = this.#run('shrink', [drawn.width, drawn.height], last, placeOf(whole(place), whole(place), meter));
    }
    this.#copy(last, place, surface, picture.area == null ? NOTHING : BLACK);
    this.#pool.give(last);
  }

  #paintTexture({ target, view, seesItself, background: color }: TextureView): void {
    const texture = target as OwnTexture;
    if (texture.destroyed) return;
    const transparent = color === null;
    const background: Rgba = transparent ? NOTHING : [...channels(color), 1];
    if (!this.#textures.has(texture)) throw new Error('A camera draws on a texture that was made by another renderer.');
    let scenes = this.#targetScenes.get(texture);
    if (scenes === undefined) this.#targetScenes.set(texture, (scenes = new SceneSet()));
    this.#useScenes(scenes, () => {
      const surface: Surface = { target: texture, area: whole(texture) };
      if (!seesItself) return this.#paintViews([view], surface, background, transparent);
      // A graphics card can't read a texture while it draws on it.
      const next = this.#pool.take(texture);
      this.#paintViews([view], { target: next, area: surface.area }, background, transparent);
      this.#copy(next, surface.area, surface, NOTHING);
      this.#pool.give(next);
    });
  }

  /** Puts what is on a texture at a place of the surface, and fills the rest with a color. */
  #copy(texture: DrawnTexture, place: PixelArea, surface: Surface, clear: Rgba): void {
    const { area } = surface;
    const lens = new Lens({ x: 0, y: 0, width: area.width, height: area.height, rotation: 0 }, area);
    const sprite = { ...lens.sprite(texture, place), frame: whole(place) };
    this.#drawFlat([sprite], lens, area, surface, clear);
  }

  /** Makes PixiJS forget the textures that it drew last. Needed when one of them is destroyed. */
  dropBatches(): void {
    for (const scenes of [this.#canvasScenes, ...this.#targetScenes.values()]) scenes.dropBatches();
  }

  /** Call when a texture that cameras draw on is destroyed. */
  forgetTarget(texture: Texture): void {
    this.#targetScenes.get(texture)?.destroy();
    this.#targetScenes.delete(texture);
  }

  destroy(): void {
    for (const scenes of [this.#canvasScenes, ...this.#targetScenes.values()]) scenes.destroy();
    for (const program of [...this.#library.values(), ...this.#shaders.values()]) program.destroy();
    this.#pool.destroy();
    this.#device.destroy();
  }

  #paintViews(views: readonly View[], surface: Surface, background: Rgba, transparent: boolean): void {
    let clear: Rgba | null = background;
    for (const view of views) {
      const area = viewportOf(view, surface.area);
      if (area.width < 1 || area.height < 1) continue;
      this.#paintView(view, { target: surface.target, area }, clear, transparent);
      clear = null;
    }
    if (clear === null) return;
    const lens = new Lens({ x: 0, y: 0, width: 1, height: 1, rotation: 0 }, surface.area);
    this.#drawFlat([], lens, surface.area, surface, clear);
  }

  #paintView(view: View, surface: Surface, clear: Rgba | null, transparent: boolean): void {
    const area = whole(surface.area);
    const lens = new Lens(view.camera, area);
    const { light, cover } = view;
    const effects = (view.effects ?? []).filter(({ enabled }) => enabled);
    const used: DrawnTexture[] = [];
    /** What comes after everything in the view. */
    const last: FlatDraw[] = [];
    let items = view.items;

    const needsTexture = effects.length > 0 || items.some(isOverlay) || (transparent && light != null);
    if (needsTexture) {
      let texture = this.#drawOn(this.#pool.take(area), items, lens, area, clear ?? NOTHING);
      const place = placeOf(area, area, lens.meter);
      if (light != null) {
        const map = this.#paintLight(light, items, lens, area);
        texture = this.#run('light', [], texture, place, map);
        this.#pool.give(map);
      }
      texture = this.#applyAll(effects, texture, place);
      used.push(texture);
      items = [lens.sprite(texture, area)];
    } else if (light != null) {
      const map = this.#paintLight(light, items, lens, area);
      used.push(map);
      last.push(lens.sprite(map, area, { blend: 'multiply', z: Infinity }));
    }
    if (cover != null && cover.alpha > 0) {
      const { color: tint, alpha } = cover;
      last.push({ ...lens.sprite(this.#device.white, area, { tint, alpha, z: Infinity }), frame: null });
    }
    const flat = this.#flatten(items, lens, area, used);
    this.#drawFlat(last.length === 0 ? flat : [...flat, ...last], lens, area, surface, clear);
    for (const texture of used) this.#pool.give(texture);
  }

  /** The light that falls on these items. */
  #paintLight({ ambient, lights }: LightDraw, items: readonly DrawItem[], lens: Lens, area: PixelArea): DrawnTexture {
    const map = this.#pool.take(area);
    const everywhere: Rgba = [...channels(ambient), 1];
    const from = lights.some(({ distance }) => distance !== undefined) ? lowestMap(items) : Infinity;
    if (from === Infinity) return this.#drawOn(map, lights, lens, area, everywhere);
    // What is behind all normal maps changes nothing.
    const front = items.filter(({ z }) => z >= from);
    const surface = this.#drawSurface(this.#pool.take(area), front, lens, area);
    const falling = lights.map((light) => ({ ...light, normalMap: surface }));
    this.#drawFlat(falling, lens, area, { target: map, area: whole(area) }, everywhere, 'glow');
    this.#pool.give(surface);
    return map;
  }

  /** Draws on a texture which way the items face. See `lighting/module.ts`. */
  #drawSurface(texture: DrawnTexture, items: readonly DrawItem[], lens: Lens, area: PixelArea): DrawnTexture {
    const used: DrawnTexture[] = [];
    const flat = items.flatMap((item): FlatDraw[] => {
      if (!('group' in item)) return coversLight(item) ? [item] : [];
      const drawn = item.alpha > 0 ? this.#drawGroup(item, lens, area, true) : null;
      if (drawn === null) return [];
      used.push(drawn.texture);
      // Being its own normal map says that it is a surface already. See `SURFACE`.
      return [lens.sprite(drawn.texture, drawn.area, { alpha: item.alpha, z: item.z, normalMap: drawn.texture })];
    });
    this.#drawFlat(flat, lens, area, { target: texture, area: whole(area) }, NOTHING, 'surface');
    for (const each of used) this.#pool.give(each);
    return texture;
  }

  /**
   * Draws items on a texture. Gives back the texture that has the result, which is another one if
   * some of them read what is behind them.
   */
  #drawOn(texture: DrawnTexture, items: readonly DrawItem[], lens: Lens, area: PixelArea, clear: Rgba): DrawnTexture {
    const draw = (part: readonly DrawItem[], on: DrawnTexture, color: Rgba | null): void => {
      const used: DrawnTexture[] = [];
      const flat = this.#flatten(part, lens, area, used);
      this.#drawFlat(flat, lens, area, { target: on, area: whole(area) }, color);
      for (const each of used) this.#pool.give(each);
    };
    if (!items.some(isOverlay)) {
      draw(items, texture, clear);
      return texture;
    }
    const sorted = [...items].sort((one, other) => one.z - other.z);
    let result = texture;
    let start = 0;
    let color: Rgba | null = clear;
    for (let i = 0; i <= sorted.length; i++) {
      if (i < sorted.length && !isOverlay(sorted[i]!)) continue;
      if (i > start || color !== null) draw(sorted.slice(start, i), result, color);
      color = null;
      start = i + 1;
      if (i === sorted.length) break;
      const top = this.#pool.take(area);
      draw([{ ...(sorted[i] as FlatDraw), blend: 'normal' }], top, NOTHING);
      result = this.#run('overlay', [], result, placeOf(area, area, lens.meter), top);
      this.#pool.give(top);
    }
    return result;
  }

  /** Draws each group on a texture, and puts a sprite with it in its place. */
  #flatten(items: readonly DrawItem[], lens: Lens, area: PixelArea, used: DrawnTexture[]): readonly FlatDraw[] {
    if (!items.some((item) => 'group' in item)) return items as readonly FlatDraw[];
    return items.flatMap((item): FlatDraw[] => {
      if (!('group' in item)) return [item];
      const drawn = item.alpha > 0 ? this.#drawGroup(item, lens, area) : null;
      if (drawn === null) return [];
      used.push(drawn.texture);
      return [lens.sprite(drawn.texture, drawn.area, { alpha: item.alpha, z: item.z })];
    });
  }

  /** With `asSurface`, it draws which way the group faces. */
  #drawGroup(group: GroupDraw, lens: Lens, drawn: PixelArea, asSurface = false): { texture: DrawnTexture; area: PixelArea } | null {
    const effects = group.effects.filter(({ enabled }) => enabled);
    const box = boxAround(group.group, lens);
    if (group.mask !== null) {
      const shown = boxAround(group.mask, lens);
      box.left = Math.max(box.left, shown.left);
      box.top = Math.max(box.top, shown.top);
      box.right = Math.min(box.right, shown.right);
      box.bottom = Math.min(box.bottom, shown.bottom);
    }
    if (!(box.right > box.left && box.bottom > box.top)) return null;
    const reach = effects.reduce((sum, effect) => sum + swayRoom(effect, box.bottom - box.top) + reachOf(effect) * lens.meter, 0);
    const needed = areaFor(box, reach, drawn);
    if (needed === null) return null;
    const max = this.#device.maxTextureSize;
    const area = { ...needed, width: Math.min(needed.width, max), height: Math.min(needed.height, max) };

    const empty = this.#pool.take(area);
    let texture = asSurface
      ? this.#drawSurface(empty, group.group, lens, area)
      : this.#drawOn(empty, group.group, lens, area, NOTHING);
    const place = placeOf(area, { x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top }, lens.meter);
    if (group.mask !== null) {
      const mask = this.#drawOn(this.#pool.take(area), group.mask, lens, area, NOTHING);
      texture = this.#run('mask', [], texture, place, mask);
      this.#pool.give(mask);
    }
    const shown = asSurface ? effects.flatMap(onSurface) : effects;
    return { texture: this.#applyAll(shown, texture, place), area };
  }

  #applyAll(effects: readonly EffectDraw[], texture: DrawnTexture, place: Place): DrawnTexture {
    return effects.reduce((result, effect) => this.#apply(effect, result, place), texture);
  }

  /** Gives `texture` back to the pool, and returns another one with the changed picture. */
  #apply(effect: EffectDraw, texture: DrawnTexture, place: Place): DrawnTexture {
    const { kind } = effect;
    const values = effect as unknown as Readonly<Record<string, number>>;
    const value = (name: string): number => values[name]!;
    const color = (name: string): [number, number, number] => channels(value(name));
    const { meter } = place;
    switch (kind) {
      case 'blur':
        return this.#blur(texture, place, value('radius') * meter);
      case 'glow': {
        const light = this.#blur(texture, place, value('radius') * meter, true);
        const result = this.#run('glow', [...color('color'), value('strength')], texture, place, light);
        this.#pool.give(light);
        return result;
      }
      case 'outline':
        return this.#run(kind, [...color('color'), value('width') * meter], texture, place);
      case 'dropShadow':
        return this.#run(kind, [...color('color'), value('alpha'), value('x') * meter, value('y') * meter], texture, place);
      case 'color':
        return this.#run(kind, [value('brightness'), value('contrast'), value('saturation'), value('hue')], texture, place);
      case 'flash':
        return this.#run(kind, [...color('color'), value('amount')], texture, place);
      case 'dissolve':
        return this.#run(kind, [...color('edgeColor'), value('amount')], texture, place);
      case 'bloom': {
        const bright = this.#run('bright', [value('threshold')], texture, place, null, true);
        const light = this.#blur(bright, place, BLOOM_REACH * meter);
        const result = this.#run('add', [value('strength')], texture, place, light);
        this.#pool.give(light);
        return result;
      }
      case 'pixelate':
        return this.#run(kind, [value('amount') * meter], texture, place);
      case 'wave':
      case 'sway':
      case 'vignette':
      case 'scanlines':
      case 'chromaticAberration':
        return this.#run(kind, [value('amount')], texture, place);
      case 'curtain': {
        const mask = (effect as unknown as { mask: OwnTexture | null }).mask;
        this.#programOf(kind).setTexture(1, 1, 2, mask?.destroyed === false ? mask : this.#device.white);
        return this.#run(kind, [...color('color'), value('amount')], texture, place);
      }
      default:
        return this.#runShader(effect, texture, place);
    }
  }

  #blur(texture: DrawnTexture, place: Place, radius: number, keep = false): DrawnTexture {
    const half = this.#run('blur', [Math.max(radius, 0), 0], texture, place, null, keep);
    return this.#run('blur', [0, Math.max(radius, 0)], half, place);
  }

  #run(
    name: LibraryName,
    settings: readonly number[],
    texture: DrawnTexture,
    place: Place,
    other: DrawnTexture | null = null,
    keep = false,
  ): DrawnTexture {
    const program = this.#programOf(name);
    program.settings.set(settings);
    return this.#draw(program, texture, place, other, keep);
  }

  #runShader({ source, values }: EffectDraw, texture: DrawnTexture, place: Place): DrawnTexture {
    if (source === undefined) return texture;
    let program = this.#shaders.get(source);
    if (program === undefined) {
      program = this.#device.createProgram({ ...source, hasSettings: source.settings.length > 0, hasOther: false });
      this.#shaders.set(source, program);
    }
    program.settings.fill(0);
    for (const { name, offset, count } of source.settings) {
      const value = values?.get(name) ?? (name === 'time' ? this.#time : 0);
      if (typeof value === 'number') program.settings[offset] = value;
      else program.settings.set((value as readonly number[]).slice(0, count), offset);
    }
    for (const { name, binding, sampler } of source.textures) {
      const value = values?.get(name) as OwnTexture | undefined;
      program.setTexture(1, binding, sampler, value?.destroyed === false ? value : this.#device.white);
    }
    return this.#draw(program, texture, place, null, false);
  }

  #draw(
    program: PaintProgram,
    texture: DrawnTexture,
    place: Place,
    other: DrawnTexture | null,
    keep: boolean,
  ): DrawnTexture {
    const result = this.#pool.take(place);
    this.#device.drawEffect(program, texture, other, { ...place, time: this.#time }, { target: result, area: whole(place) });
    this.stats.drawCalls += 1;
    if (!keep) this.#pool.give(texture);
    return result;
  }

  #programOf(name: LibraryName): PaintProgram {
    let program = this.#library.get(name);
    if (program === undefined) {
      program = this.#device.createProgram({
        name,
        wgsl: effectModule(LIBRARY[name], true),
        glsl: this.#device.libraryGlsl?.[name] ?? null,
        size: 8,
        textures: name === 'curtain' ? [{ name: 'mask', binding: 1, sampler: 2 }] : [],
        hasSettings: /\bstruct Settings\b/.test(LIBRARY[name]),
        hasOther: SECOND.has(name),
      });
      this.#library.set(name, program);
    }
    return program;
  }

  /** Draws sprites and meshes. `area` is the part of what the lens sees that fills the surface. */
  #drawFlat(
    items: readonly FlatDraw[],
    lens: Lens,
    area: PixelArea,
    surface: Surface,
    clear: Rgba | null,
    kind: SceneKind = 'picture',
  ): void {
    const scene = this.#scenes.next(kind, () => this.#device.createScene(kind));
    scene.update(items, lens.camera, lens.canvas, area);
    this.#device.drawScene(scene, surface, clear);
    this.stats.drawCalls += scene.drawCalls;
    this.stats.sprites += scene.count;
  }
}

/** The lowest z of what has a normal map, or infinity if nothing does. */
function lowestMap(items: readonly DrawItem[]): number {
  let lowest = Infinity;
  for (const item of items) {
    const hasMap = 'group' in item ? lowestMap(item.group) < Infinity : item.normalMap != null;
    if (hasMap && item.z < lowest) lowest = item.z;
  }
  return lowest;
}

/** Whether light falls on it instead of on what is behind it. What only changes the colors there lets it through. */
const coversLight = ({ blend = 'normal' }: FlatDraw): boolean => blend === 'normal' || blend === 'erase';

/**
 * What an effect does to the way a picture faces. The ones that move or cut it do the same there.
 * What they add around it is flat, which is black on a surface. The others only change colors.
 */
function onSurface(effect: EffectDraw): EffectDraw[] {
  switch (effect.kind) {
    case 'blur':
    case 'pixelate':
    case 'wave':
    case 'sway':
      return [effect];
    case 'glow':
    case 'outline':
    case 'dropShadow':
      return [{ ...effect, color: 0 } as EffectDraw];
    case 'dissolve':
      return [{ ...effect, edgeColor: 0 } as EffectDraw];
    default:
      return [];
  }
}

type Place = Omit<PassPlace, 'time'>;

function placeOf(area: PixelArea, picture: PixelArea, meter: number): Place {
  return {
    x: area.x - picture.x,
    y: area.y - picture.y,
    width: area.width,
    height: area.height,
    wholeWidth: picture.width,
    wholeHeight: picture.height,
    meter,
  };
}

/** The room that `sway` needs depends on the height of the picture. */
function swayRoom({ kind, ...values }: EffectDraw, height: number): number {
  return kind === 'sway' ? Math.abs((values as unknown as { amount: number }).amount) * 0.21 * height : 0;
}

/** In whole pixels, so that views side by side leave no gap. */
function viewportOf({ viewport }: View, { width, height }: PixelArea): PixelArea {
  if (viewport == null) return { x: 0, y: 0, width, height };
  const x = Math.round(viewport.x * width);
  const y = Math.round(viewport.y * height);
  return {
    x,
    y,
    width: Math.round((viewport.x + viewport.width) * width) - x,
    height: Math.round((viewport.y + viewport.height) * height) - y,
  };
}
