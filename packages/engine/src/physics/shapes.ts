import type { Box2D } from '@triangle/box2d';
import type { Categories, CategoryMask } from './categories.ts';
import { finite, length, minLength, notNegative } from './checks.ts';
import type { ShapeDef } from './types.ts';

type Points = readonly (readonly [number, number])[];

/** A shape that passed all checks. */
export interface PreparedShape {
  readonly density: number;
  readonly friction: number;
  readonly bounce: number;
  readonly isSensor: boolean;
  readonly category: CategoryMask;
  readonly mask: CategoryMask;
  /** Adds the shape to a body in Box2D and returns 0 if Box2D refuses it. */
  readonly add: (box2d: Box2D, world: number, slot: number, index: number) => number;
  /** What to tell the developer in that case. */
  readonly refusal: string;
}

/** Throws an error that names the wrong field if the shape can't work. */
export function prepareShape(def: ShapeDef, index: number, categories: Categories): PreparedShape {
  const name = `shapes[${index}] (${def.kind})`;
  if (def.trigger && def.kind === 'chain') {
    throw new Error(`${name} can't be a trigger: a chain has no inside. Use another kind.`);
  }
  return {
    density: notNegative(def.density ?? 1, `${name}: density`),
    friction: notNegative(def.friction ?? 0.4, `${name}: friction`),
    bounce: notNegative(def.bounce ?? 0, `${name}: bounce`),
    isSensor: def.trigger ?? false,
    category: categories.define([def.category ?? 'Default'], `${name}: category`),
    mask: categories.define(def.collidesWith, `${name}: collidesWith`),
    add: prepareGeometry(def, name),
    refusal: `${name} is too small or too thin. Shapes need at least 1 cm in every direction.`,
  };
}

function prepareGeometry(def: ShapeDef, name: string): PreparedShape['add'] {
  const x = finite(def.offset?.[0] ?? 0, `${name}: offset[0]`);
  const y = finite(def.offset?.[1] ?? 0, `${name}: offset[1]`);
  const angle = finite(def.angle ?? 0, `${name}: angle`);

  switch (def.kind) {
    case 'box': {
      const halfWidth = length(def.width, `${name}: width`) / 2;
      const halfHeight = length(def.height, `${name}: height`) / 2;
      return ({ api }, world, slot, index) =>
        api.addBox(world, slot, index, x, y, angle, halfWidth, halfHeight);
    }
    case 'circle': {
      const radius = length(def.radius, `${name}: radius`);
      return ({ api }, world, slot, index) => api.addCircle(world, slot, index, x, y, radius);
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
        return ({ api }, world, slot, index) => api.addCircle(world, slot, index, x, y, height / 2);
      }
      return ({ api }, world, slot, index) =>
        api.addCapsule(world, slot, index, x, y, angle, halfLength, radius);
    }
    case 'polygon': {
      const points = checkPoints(def.points, name, { atLeast: 3, atMost: 8, closed: true });
      checkConvex(points, name);
      return (box2d, world, slot, index) => {
        writePoints(box2d, points);
        return box2d.api.addPolygon(world, slot, index, x, y, angle, points.length);
      };
    }
    case 'chain': {
      const loop = def.loop ?? false;
      const points = checkPoints(def.points, name, { atLeast: 4, atMost: Infinity, closed: loop });
      return (box2d, world, slot, index) => {
        writePoints(box2d, points);
        return box2d.api.addChain(world, slot, index, x, y, angle, points.length, loop ? 1 : 0);
      };
    }
    default:
      throw new Error(`${name} is not a kind of shape.`);
  }
}

function writePoints(box2d: Box2D, points: Points): void {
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

/**
 * Box2D wraps a hull around the points in whatever order they come. Without this check it would
 * fill the dents of the shape, or turn a star into a pentagon, without a word.
 */
function checkConvex(points: Points, name: string): void {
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
  if (!left && !right) return;

  const turnsOnce = Math.abs(Math.abs(total) - 2 * Math.PI) < 0.1;
  if ((left && right) || !turnsOnce) {
    throw new Error(
      `${name} must be convex, with its points in order around the outside. ` +
        'Split a shape with dents into several polygons.',
    );
  }
}
