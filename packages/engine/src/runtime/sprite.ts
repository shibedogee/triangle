import type { Rect, Vec2 } from '../math.ts';
import type { BlendMode, Frame, Texture } from '../render/types.ts';
import type { Affine } from './affine.ts';
import type { Assets } from './assets.ts';
import type { DrawList } from './draw-list.ts';
import { boolean, color, fraction, notNegative, object, oneOf, optional, pair, parseColor, type Place, positive, text } from './files/check.ts';
import { checkFrame, findPicture, type SheetFile } from './files/sheet-file.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, Visual } from './parts.ts';
import { MeshBuilder } from './quads.ts';

/**
 * How an image fills a size that isn't its own. `nineSlice` keeps the corners and stretches the
 * rest, and `nineTile` repeats it.
 */
export type SpriteFit = 'stretch' | 'tile' | 'nineSlice' | 'nineTile';

/** Pixels at each side of an image. */
export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface SpriteDef {
  /** Path of the image. */
  readonly texture: string;
  /** The part of the image to show: pixels, or the name of a slice. Default all of it. */
  readonly frame?: Frame | string;
  /** Width and height in meters. By default the size in pixels / `pixelsPerMeter`. */
  readonly size?: readonly [width: number, height: number];
  /** The point of the image that sits at the node, 0 to 1. Default [0.5, 0.5]. */
  readonly anchor?: readonly [x: number, y: number];
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  /** `#RRGGBB`. Default white, which leaves the image as it is. */
  readonly tint?: string;
  /** 0 to 1. */
  readonly alpha?: number;
  /** Default `normal`. */
  readonly blend?: BlendMode;
  /** Default `stretch`. */
  readonly fit?: SpriteFit;
  /** The corners for `nineSlice` and `nineTile`. */
  readonly edges?: Edges;
  /** An image whose colors say which way the surface faces, for lights. Green is up. */
  readonly normalMap?: string;
}

export const checkBlend = oneOf('normal', 'add', 'multiply', 'screen', 'overlay', 'erase');

export const checkSprite = object<SpriteDef>({
  texture: text,
  frame: optional((value, at) => {
    if (typeof value === 'string') text(value, at);
    else checkFrame(value, at);
  }),
  size: optional(pair(positive)),
  anchor: optional(pair(fraction)),
  flipX: optional(boolean),
  flipY: optional(boolean),
  tint: optional(color),
  alpha: optional(fraction),
  blend: optional(checkBlend),
  fit: optional(oneOf('stretch', 'tile', 'nineSlice', 'nineTile')),
  edges: optional(object<Edges>({ left: notNegative, top: notNegative, right: notNegative, bottom: notNegative })),
  normalMap: optional(text),
});

/** So many pictures of a repeated image fit on one sprite. */
const MAX_TILES = 10_000;

/** The image that a node shows, at the node's place. */
export class Sprite implements Visual {
  /** The point of the image that sits at the node, 0 to 1. (0.5, 0.5) is the center. */
  readonly anchor: Vec2 = { x: 0.5, y: 0.5 };
  flipX = false;
  flipY = false;
  /** 0xRRGGBB, multiplied with the image. White leaves it as it is. */
  tint = 0xffffff;
  /** 0 is invisible, 1 is solid. It doesn't pass on to the nodes below. */
  alpha = 1;
  blend: BlendMode = 'normal';
  fit: SpriteFit = 'stretch';
  edges: Edges | null = null;
  /** Moves the image inside a sprite with the fit `tile`, in meters. */
  readonly tileOffset: Vec2 = { x: 0, y: 0 };
  /** An image whose colors say which way the surface faces, for lights. It is laid out like the texture. */
  normalMap: Texture | null = null;

  readonly #assets: Assets;
  readonly #pixelsPerMeter: number;
  #texture: Texture;
  #sheet: SheetFile | null = null;
  #frame: Frame | null = null;
  #width: number | null = null;
  #height: number | null = null;
  #mesh: MeshBuilder | null = null;
  /** What the mesh was made for. */
  #meshKey = '';

  constructor(texture: Texture, pixelsPerMeter: number, assets: Assets) {
    this.#texture = texture;
    this.#pixelsPerMeter = pixelsPerMeter;
    this.#assets = assets;
  }

  get texture(): Texture {
    return this.#texture;
  }

  /** The names of slices are those of the new image from then on. */
  set texture(texture: Texture) {
    this.#texture = texture;
    this.#sheet = this.#assets.sheetOfTexture(texture);
  }

  get sheet(): SheetFile | null {
    return this.#sheet;
  }

  set sheet(sheet: SheetFile | null) {
    this.#sheet = sheet;
  }

  /** The part of the texture to show, in pixels, or null for all of it. */
  get frame(): Frame | null {
    return this.#frame;
  }

  /** Also takes the name of a slice. */
  set frame(frame: Frame | string | null) {
    this.#frame = typeof frame === 'string' ? findPicture(frame, this.#sheet, this.#texture.width) : frame;
  }

  /**
   * Meters, before the scale of the node. Until it is set, it comes from the pixels of the frame
   * or texture and the project's `pixelsPerMeter`, and changes along with them.
   */
  get width(): number {
    return this.#width ?? (this.#frame ?? this.#texture).width / this.#pixelsPerMeter;
  }

  set width(width: number) {
    this.#width = width;
  }

  /** Like `width`. */
  get height(): number {
    return this.#height ?? (this.#frame ?? this.#texture).height / this.#pixelsPerMeter;
  }

