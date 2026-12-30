import { FRAGMENT_ENTRY, VERTEX_ENTRY } from '../render/lighting/module.ts';
import { LIGHTING, NO_MAP, SURFACE, SURFACE_SLOTS } from '../render/lighting/module.ts';
import * as effects from '../render/effects/module.ts';
import { frameUvs } from '../render/frameUvs.ts';
import type {
  DrawnTexture,
  EffectSource,
  FlatDraw,
  PaintDevice,
  PaintProgram,
  PaintScene,
  PassPlace,
  PixelArea,
  PixelSize,
  Rgba,
  SceneKind,
  Surface,
} from '../render/paintDevice.ts';
import { writeField, writeFieldPlace } from '../render/particles/fieldNumbers.ts';
import * as particles from '../render/particles/module.ts';
import { type CameraView, type LightItem, type Mesh, PARTICLE_SIZE, type ParticlesDraw, type Quality, SPRITES_PER_BATCH, type Texture, type TextureFilter, type TextureOptions, type TextureWrap } from '../render/types.ts';
import { slotsWord, stepsOf, turnOf, turnQuads, VERTEX_WORDS, withMore, writeMesh, writeSprite } from '../render/vertices.ts';
import { MATRIX_SIZE, packColor, type Placement, VisibleItems } from '../render/visibleItems.ts';
import { textureFlag } from './calls.ts';
import { blendMode, Frame } from './frame.ts';
import { SPRITES } from './spriteModule.ts';

const MATRIX_ROWS = 4;
/** `GlobalUniforms`: two matrices whose columns take four numbers each, a color, and the size. */
const GLOBAL_SIZE = 32;

const format = { float2: 0, float4: 1, color: 2, ushort2: 3 } as const;
const NO_SAMPLER = 0xffffffff;

interface Layout {
  /** Bytes. */
  readonly cornerSize: number;
  readonly instanceSize?: number;
  readonly attributes: readonly (readonly [format: number, offset: number, perInstance?: number])[];
  readonly uniforms: readonly (readonly [group: number, binding: number, bytes: number])[];
  readonly textures: readonly (readonly [group: number, binding: number, sampler: number])[];
}

function makeProgram(name: string, source: string, { cornerSize, instanceSize = 0, attributes, uniforms, textures }: Layout): number {
  const parts = [...attributes.map(([format, offset, perInstance = 0]) => [format, offset, perInstance]), ...uniforms, ...textures];
  const layout = new Uint32Array([cornerSize, instanceSize, attributes.length, uniforms.length, textures.length, ...parts.flat()]);
  return nativeMakeProgram(name, source, source, VERTEX_ENTRY, FRAGMENT_ENTRY, layout, '');
}

const SPRITE_ATTRIBUTES = [[format.float2, 0], [format.float2, 8], [format.float4, 16], [format.color, 32], [format.ushort2, 36]] as const;
const GLOBALS = [[0, 0, 4 * GLOBAL_SIZE]] as const;
const inSlots = (count: number) => Array.from({ length: count }, (_, slot) => [1, 2 * slot, 2 * slot + 1] as const);

/** What a kind of scene is drawn with. `needs` is what the shader has to know besides: see `PairProgram`. */
const KINDS = {
  picture: { source: SPRITES, slots: SURFACE_SLOTS, textures: inSlots(SURFACE_SLOTS), needs: null },
  surface: { source: LIGHTING.surface, slots: SURFACE_SLOTS, textures: inSlots(SURFACE_SLOTS), needs: 'turn' },
  glow: { source: LIGHTING.glow, slots: 2, textures: [[1, 0, 1], [1, 2, NO_SAMPLER]], needs: 'distance' },
} as const;

/** An image on the graphics card. */
export class NativeTexture implements DrawnTexture {
  destroyed = false;
  readonly id: number;
  readonly width: number;
  readonly height: number;
  readonly filter: TextureFilter;
  readonly wrap: TextureWrap;
  readonly isDrawable: boolean;
  lastUsed = 0;
  readonly #release: ((texture: NativeTexture) => void) | undefined;

