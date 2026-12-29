/** Points, rectangles and numbers. Nothing here knows about the engine. */

/** A point or a direction. In the world it is in meters, with x to the right and y down. */
export interface Vec2 {
  x: number;
  y: number;
}

/** A point given in options, as `{ x: 1, y: 2 }` or `[1, 2]`. */
export type Point = Readonly<Vec2> | readonly [x: number, y: number];

/** `x` and `y` are the top left corner. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One value, or several that are spread evenly over a span, such as the life of a particle. */
export type Ramp = number | readonly number[];

/** Reads a point in either form. */
export function toVec2(point: Point): Vec2 {
  return 'x' in point ? { x: point.x, y: point.y } : { x: point[0], y: point[1] };
}

/** The value of a ramp at `t`, from 0 to 1. */
export function rampAt(ramp: Ramp, t: number): number {
  if (typeof ramp === 'number') return ramp;
  const last = ramp.length - 1;
  if (last <= 0) return ramp[0] ?? 0;
  const at = Math.min(Math.max(t, 0), 1) * last;
  const index = Math.min(Math.floor(at), last - 1);
  return ramp[index]! + (ramp[index + 1]! - ramp[index]!) * (at - index);
}

function fill(out: Vec2 | undefined, x: number, y: number): Vec2 {
  if (out === undefined) return { x, y };
  out.x = x;
  out.y = y;
  return out;
}

/**
 * Calculations with points. None of them changes what it is given. Those that return a point make
 * a new one, or fill in and return `out` if it is given, which saves memory in busy code.
 */
export const Vec2 = Object.freeze({
  of: (x: number, y: number): Vec2 => ({ x, y }),
  add: (a: Readonly<Vec2>, b: Readonly<Vec2>, out?: Vec2) => fill(out, a.x + b.x, a.y + b.y),
  subtract: (a: Readonly<Vec2>, b: Readonly<Vec2>, out?: Vec2) => fill(out, a.x - b.x, a.y - b.y),
  scale: (v: Readonly<Vec2>, factor: number, out?: Vec2) => fill(out, v.x * factor, v.y * factor),
  length: (v: Readonly<Vec2>): number => Math.hypot(v.x, v.y),
  distance: (a: Readonly<Vec2>, b: Readonly<Vec2>): number => Math.hypot(b.x - a.x, b.y - a.y),
  normalize(v: Readonly<Vec2>, out?: Vec2): Vec2 {
    const length = Math.hypot(v.x, v.y);
    return length === 0 ? fill(out, 0, 0) : fill(out, v.x / length, v.y / length);
  },
  direction: (from: Readonly<Vec2>, to: Readonly<Vec2>, out?: Vec2): Vec2 =>
    Vec2.normalize({ x: to.x - from.x, y: to.y - from.y }, out),
  dot: (a: Readonly<Vec2>, b: Readonly<Vec2>): number => a.x * b.x + a.y * b.y,
  cross: (a: Readonly<Vec2>, b: Readonly<Vec2>): number => a.x * b.y - a.y * b.x,
  angle: (v: Readonly<Vec2>): number => Math.atan2(v.y, v.x),
  fromAngle: (angle: number, length = 1, out?: Vec2): Vec2 =>
    fill(out, Math.cos(angle) * length, Math.sin(angle) * length),
  rotate(v: Readonly<Vec2>, angle: number, out?: Vec2): Vec2 {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return fill(out, v.x * cos - v.y * sin, v.x * sin + v.y * cos);
  },
  lerp: (a: Readonly<Vec2>, b: Readonly<Vec2>, t: number, out?: Vec2): Vec2 =>
    fill(out, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t),
  moveTowards(from: Readonly<Vec2>, to: Readonly<Vec2>, step: number, out?: Vec2): Vec2 {
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    if (distance <= step || distance === 0) return fill(out, to.x, to.y);
    return Vec2.lerp(from, to, step / distance, out);
  },
  limit(v: Readonly<Vec2>, max: number, out?: Vec2): Vec2 {
    const length = Math.hypot(v.x, v.y);
    return length <= max ? fill(out, v.x, v.y) : fill(out, (v.x * max) / length, (v.y * max) / length);
  },
  reflect(v: Readonly<Vec2>, normal: Readonly<Vec2>, out?: Vec2): Vec2 {
    const twice = 2 * (v.x * normal.x + v.y * normal.y);
    return fill(out, v.x - twice * normal.x, v.y - twice * normal.y);
  },
});

