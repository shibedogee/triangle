/** Lines through points, straight or curved, measured in meters along the line. */
import type { Vec2 } from './math.ts';

/**
 * A point of a path. `[x, y]` alone is a corner. `in` and `out` are the handles of a curve, as seen
 * from the point: the line comes in from the direction of `in` and leaves towards `out`.
 */
export type PathPoint =
  | readonly [x: number, y: number]
  | {
      readonly at: readonly [x: number, y: number];
      readonly in?: readonly [x: number, y: number];
      readonly out?: readonly [x: number, y: number];
    };

/** The place of a point, and its two handles seen from there. */
export interface Knot {
  readonly at: readonly [x: number, y: number];
  readonly in: readonly [x: number, y: number];
  readonly out: readonly [x: number, y: number];
}

const NONE = [0, 0] as const;

export function knotOf(point: PathPoint): Knot {
  return 'length' in point ? { at: point, in: NONE, out: NONE } : { at: point.at, in: point.in ?? NONE, out: point.out ?? NONE };
}

/** A place on a line, and which way the line goes there, as a direction of length 1. */
export interface CurvePlace {
  x: number;
  y: number;
  dx: number;
  dy: number;
  /** Between which points it is, and how far it is from one to the other for the curve, 0 to 1. */
  piece: number;
  t: number;
}

export const createPlace = (): CurvePlace => ({ x: 0, y: 0, dx: 1, dy: 0, piece: 0, t: 0 });

/** The piece between two points, as the four points of a cubic Bézier curve: x and y in turn. */
type Piece = readonly [number, number, number, number, number, number, number, number];

/** Into how many straight steps a curved piece is cut to measure it. */
const STEPS = 32;

const isStraight = ({ out }: Knot, next: Knot): boolean =>
  out[0] === 0 && out[1] === 0 && next.in[0] === 0 && next.in[1] === 0;

const between = (a: number, b: number, c: number, d: number, t: number): number => {
  const s = 1 - t;
  return s * s * s * a + 3 * s * s * t * b + 3 * s * t * t * c + t * t * t * d;
};
const slope = (a: number, b: number, c: number, d: number, t: number): number => {
  const s = 1 - t;
  return 3 * (s * s * (b - a) + 2 * s * t * (c - b) + t * t * (d - c));
};

/** The measured line through some points. It never changes. */
export class Curve {
  readonly closed: boolean;
  /** Meters from the start to the end, or once around. */
  readonly length: number;
  readonly #pieces: Piece[] = [];
  /** The ends of the steps: x, y, the way up to there, the piece, and how far it is in that, 0 to 1. */
  readonly #steps: { readonly x: number; readonly y: number; readonly way: number; readonly piece: number; readonly t: number }[] = [];

  constructor(points: readonly PathPoint[], closed: boolean) {
    this.closed = closed && points.length > 1;
    const knots = points.map(knotOf);
    const [first] = knots;
    let [x, y] = first?.at ?? NONE;
    let way = 0;
    this.#steps.push({ x, y, way, piece: 0, t: 0 });
    const count = this.closed ? knots.length : knots.length - 1;
    for (let index = 0; index < count; index++) {
      const from = knots[index]!;
      const to = knots[(index + 1) % knots.length]!;
      const piece: Piece = [
        from.at[0], from.at[1], from.at[0] + from.out[0], from.at[1] + from.out[1],
        to.at[0] + to.in[0], to.at[1] + to.in[1], to.at[0], to.at[1],
      ];
      // On a straight piece without handles, t would run faster in the middle.
      const straight = isStraight(from, to);
      this.#pieces.push(straight ? lineOf(piece) : piece);
      const steps = straight ? 1 : STEPS;
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        const nextX = between(piece[0], piece[2], piece[4], piece[6], t);
        const nextY = between(piece[1], piece[3], piece[5], piece[7], t);
        way += Math.hypot(nextX - x, nextY - y);
        [x, y] = [nextX, nextY];
        this.#steps.push({ x, y, way, piece: index, t });
      }
    }
    this.length = way;
  }

  /** Before the start and after the end it stays there, and around a closed line it goes on. */
  inside(distance: number): number {
    const { length } = this;
    if (length === 0) return 0;
    // The end of a closed line stays the end, so that something can arrive there.
    if (this.closed && (distance < 0 || distance > length)) return ((distance % length) + length) % length;
    return Math.min(Math.max(distance, 0), length);
  }

  /** The place at so many meters from the start. */
  placeAt(distance: number, out: CurvePlace = createPlace()): CurvePlace {
    const steps = this.#steps;
    const way = this.inside(distance);
    let low = 1;
    let high = steps.length - 1;
    if (high < 1) return Object.assign(out, { ...createPlace(), x: steps[0]!.x, y: steps[0]!.y });
    while (low < high) {
      const middle = (low + high) >> 1;
      if (steps[middle]!.way < way) low = middle + 1;
      else high = middle;
    }
    const to = steps[low]!;
    const from = steps[low - 1]!;
    const part = to.way === from.way ? 0 : (way - from.way) / (to.way - from.way);
    const start = from.piece === to.piece ? from.t : 0;
    const t = start + (to.t - start) * part;
    const [ax, ay, bx, by, cx, cy, dx, dy] = this.#pieces[to.piece]!;
    out.piece = to.piece;
    out.t = t;
    out.x = between(ax, bx, cx, dx, t);
    out.y = between(ay, by, cy, dy, t);
    let x = slope(ax, bx, cx, dx, t);
    let y = slope(ay, by, cy, dy, t);
    let size = Math.hypot(x, y);
    if (size < 1e-6) {
      // Where a handle is missing on one side, the curve stands still for a moment.
      x = to.x - from.x;
      y = to.y - from.y;
      size = Math.hypot(x, y);
    }
    out.dx = size === 0 ? 1 : x / size;
    out.dy = size === 0 ? 0 : y / size;
    return out;
  }

  /** How far from the start the place on the line is that is nearest to a point. */
  nearest(x: number, y: number): number {
    let best = Infinity;
    let found = 0;
    for (let index = 1; index < this.#steps.length; index++) {
      const from = this.#steps[index - 1]!;
      const to = this.#steps[index]!;
      const [sx, sy] = [to.x - from.x, to.y - from.y];
      const size = sx * sx + sy * sy;
      const part = size === 0 ? 0 : Math.min(Math.max(((x - from.x) * sx + (y - from.y) * sy) / size, 0), 1);
      const distance = Math.hypot(x - from.x - sx * part, y - from.y - sy * part);
      if (distance >= best) continue;
      best = distance;
      found = from.way + (to.way - from.way) * part;
    }
    return found;
  }

  /** Points on the line that are near enough together to draw it. A closed line ends where it began. */
  outline(): Vec2[] {
    return this.#steps.map(({ x, y }) => ({ x, y }));
  }
}

/** Handles at the thirds make `t` go evenly. */
function lineOf([ax, ay, , , , , dx, dy]: Piece): Piece {
  return [ax, ay, ax + (dx - ax) / 3, ay + (dy - ay) / 3, dx - (dx - ax) / 3, dy - (dy - ay) / 3, dx, dy];
}