  /** `pixels` aren't premultiplied. Without them, the game draws on it, with smooth edges if it `isFine`. */
  constructor(
    { width, height }: PixelSize,
    { filter = 'nearest', wrap = 'clamp' }: TextureOptions,
    pixels: Uint8Array | Uint8ClampedArray | null,
    release?: (texture: NativeTexture) => void,
    isFine = false,
  ) {
    this.width = width;
    this.height = height;
    this.filter = filter;
    this.wrap = wrap;
    this.isDrawable = pixels === null;
    this.#release = release;
    const { smooth, drawable, straight, repeats, fine } = textureFlag;
    const flags = (filter === 'linear' ? smooth : 0) | (wrap === 'repeat' ? repeats : 0) | (pixels === null ? drawable : straight) | (isFine ? fine : 0);
    this.id = pixels === null ? nativeMakeTexture(width, height, flags) : nativeMakeTexture(width, height, flags, pixels);
    if (this.id === 0) throw new Error(`The graphics card has no room for an image of ${width} × ${height} pixels`);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    nativeFreeTexture(this.id);
    this.#release?.(this);
  }
}

const idOf = (texture: Texture): number => (texture as NativeTexture).id;

/** Things that go to the graphics card in one call. */
interface Batch {
  readonly item: ParticlesDraw | null;
  readonly blend: number;
  /** The first item and the one after the last, in drawing order. */
  readonly start: number;
  end: number;
  readonly textures: number[];
}

/** Finds what can be seen, and writes it into a frame when it is drawn. */
class NativeScene implements PaintScene {
  count = 0;
  drawCalls = 0;
  readonly kind: SceneKind;
  readonly #visible: VisibleItems;
  readonly #device: NativeDevice;
  #items: readonly FlatDraw[] = [];

  constructor(kind: SceneKind, device: NativeDevice, textures: ReadonlySet<unknown>) {
    this.kind = kind;
    this.#device = device;
    this.#visible = new VisibleItems(textures, device.white);
  }

  update(items: readonly FlatDraw[], camera: CameraView, canvas: PixelSize, area: PixelArea): void {
    this.#items = items;
    this.count = this.#visible.find(items, camera, canvas, area);
  }

