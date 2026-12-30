/** Where two shapes touch, worked out from their outlines, to show it. The physics engine itself has no use for this. */
import type { Vec2 } from '../math.ts';

export interface TouchPoint extends Vec2 {
  /** Unit vector out of the other shape and into the first one. */
  readonly normal: Readonly<Vec2>;
}

type Outline = readonly Readonly<Vec2>[];

/** How far apart shapes that rest on each other can be, and how deep in each other, in meters. */
const NEAR = 0.03;
/** Corners that are this much farther away than the nearest one don't touch. */
const SAME = 0.008;

/**
 * At most two points: the ends of the side along which they touch. Both outlines are in the world, and closed
 * ones end where they begin. `into` points roughly from the other shape to the first one.
 */
export function touchPoints(one: Outline, other: Outline, into: Readonly<Vec2>): TouchPoint[] {
  const found = [...cornersOn(one, other, into), ...cornersOn(other, one, into)];
  if (found.length === 0) return [];
  const least = Math.min(...found.map(({ distance }) => distance));
  const touching = found.filter(({ distance }) => distance <= least + SAME);
  // The normal of the side that is touched by the most corners, which is a side and not a corner of the other shape.
  const { normal } = touching.reduce((best, each) => (dot(each.normal, into) > dot(best.normal, into) + 1e-3 ? each : best));
  const along = (point: Readonly<Vec2>): number => point.x * -normal.y + point.y * normal.x;
  const [first, last] = [touching.reduce((a, b) => (along(b) < along(a) ? b : a)), touching.reduce((a, b) => (along(b) > along(a) ? b : a))];
  const ends = along(last) - along(first) < 0.02 ? [{ x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 }] : [first, last];
  return ends.map(({ x, y }) => ({ x, y, normal }));
}

const dot = (one: Readonly<Vec2>, other: Readonly<Vec2>): number => one.x * other.x + one.y * other.y;

interface Corner extends TouchPoint {
  readonly distance: number;
}

/** The corners of one outline that lie on a side of the other. */
function cornersOn(corners: Outline, sides: Outline, into: Readonly<Vec2>): Corner[] {
  const [left, right] = [Math.min(...sides.map(({ x }) => x)) - NEAR, Math.max(...sides.map(({ x }) => x)) + NEAR];
  const [top, bottom] = [Math.min(...sides.map(({ y }) => y)) - NEAR, Math.max(...sides.map(({ y }) => y)) + NEAR];
  return corners.flatMap((corner) => {
    if (corner.x < left || corner.x > right || corner.y < top || corner.y > bottom) return [];
    let nearest: Corner | null = null;
    for (let index = 1; index < sides.length; index++) {
      const [from, to] = [sides[index - 1]!, sides[index]!];
      const [dx, dy] = [to.x - from.x, to.y - from.y];
      const length = Math.hypot(dx, dy);
      if (length === 0) continue;
      const share = Math.min(Math.max(((corner.x - from.x) * dx + (corner.y - from.y) * dy) / length ** 2, 0), 1);
      const [x, y] = [from.x + dx * share, from.y + dy * share];
      const distance = Math.hypot(corner.x - x, corner.y - y);
      if (distance > NEAR || (nearest !== null && distance >= nearest.distance)) continue;
      const side = { x: -dy / length, y: dx / length };
      const turn = dot(side, into) < 0 ? -1 : 1;
      nearest = { x, y, distance, normal: { x: side.x * turn + 0, y: side.y * turn + 0 } };
    }
    return nearest ?? [];
  });
}
