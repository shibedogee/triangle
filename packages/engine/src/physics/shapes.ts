import type { Box2D } from '@triangle/box2d';
import type { Vec2 } from '../math.ts';
import { crossingOf, MOST_CORNERS, splitConvex } from '../outline.ts';
import type { BodyStore } from './body-store.ts';
import type { PhysicsBody } from './body.ts';
import type { Categories, CategoryMask } from './categories.ts';
import { finite, length, minLength, notNegative } from './checks.ts';
import type { Shape, ShapeDef, ShapeGeometry } from './types.ts';

type Points = readonly (readonly [number, number])[];

/** Adds a shape to a body in Box2D and returns its number, or 0 if Box2D refuses it. */
type AddShape = (box2d: Box2D, world: number, slot: number, index: number) => number;

/** A shape of a body. It keeps its values, so that it can go into another world with its body. */
export class BodyShape<T> implements Shape<T> {
  readonly body: PhysicsBody<T>;
  readonly kind: ShapeDef['kind'];
  readonly trigger: boolean;
  readonly oneWay: boolean;
  /** What events and queries call it. No other shape of the body ever has the same number. */
  readonly number: number;
  readonly #name: string;
  readonly #def: ShapeDef;
  /** One for each piece that it is made of. All have the number of the shape. */
  readonly #pieces: readonly AddShape[];
  readonly #rollingResistance: number;
  #density: number;
  #friction: number;
  #bounce: number;
  #surfaceSpeed: number;
  #category: string;
  #collidesWith: readonly string[] | null;
  /** What stands for its pieces in Box2D. Empty while it isn't there. */
  #handles: readonly number[] = [];
  #outline: readonly Vec2[] | null = null;

  /** Throws an error that names the wrong field if the shape can't work. */
  constructor(body: PhysicsBody<T>, def: ShapeDef, number: number) {
    const name = `shapes[${number}] (${def.kind})`;
    if (def.trigger && def.kind === 'chain') {
      throw new Error(`${name} can't be a trigger: a chain has no inside. Use another kind.`);
    }
    if (def.trigger && def.oneWay) {
      throw new Error(`${name} can't be both a trigger and one-way: a trigger stops nothing.`);
    }
    this.body = body;
    this.number = number;
    this.kind = def.kind;
    this.trigger = def.trigger ?? false;
    this.oneWay = def.oneWay ?? false;
    this.#name = name;
    this.#def = def;
    this.#density = notNegative(def.density ?? 1, `${name}: density`);
    this.#friction = notNegative(def.friction ?? 0.4, `${name}: friction`);
    this.#bounce = notNegative(def.bounce ?? 0, `${name}: bounce`);
    this.#rollingResistance = notNegative(def.rollingResistance ?? 0, `${name}: rollingResistance`);
    this.#surfaceSpeed = finite(def.surfaceSpeed ?? 0, `${name}: surfaceSpeed`);
    this.#category = def.category ?? 'Default';
    this.#collidesWith = def.collidesWith ?? null;
    this.#pieces = prepareGeometry(def, name);
  }

