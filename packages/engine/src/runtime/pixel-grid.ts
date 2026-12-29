/**
 * Drawing on whole pixels, for pixel art. Nodes, bodies and cameras keep the exact places that they
 * have, and only what is drawn is put on a grid: that of the pixels of the images.
 */
import type { Rect } from '../math.ts';
import { type Affine, createAffine } from './affine.ts';

/** What stands exactly between two lines goes to the same one every time, however it was worked out. */
const NUDGE = 1e-3;

/** The nearest line of a grid whose lines are `grid` apart. */
export const onGrid = (value: number, grid: number): number => Math.floor(value / grid + 0.5 + NUDGE) * grid;

/** Puts where a node is drawn on the grid. 0 leaves it where it is. */
export function snapPlace(at: Affine, grid: number): void {
  if (grid <= 0) return;
  at.tx = onGrid(at.tx, grid);
  at.ty = onGrid(at.ty, grid);
}

const moved = createAffine();

/**
 * Where to draw something so that its corner is on the grid too, which it isn't if it is an odd number of
 * pixels wide and has its middle at the node. `bounds` is around it, seen from the node. What is
 * turned by anything but a quarter has no such corner, and stays. The result is one object that changes.
 */
export function snapCorner(at: Readonly<Affine>, { x, y, width, height }: Rect, grid: number): Readonly<Affine> {
  if (grid <= 0) return at;
  const { a, b, c, d } = at;
  const small = 1e-9 * (Math.abs(a) + Math.abs(b) + Math.abs(c) + Math.abs(d));
  const isUpright = Math.abs(b) <= small && Math.abs(c) <= small;
  if (!isUpright && !(Math.abs(a) <= small && Math.abs(d) <= small)) return at;
  // It is always the same corner of the picture, so a character that turns around doesn't move.
  const left = at.tx + Math.min(a * x, a * (x + width)) + Math.min(c * y, c * (y + height));
  const top = at.ty + Math.min(b * x, b * (x + width)) + Math.min(d * y, d * (y + height));
  moved.a = a;
  moved.b = b;
  moved.c = c;
  moved.d = d;
  moved.tx = at.tx + onGrid(left, grid) - left;
  moved.ty = at.ty + onGrid(top, grid) - top;
  return moved;
}

/** How far a distance can be from the whole pixels that it is drawn with before they change. */
const STICK = 0.6;
/** More pixels than this at once are a jump, after which everything starts afresh. */
const JUMP = 3;

/**
 * One axis of a camera, in pixels of the images. If the camera and whoever it follows were rounded on
 * their own, the one followed would tremble on the screen by a pixel. So what is rounded is how
 * far they are apart, and this changes only where it takes the picture on in the direction in which the
 * camera moves.
 */
export class PixelAxis {
  #exact = Number.NaN;
  #center = Number.NaN;
  #apart = 0;

  /**
   * The whole pixel in the middle of the picture. `exact` is where the camera is, `anchor` where the
   * one is that it goes along with, and `drawn` the whole pixel at which that one is drawn.
   */
  move(exact: number, anchor: number, drawn: number): number {
    const step = exact - this.#exact;
    this.#exact = exact;
    const best = drawn - Math.round(anchor - exact);
    const change = best - this.#center;
    // While it stands still, such as at the end of a level, only the one that it follows moves.
    const isStill = step === 0 && Math.abs(exact - this.#center) <= 1;
    if (!(Math.abs(exact - this.#center) <= JUMP)) this.#center = best;
    else if (!isStill) {
      if (Math.abs(anchor - exact - this.#apart) <= STICK) this.#center = drawn - this.#apart;
      else if (change * step >= 0) this.#center = best;
    }
    this.#apart = drawn - this.#center;
    return this.#center;
  }
}
