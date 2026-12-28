/** A point or a direction. In the world it is in meters, with x to the right and y down. */
export interface Vec2 {
  /** To the right. */
  x: number;
  /** Down. */
  y: number;
}

/** A point given in options, as `{ x: 1, y: 2 }` or `[1, 2]`. */
export type Point = Readonly<Vec2> | readonly [x: number, y: number];

/** A point that acts on its owner when it is changed, such as `node.position`. */
export interface LivePoint extends Vec2 {
  /** Changes both at once. */
  set(x: number, y: number): void;
}

/**
 * Calculations with points. None of them changes what it is given. Those that return a point make
 * a new one, or fill in and return `out` if it is given, which saves memory in busy code.
 */
export declare const Vec2: {
  /** Makes a point. */
  of(x: number, y: number): Vec2;
  /** a + b. */
  add(a: Readonly<Vec2>, b: Readonly<Vec2>, out?: Vec2): Vec2;
  /** a - b, which is the way from b to a. */
  subtract(a: Readonly<Vec2>, b: Readonly<Vec2>, out?: Vec2): Vec2;
  /** Makes a vector `factor` times as long. */
  scale(v: Readonly<Vec2>, factor: number, out?: Vec2): Vec2;
  /** How long the vector is. */
  length(v: Readonly<Vec2>): number;
  /** The distance between two points. */
  distance(a: Readonly<Vec2>, b: Readonly<Vec2>): number;
  /** The same direction with length 1. (0, 0) stays (0, 0). */
  normalize(v: Readonly<Vec2>, out?: Vec2): Vec2;
  /** The direction from one point to another, with length 1. */
  direction(from: Readonly<Vec2>, to: Readonly<Vec2>, out?: Vec2): Vec2;
  /** The dot product: positive if both point roughly the same way, 0 at a right angle. */
  dot(a: Readonly<Vec2>, b: Readonly<Vec2>): number;
  /** The cross product: positive if b is clockwise of a on screen. */
  cross(a: Readonly<Vec2>, b: Readonly<Vec2>): number;
  /** The angle of a vector in radians. (1, 0) is 0 and (0, 1), which points down, is π / 2. */
  angle(v: Readonly<Vec2>): number;
  /** The vector with this angle. The length is 1 unless it is given. */
  fromAngle(angle: number, length?: number, out?: Vec2): Vec2;
  /** Turns a vector clockwise on screen. */
  rotate(v: Readonly<Vec2>, angle: number, out?: Vec2): Vec2;
  /** The point between a and b: a at 0, b at 1. */
  lerp(a: Readonly<Vec2>, b: Readonly<Vec2>, t: number, out?: Vec2): Vec2;
  /** Goes from one point towards another, by at most `step`, without passing it. */
  moveTowards(from: Readonly<Vec2>, to: Readonly<Vec2>, step: number, out?: Vec2): Vec2;
  /** Shortens a vector that is longer than `max`. */
  limit(v: Readonly<Vec2>, max: number, out?: Vec2): Vec2;
  /** Bounces a direction off a surface. `normal` has length 1 and points away from the surface. */
  reflect(v: Readonly<Vec2>, normal: Readonly<Vec2>, out?: Vec2): Vec2;
};

/** A rectangle. `x` and `y` are the top left corner. */
export interface Rect {
  /** Left edge. */
  readonly x: number;
  /** Top edge. */
  readonly y: number;
  /** From left to right. */
  readonly width: number;
  /** From top to bottom. */
  readonly height: number;
}

/** Calculations with rectangles. */
export declare const Rect: {
  /** Makes a rectangle from its top left corner. */
  of(x: number, y: number, width: number, height: number): Rect;
  /** Makes a rectangle around a point. */
  around(centerX: number, centerY: number, width: number, height: number): Rect;
  /** The point in the middle. */
  center(rect: Rect): Vec2;
  /** Whether a point is inside or on the edge. */
  contains(rect: Rect, x: number, y: number): boolean;
  /** Whether two rectangles share any area. */
  overlaps(a: Rect, b: Rect): boolean;
  /** The area that both share, or null. */
  intersection(a: Rect, b: Rect): Rect | null;
  /** The smallest rectangle around both. */
  union(a: Rect, b: Rect): Rect;
  /** Moves every edge outwards by `amount`, or inwards if it is negative. */
  grow(rect: Rect, amount: number): Rect;
  /** The point inside the rectangle that is nearest to the given one. */
  nearest(rect: Rect, x: number, y: number): Vec2;
};