  /** The categories as bits of the world. Throws an error if the world has too many. */
  #filter(categories: Categories): { category: CategoryMask; mask: CategoryMask } {
    return {
      category: categories.define([this.#category], `${this.#name}: category`),
      mask: categories.define(this.#collidesWith ?? undefined, `${this.#name}: collidesWith`),
    };
  }

  /** Throws an error if the shape can't go into the world of the store. */
  check({ categories }: BodyStore<T>): void {
    this.#filter(categories);
  }

  /** Puts the shape on its body in Box2D. */
  attach({ box2d, world, categories }: BodyStore<T>, slot: number): void {
    const { category, mask } = this.#filter(categories);
    box2d.api.defineShape(
      this.#density,
      this.#friction,
      this.#bounce,
      this.#rollingResistance,
      this.#surfaceSpeed,
      this.trigger ? 1 : 0,
      this.#def.oneWay ? 1 : 0,
      category.low,
      category.high,
      mask.low,
      mask.high,
    );
    // Of a shape with dents, a splinter that is too thin for Box2D can be left out.
    this.#handles = this.#pieces.map((add) => add(box2d, world, slot, this.number)).filter((handle) => handle !== 0);
    if (this.#handles.length === 0) {
      throw new Error(
        `${this.#name} is too small or too thin. Shapes need at least 1 cm in every direction.`,
      );
    }
  }

  /** Takes it out of Box2D, or only forgets it if its body is gone from there. */
  detach({ box2d, world }: BodyStore<T>): void {
    for (const handle of this.#handles) box2d.api.destroyShape(world, handle);
    this.#handles = [];
  }

  get friction(): number {
    return this.#friction;
  }

  set friction(value: number) {
    this.#friction = notNegative(value, 'friction');
    this.#setMaterial();
  }

  get bounce(): number {
    return this.#bounce;
  }

  set bounce(value: number) {
    this.#bounce = notNegative(value, 'bounce');
    this.#setMaterial();
  }

  get surfaceSpeed(): number {
    return this.#surfaceSpeed;
  }

  set surfaceSpeed(value: number) {
    this.#surfaceSpeed = finite(value, 'surfaceSpeed');
    this.#setMaterial();
    if (this.#handles.length > 0) this.body.awake = true;
  }

  get density(): number {
    return this.#density;
  }

  set density(value: number) {
    this.#density = notNegative(value, 'density');
    if (this.#handles.length === 0) return;
    const { box2d, world } = this.body.store;
    for (const handle of this.#handles) box2d.api.setShapeDensity(world, handle, value);
    this.body.updateMass();
  }

  get category(): string {
    return this.#category;
  }

  set category(value: string) {
    const previous = this.#category;
    this.#category = value;
    this.#setFilter(() => (this.#category = previous));
  }

  get collidesWith(): readonly string[] | null {
    return this.#collidesWith;
  }

  set collidesWith(value: readonly string[] | null) {
    const previous = this.#collidesWith;
    this.#collidesWith = value;
    this.#setFilter(() => (this.#collidesWith = previous));
  }

  contains(x: number, y: number): boolean {
    finite(x, 'x');
    finite(y, 'y');
    const { box2d, world } = this.body.store;
    return this.#handles.some((handle) => box2d.api.shapeContains(world, handle, x, y) !== 0);
  }

  nearest(x: number, y: number): Vec2 {
    finite(x, 'x');
    finite(y, 'y');
    const { box2d, world } = this.body.store;
    let nearest: Vec2 | null = null;
    for (const handle of this.#handles) {
      box2d.api.getNearestPoint(world, handle, x, y);
      const point = this.body.store.readPoint();
      if (nearest === null || Math.hypot(point.x - x, point.y - y) < Math.hypot(nearest.x - x, nearest.y - y)) nearest = point;
    }
    return nearest ?? { x: this.body.position.x, y: this.body.position.y };
  }

  destroy(): void {
    this.body.removeShape(this);
  }

  /** Its line, relative to the body. */
  get outline(): readonly Vec2[] {
    this.#outline ??= shapeOutline(this.#def);
    return this.#outline;
  }

  /** The outline, which for a circle begins in its middle, so that one can see it turn. */
  get debugLine(): readonly Vec2[] {
    if (this.kind !== 'circle') return this.outline;
    const [x, y] = this.#def.offset ?? [0, 0];
    return [{ x, y }, ...this.outline];
  }

  #setMaterial(): void {
    const { box2d, world } = this.body.store;
    for (const handle of this.#handles) {
      box2d.api.setShapeMaterial(
        world,
        handle,
        this.#friction,
        this.#bounce,
        this.#rollingResistance,
        this.#surfaceSpeed,
      );
    }
  }

  #setFilter(undo: () => void): void {
    try {
      const { box2d, world, categories } = this.body.store;
      const { category, mask } = this.#filter(categories);
      for (const handle of this.#handles) {
        box2d.api.setShapeFilter(world, handle, category.low, category.high, mask.low, mask.high);
      }
    } catch (error) {
      undo();
      throw error;
    }
  }
}

/** The corners of a shape for a cast, and how much it is rounded around them. */
export function castPoints(def: ShapeGeometry): { points: Points; radius: number } {
  if (def.kind === 'polygon') return { points: checkConvex(def.points, def.kind), radius: 0 };
  prepareGeometry(def, def.kind);
  switch (def.kind) {
    case 'circle':
      return { points: [[0, 0]], radius: def.radius };
    case 'capsule': {
      const half = def.height / 2 - def.radius;
      return { points: half < minLength ? [[0, 0]] : [[0, -half], [0, half]], radius: def.radius };
    }
    case 'box': {
      const x = def.width / 2;
      const y = def.height / 2;
      return { points: [[-x, -y], [x, -y], [x, y], [-x, y]], radius: 0 };
    }
    case 'chain':
      throw new Error("A chain can't be moved: it has no inside. Use a box, circle, capsule or polygon.");
  }
}

/** The line around a shape, relative to its body. Unless it is a chain with two ends, it ends where it began. */
export function shapeOutline(def: ShapeDef): Vec2[] {
  const points: [number, number][] = [];
  const addArc = (y: number, radius: number, from: number, to: number): void => {
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
      const angle = from + ((to - from) * i) / steps;
      points.push([Math.cos(angle) * radius, y + Math.sin(angle) * radius]);
    }
  };
  switch (def.kind) {
    case 'circle':
      addArc(0, def.radius, 0, Math.PI);
      addArc(0, def.radius, Math.PI, 2 * Math.PI);
      // Not where rounding puts the end of the turn, which leaves the line open.
      points[points.length - 1] = points[0]!;
      break;
    case 'capsule': {
      const half = def.height / 2 - def.radius;
      addArc(half, def.radius, 0, Math.PI);
      addArc(-half, def.radius, Math.PI, 2 * Math.PI);
      points.push(points[0]!);
      break;
    }
    case 'chain':
      points.push(...def.points.map(([x, y]): [number, number] => [x, y]));
      if (def.loop) points.push(points[0]!);
      break;
    case 'polygon':
      points.push(...def.points.map(([x, y]): [number, number] => [x, y]));
      points.push(points[0]!);
      break;
    default:
      points.push(...castPoints(def).points.map(([x, y]): [number, number] => [x, y]));
      points.push(points[0]!);
  }
  const [offsetX, offsetY] = def.offset ?? [0, 0];
  const cos = Math.cos(def.angle ?? 0);
  const sin = Math.sin(def.angle ?? 0);
  return points.map(([x, y]) => ({
    x: offsetX + x * cos - y * sin,
    y: offsetY + x * sin + y * cos,
  }));
}

/** Checks a shape and returns what adds its pieces, of which most kinds have one. */
function prepareGeometry(def: ShapeDef | ShapeGeometry, name: string): AddShape[] {
  const place: Partial<ShapeDef> = def;
  const x = finite(place.offset?.[0] ?? 0, `${name}: offset[0]`);
  const y = finite(place.offset?.[1] ?? 0, `${name}: offset[1]`);
  const angle = finite(place.angle ?? 0, `${name}: angle`);

  switch (def.kind) {
    case 'box': {
      const halfWidth = length(def.width, `${name}: width`) / 2;
      const halfHeight = length(def.height, `${name}: height`) / 2;
      return [({ api }, world, slot, index) =>
        api.addBox(world, slot, index, x, y, angle, halfWidth, halfHeight)];
    }
    case 'circle': {
      const radius = length(def.radius, `${name}: radius`);
      return [({ api }, world, slot, index) => api.addCircle(world, slot, index, x, y, radius)];
    }
    case 'capsule': {
      const radius = length(def.radius, `${name}: radius`);
      const height = length(def.height, `${name}: height`);
      if (height < 2 * radius) {
        throw new RangeError(
          `${name}: height includes the round ends, so it must be at least twice the radius ` +
            `(${2 * radius}), but is ${height}.`,
        );
      }
      const halfLength = height / 2 - radius;
      // Box2D has no capsule this short.
      if (halfLength < minLength) {
        return [({ api }, world, slot, index) => api.addCircle(world, slot, index, x, y, height / 2)];
      }
      return [({ api }, world, slot, index) =>
        api.addCapsule(world, slot, index, x, y, angle, halfLength, radius)];
    }
    case 'polygon': {
      const points = checkPoints(def.points, name, { atLeast: 3, atMost: Infinity, closed: true });
      return convexPieces(points, name).map((piece): AddShape => (box2d, world, slot, index) => {
        writePoints(box2d, piece);
        return box2d.api.addPolygon(world, slot, index, x, y, angle, piece.length);
      });
    }
    case 'chain': {
      const loop = def.loop ?? false;
      const points = checkPoints(def.points, name, { atLeast: loop ? 3 : 2, atMost: Infinity, closed: loop });
      return [(box2d, world, slot, index) => {
        writePoints(box2d, points);
        return box2d.api.addChain(world, slot, index, x, y, angle, points.length, loop ? 1 : 0);
      }];
    }
    default:
      throw new Error(`${name} is not a kind of shape.`);
  }
}

export function writePoints(box2d: Box2D, points: Points): void {
  const start = box2d.api.reservePoints(points.length) / 4;
  points.forEach(([x, y], i) => {
    box2d.floats[start + 2 * i] = x;
    box2d.floats[start + 2 * i + 1] = y;
  });
}

function checkPoints(
  points: Points,
  name: string,
  { atLeast, atMost, closed }: { atLeast: number; atMost: number; closed: boolean },
): Points {
  if (!(points?.length >= atLeast && points.length <= atMost)) {
    const range = atMost === Infinity ? `at least ${atLeast}` : `${atLeast} to ${atMost}`;
    throw new RangeError(`${name} needs ${range} points, but has ${points?.length ?? 'none'}.`);
  }
  points.forEach((point, i) => {
    finite(point[0], `${name}: points[${i}][0]`);
    finite(point[1], `${name}: points[${i}][1]`);
  });
  for (let i = closed ? 0 : 1; i < points.length; i++) {
    const previous = (i || points.length) - 1;
    const [ax, ay] = points[previous]!;
    const [bx, by] = points[i]!;
    const distance = Math.hypot(
      Math.fround(bx) - Math.fround(ax),
      Math.fround(by) - Math.fround(ay),
    );
    // Box2D compares with 32-bit floats, so a length right at the limit could still be refused.
    if (distance <= minLength * 1.001) {
      throw new RangeError(
        `${name}: points[${previous}] and points[${i}] must be more than ${minLength} meters apart.`,
      );
    }
  }
  return points;
}

/** Whether a polygon has no dents, with its points in order around it. */
function isConvex(points: Points): boolean {
  // Radians. A corner that turns less than this counts as straight.
  const tolerance = 0.001;
  let left = false;
  let right = false;
  let total = 0;
  points.forEach(([x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length]!;
    const [afterX, afterY] = points[(i + 2) % points.length]!;
    const inX = nextX - x;
    const inY = nextY - y;
    const outX = afterX - nextX;
    const outY = afterY - nextY;
    const turn = Math.atan2(inX * outY - inY * outX, inX * outX + inY * outY);
    if (Math.abs(turn) < Math.PI - tolerance) {
      right ||= turn > tolerance;
      left ||= turn < -tolerance;
    }
    total += turn;
  });
  // All points are on one line. Box2D refuses that as too thin.
  if (!left && !right) return true;
  const turnsOnce = Math.abs(Math.abs(total) - 2 * Math.PI) < 0.1;
  return left !== right && turnsOnce;
}

/**
 * Box2D wraps a hull around the points in whatever order they come. Without this it would fill the
 * dents of the shape, or turn a star into a pentagon, without a word.
 */
function convexPieces(points: Points, name: string): readonly Points[] {
  if (points.length <= MOST_CORNERS && isConvex(points)) return [points];
  const pieces = splitConvex(points);
  if (pieces !== null) return pieces;
  const [one, other] = crossingOf(points) ?? [];
  const where =
    one === undefined || other === undefined
      ? ''
      : `, as the lines after points[${one}] and points[${other}] do`;
  throw new Error(`${name} must not cross itself${where}. Its points go around the outside, in order.`);
}

/** Box2D moves only convex shapes along a line. */
function checkConvex(points: Points, name: string): Points {
  checkPoints(points, name, { atLeast: 3, atMost: MOST_CORNERS, closed: true });
  if (isConvex(points)) return points;
  throw new Error(`A ${name} for a query must be convex, with its points in order around the outside.`);
}
