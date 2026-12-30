import type { PixelArea, PixelSize } from './paintDevice.ts';
import type { CameraView, DrawItem, EffectDraw, SpriteDraw, Texture } from './types.ts';

/** A rectangle from its left and top edge to its right and bottom one. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Turns meters in the world into pixels of what a camera sees. */
export class Lens {
  readonly camera: CameraView;
  readonly canvas: PixelSize;
  readonly #cos: number;
  readonly #sin: number;

  constructor(camera: CameraView, canvas: PixelSize) {
    this.camera = camera;
    this.canvas = canvas;
    this.#cos = Math.cos(camera.rotation);
    this.#sin = Math.sin(camera.rotation);
  }

  /** Pixels per meter. */
  get meter(): number {
    return this.canvas.width / this.camera.width;
  }

  /** Makes the box larger, so that a corner in the world is inside. */
  add(box: Box, worldX: number, worldY: number): void {
    const { camera, canvas } = this;
    const x = worldX - camera.x;
    const y = worldY - camera.y;
    const right = ((this.#cos * x + this.#sin * y) * canvas.width) / camera.width + canvas.width / 2;
    const down = ((this.#cos * y - this.#sin * x) * canvas.height) / camera.height + canvas.height / 2;
    box.left = Math.min(box.left, right);
    box.right = Math.max(box.right, right);
    box.top = Math.min(box.top, down);
    box.bottom = Math.max(box.bottom, down);
  }

  /** A sprite in the world that covers an area of whole pixels exactly. */
  sprite(texture: Texture, area: PixelArea, changes: Partial<SpriteDraw> = {}): SpriteDraw {
    const { camera, canvas } = this;
    const meterX = camera.width / canvas.width;
    const meterY = camera.height / canvas.height;
    const right = (area.x - canvas.width / 2) * meterX;
    const down = (area.y - canvas.height / 2) * meterY;
    return {
      texture,
      frame: { x: 0, y: 0, width: area.width, height: area.height },
      a: this.#cos,
      b: this.#sin,
      c: -this.#sin,
      d: this.#cos,
      tx: camera.x + this.#cos * right - this.#sin * down,
      ty: camera.y + this.#sin * right + this.#cos * down,
      width: area.width * meterX,
      height: area.height * meterY,
      anchorX: 0,
      anchorY: 0,
      flipX: false,
      flipY: false,
      tint: 0xffffff,
      alpha: 1,
      z: 0,
      ...changes,
    };
  }
}

/** How far each effect draws over the edge of the picture, in meters. */
export function reachOf(effect: EffectDraw): number {
  const values = effect as unknown as Readonly<Record<string, number>>;
  switch (effect.kind) {
    case 'blur':
    case 'glow':
      return Math.max(values['radius']!, 0);
    case 'outline':
      return Math.max(values['width']!, 0);
    case 'dropShadow':
      return Math.max(Math.abs(values['x']!), Math.abs(values['y']!));
    case 'bloom':
      return BLOOM_REACH;
    case 'wave':
      return Math.abs(values['amount']!) * 0.1;
    default:
      return 0;
  }
}

/** Meters. */
export const BLOOM_REACH = 0.4;

const emptyBox = (): Box => ({ left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });

/** The box around all items in pixels. It is empty, with `left > right`, if there is nothing. */
export function boxAround(items: readonly DrawItem[], lens: Lens): Box {
  const box = emptyBox();
  for (const item of items) {
    if (!(item.alpha > 0)) continue;
    if ('group' in item) {
      const inner = boxAround(item.group, lens);
      const reach = item.effects.reduce((sum, effect) => sum + reachOf(effect), 0) * lens.meter;
      box.left = Math.min(box.left, inner.left - reach);
      box.top = Math.min(box.top, inner.top - reach);
      box.right = Math.max(box.right, inner.right + reach);
      box.bottom = Math.max(box.bottom, inner.bottom + reach);
      continue;
    }
    let minX: number;
    let minY: number;
    let maxX: number;
    let maxY: number;
    if ('mesh' in item || 'field' in item) {
      ({ minX, minY, maxX, maxY } = 'mesh' in item ? item.mesh : item.field);
    } else {
      minX = -item.anchorX * item.width;
      minY = -item.anchorY * item.height;
      maxX = minX + item.width;
      maxY = minY + item.height;
    }
    const { a, b, c, d, tx, ty } = item;
    lens.add(box, a * minX + c * minY + tx, b * minX + d * minY + ty);
    lens.add(box, a * maxX + c * minY + tx, b * maxX + d * minY + ty);
    lens.add(box, a * minX + c * maxY + tx, b * minX + d * maxY + ty);
    lens.add(box, a * maxX + c * maxY + tx, b * maxX + d * maxY + ty);
  }
  return box;
}

/**
 * The whole pixels that a group needs: the box with `reach` pixels around it, as far as they matter
 * for the area that is drawn. Null if none do.
 */
export function areaFor(box: Box, reach: number, drawn: PixelArea): PixelArea | null {
  // One pixel more keeps the edge of the texture empty, which is what effects find beyond it.
  const margin = Math.ceil(reach) + 1;
  const left = Math.max(Math.floor(box.left) - margin, drawn.x - margin);
  const top = Math.max(Math.floor(box.top) - margin, drawn.y - margin);
  const right = Math.min(Math.ceil(box.right) + margin, drawn.x + drawn.width + margin);
  const bottom = Math.min(Math.ceil(box.bottom) + margin, drawn.y + drawn.height + margin);
  // Written so that a box with NaN in it gives null.
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}
