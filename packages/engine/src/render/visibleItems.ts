import { DepthSorter } from './depthSorter.ts';
import type { FlatDraw, OwnTexture, PixelArea, PixelSize } from './paintDevice.ts';
import type { CameraView, SpriteDraw, Texture } from './types.ts';

/**
 * How far a sprite with the `nearest` filter is moved up and left, in pixels.
 *
 * The edges of such a sprite, and of its texels, often fall exactly on the centers of screen
 * pixels: an image of 33 pixels in the middle of a canvas of 720 does. WebGPU and WebGL2 then
 * choose different rows, and rounding picks the texels, so one column can show twice and another
 * not at all. Moved a bit, both draw every texel once. Every GPU can tell a sixteenth of a pixel
 * apart, and `nearest` hides it. With `linear` it would blur an image drawn 1:1.
 */
const NEAREST_NUDGE = 1 / 16;

/**
 * The GPU works with 32-bit numbers, which are too coarse far away from zero. So the scene is kept
 * around a point near the camera. That point moves in steps of this many meters, because each
 * step moves every sprite.
 */
const ORIGIN_STEP = 1024;

/** Numbers per item in `matrices`. */
export const MATRIX_SIZE = 6;

/** `x' = a * x + c * y + tx` and `y' = b * x + d * y + ty`. */
export interface Placement {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

/** Finds what can be seen of a list of sprites, meshes and fields of particles, and in which order to draw it. */
export class VisibleItems {
  /** World, relative to the origin of the scene, to pixels of the area. */
  readonly view: Placement = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  /** The matrix of each visible item, in the order given: `a`, `b`, `c`, `d`, `tx` and `ty`. */
  matrices = new Float64Array(0);
  /** Its index in the list. */
  sources = new Uint32Array(0);
  /** Where in `matrices` and `sources` the items are, the first one to draw first. */
  order: Uint32Array = new Uint32Array(0);
  readonly #textures: ReadonlySet<unknown>;
  /** What a mesh without a texture gets. */
  readonly #white: OwnTexture;
  readonly #sorter = new DepthSorter();

  /** `textures` are the ones that sprites and meshes may use. */
  constructor(textures: ReadonlySet<unknown>, white: OwnTexture) {
    this.#textures = textures;
    this.#white = white;
  }

  /** Returns how many there are. `canvas` and `area` are those of `PaintScene.update`. */
  find(items: readonly FlatDraw[], camera: CameraView, canvas: PixelSize, area: PixelArea): number {
    this.#reserve(items.length);
    const originX = Math.round(camera.x / ORIGIN_STEP) * ORIGIN_STEP;
    const originY = Math.round(camera.y / ORIGIN_STEP) * ORIGIN_STEP;
    this.#updateView(camera, canvas, area, originX, originY);
    const count = this.#findVisible(items, camera, canvas, area, originX, originY);
    this.order = this.#sorter.sort(count);
    return count;
  }

  /** The normal map of an item, or what a light falls on. */
  otherOf({ normalMap }: FlatDraw): Texture | null {
    const other = (normalMap ?? null) as OwnTexture | null;
    if (other === null || other.destroyed) return null;
    if (!this.#textures.has(other)) throw new Error('A normal map was made by another renderer.');
    return other;
  }

  #updateView(camera: CameraView, canvas: PixelSize, area: PixelArea, originX: number, originY: number): void {
    // The camera turns clockwise, so the world turns the other way.
    const cos = Math.cos(camera.rotation);
    const sin = Math.sin(camera.rotation);
    const scaleX = canvas.width / camera.width;
    const scaleY = canvas.height / camera.height;
    const { view } = this;
    view.a = cos * scaleX;
    view.b = -sin * scaleY;
    view.c = sin * scaleX;
    view.d = cos * scaleY;
    const x = camera.x - originX;
    const y = camera.y - originY;
    view.tx = canvas.width / 2 - (view.a * x + view.c * y) - area.x;
    view.ty = canvas.height / 2 - (view.b * x + view.d * y) - area.y;
  }