  set height(height: number) {
    this.#height = height;
  }

  /** Around the image, in meters from the node. */
  get bounds(): Rect {
    const { width, height, anchor } = this;
    return { x: -anchor.x * width, y: -anchor.y * height, width, height };
  }

  draw(list: DrawList, at: Readonly<Affine>, z: number): void {
    if (this.fit === 'stretch') list.sprite(this, at, z);
    else list.mesh(this.#build(), at, z, this.tint, this.alpha, this.blend, this.normalMap);
  }

  #build(): MeshBuilder {
    const { width, height, anchor, fit, edges, flipX, flipY, tileOffset } = this;
    const { x, y, width: w, height: h } = this.#frame ?? { x: 0, y: 0, width: this.#texture.width, height: this.#texture.height };
    const key = [fit, width, height, anchor.x, anchor.y, flipX, flipY, tileOffset.x, tileOffset.y, x, y, w, h, edges?.left, edges?.top, edges?.right, edges?.bottom].join();
    const mesh = (this.#mesh ??= new MeshBuilder(true, false));
    if (key === this.#meshKey && mesh.texture === this.#texture) return mesh;
    this.#meshKey = key;
    mesh.begin(this.#texture);
    const scale = 1 / this.#pixelsPerMeter;
    const isNine = fit !== 'tile';
    const { left = 0, top = 0, right = 0, bottom = 0 } = isNine ? (edges ?? {}) : {};
    const repeat = fit !== 'nineSlice';
    const columns = cut(width, w, left, right, scale, repeat, isNine ? 0 : tileOffset.x);
    const rows = cut(height, h, top, bottom, scale, repeat, isNine ? 0 : tileOffset.y);
    if (columns.length * rows.length > MAX_TILES) {
      throw new Error(`A sprite repeats its image more than ${MAX_TILES} times. Use a larger image or a smaller size`);
    }
    const signX = flipX ? -1 : 1;
    const signY = flipY ? -1 : 1;
    const originX = flipX ? (1 - anchor.x) * width : -anchor.x * width;
    const originY = flipY ? (1 - anchor.y) * height : -anchor.y * height;
    for (const row of rows) {
      for (const column of columns) {
        const part = { x: x + column.from, y: y + row.from, width: column.pixels, height: row.pixels };
        mesh.quad(
          column.length * signX, 0, 0, row.length * signY,
          originX + column.at * signX, originY + row.at * signY,
          part, 0xffffffff, { x, y, width: w, height: h },
        );
      }
    }
    mesh.end();
    return mesh;
  }
}

/** A piece of one side of an image, and where it goes in meters. */
interface Piece {
  readonly at: number;
  readonly length: number;
  readonly from: number;
  readonly pixels: number;
}

/** Cuts one side into its first edge, the middle, which is stretched or repeated, and its last edge. */
function cut(length: number, pixels: number, first: number, last: number, scale: number, repeat: boolean, offset: number): Piece[] {
  // Edges that don't fit are made smaller.
  const shrink = Math.min(1, length / Math.max((first + last) * scale, 1e-9));
  const start = first * scale * shrink;
  const end = last * scale * shrink;
  const middle = Math.max(length - start - end, 0);
  const middlePixels = Math.max(pixels - first - last, 0);
  const pieces: Piece[] = [];
  if (start > 0) pieces.push({ at: 0, length: start, from: 0, pixels: first });
  if (middle > 1e-9 && middlePixels > 0) {
    const size = middlePixels * scale;
    if (repeat && middle / size > MAX_TILES) throw new Error('A sprite repeats its image too many times');
    if (!repeat) pieces.push({ at: start, length: middle, from: first, pixels: middlePixels });
    else {
      const shift = ((offset % size) + size) % size;
      for (let at = shift === 0 ? 0 : shift - size; at < middle - 1e-6; at += size) {
        const from = Math.max(at, 0);
        const to = Math.min(at + size, middle);
        if (to - from <= 1e-9) continue;
        pieces.push({ at: start + from, length: to - from, from: first + (from - at) / scale, pixels: (to - from) / scale });
      }
    }
  }
  if (end > 0) pieces.push({ at: length - end, length: end, from: pixels - last, pixels: last });
  return pieces;
}

export function makeSprite(def: SpriteDef, _owner: NodeState, at: Place, { assets, project }: NodeContext): Sprite {
  const texture = assets.texture(def.texture);
  const { frame } = def;
  if (typeof frame === 'object' && (frame.x + frame.width > texture.width || frame.y + frame.height > texture.height)) {
    at.key('frame').fail(
      `reaches outside ${def.texture}, which is ${texture.width} x ${texture.height} pixels`,
    );
  }
  const sprite = new Sprite(texture, project.world.pixelsPerMeter, assets);
  sprite.sheet = assets.sheetOf(def.texture);
  sprite.frame = frame ?? null;
  if (def.size) [sprite.width, sprite.height] = def.size;
  if (def.anchor) [sprite.anchor.x, sprite.anchor.y] = def.anchor;
  sprite.flipX = def.flipX ?? false;
  sprite.flipY = def.flipY ?? false;
  sprite.tint = parseColor(def.tint ?? '#ffffff');
  sprite.alpha = def.alpha ?? 1;
  sprite.blend = def.blend ?? 'normal';
  sprite.fit = def.fit ?? 'stretch';
  sprite.edges = def.edges ?? null;
  sprite.normalMap = def.normalMap === undefined ? null : assets.texture(def.normalMap);
  return sprite;
}