/** Calculations with rectangles. */
export const Rect = Object.freeze({
  of: (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height }),
  around: (centerX: number, centerY: number, width: number, height: number): Rect => ({
    x: centerX - width / 2,
    y: centerY - height / 2,
    width,
    height,
  }),
  center: (rect: Rect): Vec2 => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }),
  contains: ({ x: left, y: top, width, height }: Rect, x: number, y: number): boolean =>
    x >= left && x <= left + width && y >= top && y <= top + height,
  overlaps: (a: Rect, b: Rect): boolean =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height,
  intersection(a: Rect, b: Rect): Rect | null {
    if (!Rect.overlaps(a, b)) return null;
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    return {
      x,
      y,
      width: Math.min(a.x + a.width, b.x + b.width) - x,
      height: Math.min(a.y + a.height, b.y + b.height) - y,
    };
  },
  union(a: Rect, b: Rect): Rect {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return {
      x,
      y,
      width: Math.max(a.x + a.width, b.x + b.width) - x,
      height: Math.max(a.y + a.height, b.y + b.height) - y,
    };
  },
  /** An edge can't be moved past the middle. */
  grow({ x, y, width, height }: Rect, amount: number): Rect {
    const newWidth = Math.max(width + 2 * amount, 0);
    const newHeight = Math.max(height + 2 * amount, 0);
    return Rect.around(x + width / 2, y + height / 2, newWidth, newHeight);
  },
  nearest: (rect: Rect, x: number, y: number): Vec2 => ({
    x: Calc.clamp(x, rect.x, rect.x + rect.width),
    y: Calc.clamp(y, rect.y, rect.y + rect.height),
  }),
});

/** Calculations with numbers and angles that games need and `Math` doesn't have. */
export const Calc = Object.freeze({
  clamp: (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max),
  lerp: (a: number, b: number, t: number): number => a + (b - a) * t,
  unlerp: (a: number, b: number, value: number): number => (a === b ? 0 : (value - a) / (b - a)),
  remap: (value: number, fromMin: number, fromMax: number, toMin: number, toMax: number): number =>
    Calc.lerp(toMin, toMax, Calc.unlerp(fromMin, fromMax, value)),
  moveTowards: (from: number, to: number, step: number): number =>
    Math.abs(to - from) <= step ? to : from + Math.sign(to - from) * step,
  damp: (from: number, to: number, time: number, dt: number): number =>
    time <= 0 ? to : to + (from - to) * Math.exp(-dt / time),
  wrap(value: number, min: number, max: number): number {
    const size = max - min;
    return size <= 0 ? min : min + ((((value - min) % size) + size) % size);
  },
  pingPong: (value: number, length: number): number =>
    length <= 0 ? 0 : length - Math.abs(Calc.wrap(value, 0, 2 * length) - length),
  snap: (value: number, step: number): number => (step === 0 ? value : Math.round(value / step) * step),
  radians: (degrees: number): number => (degrees * Math.PI) / 180,
  degrees: (radians: number): number => (radians * 180) / Math.PI,
  turn(from: number, to: number): number {
    const turn = Calc.wrap(to - from, -Math.PI, Math.PI);
    return turn === -Math.PI && to > from ? Math.PI : turn;
  },
  lerpAngle: (a: number, b: number, t: number): number => a + Calc.turn(a, b) * t,
  turnTowards: (from: number, to: number, step: number): number => {
    const turn = Calc.turn(from, to);
    return Math.abs(turn) <= step ? to : from + Math.sign(turn) * step;
  },
});