  draw(frame: Frame, area: PixelArea): void {
    const globals = frame.addUniforms(globalUniforms(this.#visible.view, area));
    const batches: Batch[] = [];
    /** Two for each item: its slots as the shaders take them. */
    const ids = new Uint32Array(this.count);
    for (let i = 0; i < this.count; i++) ids[i] = this.#place(this.#itemAt(i), i, batches);
    for (const batch of batches) {
      if (batch.item === null) this.#drawBatch(frame, batch, ids, globals);
      else this.#drawParticles(frame, batch.item, batch.start, batch.blend, area);
    }
    this.drawCalls = batches.length;
    // They may be freed before the next picture.
    this.#items = [];
  }

  #itemAt(index: number): FlatDraw {
    return this.#items[this.#visible.sources[this.#visible.order[index]!]!]!;
  }

  /** Puts an item into the last batch or a new one, and returns the slots of its textures. */
  #place(item: FlatDraw, index: number, batches: Batch[]): number {
    const mode = item.blend ?? 'normal';
    // Nothing with `overlay` gets here.
    const blend = blendMode[mode === 'overlay' ? 'normal' : mode];
    if ('field' in item) {
      batches.push({ item, blend, start: index, end: index + 1, textures: [] });
      return 0;
    }
    const texture = textureOf(item, this.#device.white) as NativeTexture;
    const other = this.kind === 'picture' ? null : (this.#visible.otherOf(item) as NativeTexture | null);
    const { slots } = KINDS[this.kind];
    let batch = batches.at(-1);
    let first = batch?.textures.indexOf(texture.id) ?? -1;
    let second = other === null ? NO_MAP : (batch?.textures.indexOf(other.id) ?? -1);
    const missing = (first < 0 ? 1 : 0) + (second < 0 && other !== texture ? 1 : 0);
    if (batch === undefined || batch.item !== null || batch.blend !== blend || batch.textures.length + missing > slots || batch.end - batch.start >= this.#device.spritesPerBatch) {
      batch = { item: null, blend, start: index, end: index, textures: [] };
      batches.push(batch);
      first = -1;
      if (other !== null) second = -1;
    }
    batch.end = index + 1;
    if (first < 0) first = batch.textures.push(texture.id) - 1;
    if (second < 0) second = other === texture ? first : batch.textures.push(other!.id) - 1;
    // An image can be its own normal map too, but only the renderer draws on textures.
    if (other === texture && texture.isDrawable) second = SURFACE;
    return slotsWord(first, second);
  }

  #drawBatch(frame: Frame, batch: Batch, ids: Uint32Array, globals: number): void {
    let corners = 0;
    let indexCount = 0;
    for (let i = batch.start; i < batch.end; i++) {
      const item = this.#itemAt(i);
      const mesh = 'mesh' in item ? item.mesh : null;
      corners += mesh === null ? 4 : mesh.vertexCount;
      indexCount += mesh === null ? 6 : countOf(mesh);
    }
    const { data } = frame;
    const cornersAt = data.take(corners * VERTEX_WORDS);
    const indicesAt = data.take(indexCount);
    const { floats, words } = data;
    const { needs, slots } = KINDS[this.kind];
    const place: Placement = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    let corner = 0;
    let index = indicesAt;
    for (let i = batch.start; i < batch.end; i++) {
      const item = this.#itemAt(i) as Exclude<FlatDraw, ParticlesDraw>;
      this.#readPlace(i, place);
      const at = cornersAt + corner * VERTEX_WORDS;
      const color = packColor(item.tint, item.alpha);
      const own = ids[i]!;
      const { a, b, c, d } = place;
      const more = needs === 'turn' ? turnOf(a, b, c, d) : needs === null ? 0 : stepsOf((item as LightItem).distance ?? null);
      const id = withMore(own, more);
      if (!('mesh' in item)) {
        writeSprite(floats, words, at, place, frameUvs(item.texture, item.frame), color, id);
        index = writeQuads(words, index, corner, 1);
        corner += 4;
        continue;
      }
      const { mesh } = item;
      writeMesh(floats, words, at, place, mesh, color, id);
      if (needs === 'turn' && mesh.isQuads && own >> 8 !== NO_MAP) turnQuads(floats, words, at, mesh, own);
      if (mesh.isQuads) index = writeQuads(words, index, corner, mesh.vertexCount / 4);
      else for (let j = 0; j < mesh.indexCount; j++) words[index++] = corner + mesh.indices[j]!;
      corner += mesh.vertexCount;
    }
    const { textures } = batch;
    while (textures.length < slots) textures.push(this.#device.white.id);
    const program = this.#device.programFor(this.kind);
    frame.draw({ program, blend: batch.blend, corners: cornersAt, indices: indicesAt, indexCount, uniforms: [globals], textures });
  }

  #drawParticles(frame: Frame, item: ParticlesDraw, index: number, blend: number, area: PixelArea): void {
    const { field, grid = 0 } = item;
    const place: Placement = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    this.#readPlace(index, place);
    const numbers = new Float32Array(particles.FIELD_SIZE);
    // Light falls on them evenly, so on a surface they only cover what is behind them.
    writeField(numbers, item, this.kind !== 'picture');
    writeFieldPlace(numbers, combine(projectionOf(area), combine(this.#visible.view, place)), grid);
    const uniforms = [frame.addUniforms(numbers)];
    const { corners, indices } = addSquare(frame);
    for (const { data, count } of field.chunks) {
      if (count === 0) continue;
      const instances = frame.data.take(count * PARTICLE_SIZE);
      frame.data.floats.set(data.subarray(0, count * PARTICLE_SIZE), instances);
      const program = this.#device.particleProgram;
      frame.draw({ program, blend, corners, instances, indices, indexCount: 6, instanceCount: count, uniforms, textures: [idOf(field.texture)] });
    }
  }

  #readPlace(index: number, place: Placement): void {
    const { matrices, order } = this.#visible;
    const at = order[index]! * MATRIX_SIZE;
    place.a = matrices[at]!;
    place.b = matrices[at + 1]!;
    place.c = matrices[at + 2]!;
    place.d = matrices[at + 3]!;
    place.tx = matrices[at + 4]!;
    place.ty = matrices[at + 5]!;
  }

  dropBatches(): void {}

  destroy(): void {}
}

const textureOf = (item: Exclude<FlatDraw, ParticlesDraw>, white: Texture): Texture =>
  'mesh' in item ? (item.mesh.texture ?? white) : item.texture;

const countOf = (mesh: Mesh): number => (mesh.isQuads ? (mesh.vertexCount / 4) * 6 : mesh.indexCount);

/** Two triangles for each rectangle, and returns where the next index goes. */
function writeQuads(words: Uint32Array, at: number, corner: number, count: number): number {
  let index = at;
  for (let first = corner; first < corner + 4 * count; first += 4) {
    words[index] = first;
    words[index + 1] = first + 1;
    words[index + 2] = first + 2;
    words[index + 3] = first;
    words[index + 4] = first + 2;
    words[index + 5] = first + 3;
    index += 6;
  }
  return index;
}

/** The square from 0 to 1, which effects fill and each particle is an instance of. */
function addSquare(frame: Frame): { corners: number; indices: number } {
  const corners = frame.data.take(8);
  frame.data.floats.set([0, 0, 1, 0, 1, 1, 0, 1], corners);
  const indices = frame.data.take(6);
  writeQuads(frame.data.words, indices, 0, 1);
  return { corners, indices };
}

/** From pixels of the area to -1 to 1, with y up. */
const projectionOf = ({ width, height }: PixelSize): Placement => ({ a: 2 / width, b: 0, c: 0, d: -2 / height, tx: -1, ty: 1 });

/** First the second one, then the first one. */
const combine = (m: Placement, n: Placement): Placement => ({
  a: m.a * n.a + m.c * n.b,
  b: m.b * n.a + m.d * n.b,
  c: m.a * n.c + m.c * n.d,
  d: m.b * n.c + m.d * n.d,
  tx: m.a * n.tx + m.c * n.ty + m.tx,
  ty: m.b * n.tx + m.d * n.ty + m.ty,
});

const columnsOf = ({ a, b, c, d, tx, ty }: Placement): number[] => [a, b, 0, 0, c, d, 0, 0, tx, ty, 1, 0];

const globalUniforms = (view: Placement, area: PixelArea): Float32Array =>
  new Float32Array([...columnsOf(projectionOf(area)), ...columnsOf(view), 1, 1, 1, 1, area.width, area.height, 0, 0]);

/** An effect. It is made when it is first drawn, because then its textures are known. */
class NativeEffect implements PaintProgram {
  readonly settings: Float32Array;
  readonly #source: EffectSource;
  /** By group and binding. */
  readonly #textures = new Map<string, { readonly place: readonly [number, number, number]; texture: Texture }>();
  #program = 0;

  constructor(source: EffectSource) {
    this.#source = source;
    this.settings = new Float32Array(source.size);
  }

  setTexture(group: number, binding: number, sampler: number, texture: Texture): void {
    const key = `${group}/${binding}`;
    const known = this.#textures.get(key);
    if (known !== undefined) known.texture = texture;
    else this.#textures.set(key, { place: [group, binding, sampler], texture });
  }

  draw(frame: Frame, place: PassPlace, picture: Texture): void {
    const { name, wgsl, hasSettings } = this.#source;
    const pass = new Float32Array(effects.PASS_SIZE);
    pass.set(effects.passNumbers(place, picture));
    const all = [...this.#textures.values()];
    if (this.#program === 0) {
      if (wgsl === null) throw new Error(`${name} has no WGSL, which native games need`);
      this.#program = makeProgram(name, wgsl, {
        cornerSize: 8,
        attributes: [[format.float2, 0]],
        uniforms: [[0, 0, 4 * effects.PASS_SIZE], ...(hasSettings ? [[1, 0, 4 * Math.ceil(this.settings.length / MATRIX_ROWS) * MATRIX_ROWS] as const] : [])],
        textures: all.map(({ place }) => place),
      });
    }
    const uniforms = [frame.addUniforms(pass), ...(hasSettings ? [frame.addUniforms(this.settings)] : [])];
    const textures = all.map(({ texture }) => idOf(texture));
    frame.draw({ program: this.#program, blend: blendMode.normal, ...addSquare(frame), indexCount: 6, uniforms, textures });
  }

  destroy(): void {
    if (this.#program !== 0) nativeFreeProgram(this.#program);
    this.#program = 0;
  }
}

/** Draws with the runtime's graphics what the painter plans. */
export class NativeDevice implements PaintDevice {
  readonly maxTextureSize: number;
  readonly white = new NativeTexture({ width: 1, height: 1 }, { filter: 'linear' }, new Uint8Array([255, 255, 255, 255]));
  readonly libraryGlsl = null;
  /** Where the picture is in the window, which can be larger. The rest of the window is black. */
  window: { readonly width: number; readonly height: number; readonly area: PixelArea };
  /** Called if the graphics card is lost. */
  onLost: (() => void) | null = null;
  readonly #textures: ReadonlySet<unknown>;
  readonly #frame: Frame;
  readonly #programs = new Map<SceneKind | 'particles', number>();
  readonly isFine: boolean;
  readonly spritesPerBatch: number;
  #shows = false;

  constructor(textures: ReadonlySet<unknown>, canvas: PixelSize, { antialias = false, spritesPerBatch = SPRITES_PER_BATCH }: Quality) {
    this.isFine = antialias;
    this.spritesPerBatch = spritesPerBatch;
    const numbers = new Float64Array(3);
    nativeGraphics(numbers);
    this.maxTextureSize = numbers[1]!;
    this.#textures = textures;
    this.#frame = new Frame(numbers[2]!);
    this.window = { ...canvas, area: { x: 0, y: 0, ...canvas } };
  }

  createDrawnTexture(width: number, height: number): NativeTexture {
    return new NativeTexture({ width, height }, { filter: 'linear' }, null, undefined, this.isFine);
  }

  createScene(kind: SceneKind): NativeScene {
    return new NativeScene(kind, this, this.#textures);
  }

  createProgram(source: EffectSource): NativeEffect {
    return new NativeEffect(source);
  }

  programFor(kind: SceneKind): number {
    const { source, textures } = KINDS[kind];
    return this.#program(kind, source, { cornerSize: 4 * VERTEX_WORDS, attributes: SPRITE_ATTRIBUTES, uniforms: GLOBALS, textures });
  }

  get particleProgram(): number {
    return this.#program('particles', particles.PARTICLES, {
      cornerSize: 8,
      instanceSize: 4 * PARTICLE_SIZE,
      attributes: [[format.float2, 0], [format.float4, 0, 1], [format.float4, 16, 1]],
      uniforms: [[0, 0, 4 * particles.FIELD_SIZE]],
      textures: [[0, 1, 2]],
    });
  }

  #program(name: SceneKind | 'particles', source: string, layout: Layout): number {
    let program = this.#programs.get(name);
    if (program === undefined) this.#programs.set(name, (program = makeProgram(`triangle-${name}`, source, layout)));
    return program;
  }

  drawScene(scene: NativeScene, surface: Surface, clear: Rgba | null): void {
    this.#beginPass(surface, clear);
    scene.draw(this.#frame, surface.area);
  }

  drawEffect(program: NativeEffect, picture: Texture, other: Texture | null, place: PassPlace, surface: Surface): void {
    program.setTexture(0, 1, 2, picture);
    if (other !== null) program.setTexture(0, 3, 4, other);
    this.#beginPass(surface, [0, 0, 0, 0]);
    program.draw(this.#frame, place, picture);
  }

  #beginPass({ target, area }: Surface, clear: Rgba | null): void {
    if (target !== null) {
      this.#frame.beginPass(idOf(target), area, clear);
      return;
    }
    const { width, height, area: picture } = this.window;
    const place = { x: picture.x + area.x, y: picture.y + area.y, width: area.width, height: area.height };
    const hasEdges = picture.width < width || picture.height < height;
    const isFirst = !this.#shows;
    this.#shows = true;
    this.#frame.beginPass(0, place, hasEdges && clear !== null ? (isFirst ? [0, 0, 0, 1] : null) : clear);
    // Only all of the window can be cleared, so where there are edges, the picture gets its color this way.
    if (hasEdges && clear !== null) this.#fill(area, clear);
  }

  #fill(area: PixelArea, [red, green, blue, alpha]: Rgba): void {
    const { data } = this.#frame;
    const uniforms = [this.#frame.addUniforms(globalUniforms({ a: area.width, b: 0, c: 0, d: area.height, tx: 0, ty: 0 }, area))];
    const corners = data.take(4 * VERTEX_WORDS);
    const color = [alpha, blue, green, red].reduce((all, channel) => all * 256 + Math.round(channel * 255), 0);
    const unit: Placement = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    writeSprite(data.floats, data.words, corners, unit, frameUvs(this.white, null), color, slotsWord(0));
    const indices = data.take(6);
    writeQuads(data.words, indices, 0, 1);
    const textures = new Array<number>(SURFACE_SLOTS).fill(this.white.id);
    this.#frame.draw({ program: this.programFor('picture'), blend: blendMode.normal, corners, indices, indexCount: 6, uniforms, textures });
  }

  endPicture(): void {
    const works = this.#frame.send(this.#shows, this.isFine ? 4 : 1);
    this.#shows = false;
    if (!works) this.onLost?.();
  }

  destroy(): void {
    for (const program of this.#programs.values()) nativeFreeProgram(program);
    this.#programs.clear();
    this.white.destroy();
  }
}