  /**
   * Writes matrix, depth and source of every item that can be seen, and returns how many.
   *
   * Compares the box around an item with the box around the area, so with a turned camera some items
   * just outside of it stay in.
   */
  #findVisible(
    items: readonly FlatDraw[],
    camera: CameraView,
    canvas: PixelSize,
    area: PixelArea,
    originX: number,
    originY: number,
  ): number {
    const cos = Math.cos(camera.rotation);
    const sin = Math.sin(camera.rotation);
    const meterX = camera.width / canvas.width;
    const meterY = camera.height / canvas.height;
    const nudgeX = -NEAREST_NUDGE * (cos * meterX - sin * meterY);
    const nudgeY = -NEAREST_NUDGE * (sin * meterX + cos * meterY);
    // The middle of the area as seen from the camera, in meters, and half its size.
    const right = (area.x + area.width / 2 - canvas.width / 2) * meterX;
    const down = (area.y + area.height / 2 - canvas.height / 2) * meterY;
    const across = (area.width * meterX) / 2;
    const along = (area.height * meterY) / 2;
    const middleX = camera.x - originX + cos * right - sin * down;
    const middleY = camera.y - originY + sin * right + cos * down;
    const halfWidth = Math.abs(cos) * across + Math.abs(sin) * along;
    const halfHeight = Math.abs(sin) * across + Math.abs(cos) * along;
    const viewLeft = middleX - halfWidth;
    const viewRight = middleX + halfWidth;
    const viewTop = middleY - halfHeight;
    const viewBottom = middleY + halfHeight;

    const { matrices, sources } = this;
    const depths = this.#sorter.depths;
    let count = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      if (!(item.alpha > 0)) continue;
      const shape = 'mesh' in item ? item.mesh : 'field' in item ? item.field : null;
      const texture = (shape === null ? (item as SpriteDraw).texture : (shape.texture ?? this.#white)) as OwnTexture;
      if (texture.destroyed) continue;
      if (!this.#textures.has(texture)) {
        throw new Error('A sprite uses a texture that was made by another renderer.');
      }

      let { a, b, c, d } = item;
      let tx = item.tx - originX;
      let ty = item.ty - originY;
      // The box around it before the matrix, which for a sprite is the unit square.
      let minX = 0;
      let minY = 0;
      let maxX = 1;
      let maxY = 1;
      if (shape !== null) {
        ({ minX, minY, maxX, maxY } = shape);
      } else {
        // From the unit square to the rectangle of the sprite, and from there to the world.
        const { width, height, anchorX, anchorY, flipX, flipY } = item as SpriteDraw;
        const x = (flipX ? 1 - anchorX : -anchorX) * width;
        const y = (flipY ? 1 - anchorY : -anchorY) * height;
        tx = a * x + c * y + tx;
        ty = b * x + d * y + ty;
        a *= flipX ? -width : width;
        b *= flipX ? -width : width;
        c *= flipY ? -height : height;
        d *= flipY ? -height : height;
      }
      if (texture.filter === 'nearest') {
        tx += nudgeX;
        ty += nudgeY;
      }

      // Written so that an item with NaN in it is dropped.
      const visible =
        tx + Math.max(a * minX, a * maxX) + Math.max(c * minY, c * maxY) > viewLeft &&
        tx + Math.min(a * minX, a * maxX) + Math.min(c * minY, c * maxY) < viewRight &&
        ty + Math.max(b * minX, b * maxX) + Math.max(d * minY, d * maxY) > viewTop &&
        ty + Math.min(b * minX, b * maxX) + Math.min(d * minY, d * maxY) < viewBottom;
      if (!visible) continue;

      const at = count * MATRIX_SIZE;
      matrices[at] = a;
      matrices[at + 1] = b;
      matrices[at + 2] = c;
      matrices[at + 3] = d;
      matrices[at + 4] = tx;
      matrices[at + 5] = ty;
      sources[count] = i;
      depths[count] = item.z;
      count++;
    }
    return count;
  }

  #reserve(count: number): void {
    if (count <= this.sources.length) return;
    const capacity = Math.max(count, this.sources.length * 2);
    this.matrices = new Float64Array(capacity * MATRIX_SIZE);
    this.sources = new Uint32Array(capacity);
    this.#sorter.reserve(capacity);
  }
}

/** 0xRRGGBB and 0 to 1, to the bytes R, G, B, A in memory. */
export function packColor(tint: number, alpha: number): number {
  const red = (tint >> 16) & 0xff;
  const blue = tint & 0xff;
  const opacity = Math.round(Math.min(alpha, 1) * 255);
  return ((opacity << 24) | (blue << 16) | (tint & 0xff00) | red) >>> 0;
}