/** Calculations with numbers and angles that games need and `Math` doesn't have. */
export declare const Calc: {
  /** Keeps a number between `min` and `max`. */
  clamp(value: number, min: number, max: number): number;
  /** The number between a and b: a at 0, b at 1. Goes on past both ends. */
  lerp(a: number, b: number, t: number): number;
  /** Where a number is between a and b: 0 at a, 1 at b. The opposite of `lerp`. */
  unlerp(a: number, b: number, value: number): number;
  /** Moves a number from one range to another. */
  remap(value: number, fromMin: number, fromMax: number, toMin: number, toMax: number): number;
  /** Goes from one number towards another, by at most `step`, without passing it. */
  moveTowards(from: number, to: number, step: number): number;
  /**
   * Goes smoothly towards a number, at the same speed at every frame rate. After `time` seconds
   * about two thirds of the way is done.
   */
  damp(from: number, to: number, time: number, dt: number): number;
  /** Goes around in a range: `wrap(370, 0, 360)` is 10. */
  wrap(value: number, min: number, max: number): number;
  /** Goes to `length` and back again as `value` grows. */
  pingPong(value: number, length: number): number;
  /** The nearest multiple of `step`. */
  snap(value: number, step: number): number;
  /** Degrees to radians. */
  radians(degrees: number): number;
  /** Radians to degrees. */
  degrees(radians: number): number;
  /** The shortest turn from one angle to another, between -π and π. */
  turn(from: number, to: number): number;
  /** `lerp` for angles. It takes the shorter way around. */
  lerpAngle(a: number, b: number, t: number): number;
  /** `moveTowards` for angles. It takes the shorter way around. */
  turnTowards(from: number, to: number, step: number): number;
};

/** The names of the built-in easing curves. `In` starts slowly, `Out` ends slowly. */
export type EaseName =
  | 'linear'
  | 'sineIn' | 'sineOut' | 'sineInOut'
  | 'quadIn' | 'quadOut' | 'quadInOut'
  | 'cubicIn' | 'cubicOut' | 'cubicInOut'
  | 'quartIn' | 'quartOut' | 'quartInOut'
  | 'expoIn' | 'expoOut' | 'expoInOut'
  | 'circIn' | 'circOut' | 'circInOut'
  | 'backIn' | 'backOut' | 'backInOut'
  | 'elasticIn' | 'elasticOut' | 'elasticInOut'
  | 'bounceIn' | 'bounceOut' | 'bounceInOut';

/** How a change speeds up and slows down: a name, or a function that takes and returns 0 to 1. */
export type Ease = EaseName | ((t: number) => number);

/** The easing curves as functions, for your own calculations. */
export declare const Easing: Readonly<Record<EaseName, (t: number) => number>>;

/**
 * One value, or several that are spread evenly over a span, such as the life of a particle.
 * `[1, 0]` goes from 1 to 0, and `[0, 1, 0]` goes up and down again.
 */
export type Ramp = number | readonly number[];

/** A color as `0xRRGGBB`. Transparency is a separate number wherever it is possible. */
export type Color = number;

/** Makes and mixes colors. */
export declare const Color: {
  /** Reads `#RGB`, `#RRGGBB` or a CSS name such as `tomato`. */
  parse(text: string): Color;
  /** From red, green and blue, each 0 to 1. */
  rgb(red: number, green: number, blue: number): Color;
  /** From hue, saturation and value, each 0 to 1. Hues go around: 1 is red again. */
  hsv(hue: number, saturation: number, value: number): Color;
  /** The color between a and b: a at 0, b at 1. */
  mix(a: Color, b: Color, t: number): Color;
  /** Writes a color as `#RRGGBB`. */
  toText(color: Color): string;
};

/** A source of random numbers. The same seed always gives the same numbers. */
export interface RandomSource {
  /** Starts over with this seed. */
  seed: number;
  /** From 0 up to but not including 1. */
  next(): number;
  /** Any number between `min` and `max`. */
  range(min: number, max: number): number;
  /** A whole number from `min` to `max`, both included. */
  int(min: number, max: number): number;
  /** True with this probability, 0 to 1. */
  chance(probability: number): boolean;
  /** One item of a list. Throws if the list is empty. */
  pick<T>(items: readonly T[]): T;
  /** One item of a list. An item with weight 2 comes twice as often as one with weight 1. */
  weighted<T>(items: readonly T[], weights: readonly number[]): T;
  /** A new list with the same items in another order. */
  shuffle<T>(items: readonly T[]): T[];
  /** A direction with length 1. */
  direction(): Vec2;
  /** A point inside a circle around (0, 0), spread evenly over its area. */
  inCircle(radius: number): Vec2;
}

/** The game's random numbers. They are different in each run unless `Random.seed` is set. */
export declare const Random: RandomSource & {
  /** Makes a separate source, for example so that a level is always built the same. */
  create(seed: number): RandomSource;
};

/** Settings of a `Noise`. */
export interface NoiseOptions {
  /** Default 0. */
  readonly seed?: number;
  /** Default `simplex`. `cells` looks like stones or scales. */
  readonly kind?: 'simplex' | 'value' | 'cells';
  /** How many bumps there are per unit. Default 1. */
  readonly frequency?: number;
  /** Layers of finer and finer detail. Default 1. */
  readonly octaves?: number;
}

/** Random but smooth values, for terrain, wind or a flickering light. */
export declare class Noise {
  /** Makes a noise. The same settings always give the same values. */
  constructor(options?: NoiseOptions);
  /** The value at a point, -1 to 1. */
  at(x: number, y?: number): number;
}
