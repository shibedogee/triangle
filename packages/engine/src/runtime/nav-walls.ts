import type { Rect, Vec2 } from '../math.ts';
import { shapeOutline } from '../physics/shapes.ts';
import type { ShapeDef } from '../physics/types.ts';
import { type Affine, angleToWorld, apply } from './affine.ts';
import type { Walls } from './bake-mesh.ts';
import type { NodeState } from './node-state.ts';
import { parentMatrix, worldMatrix } from './transform.ts';

/** What the shapes of a running body and those in a file have in common. */
interface Solid extends Pick<ShapeDef, 'kind' | 'trigger' | 'oneWay' | 'category'> {
  readonly outline: readonly Readonly<Vec2>[];
}

/** The shapes of a static body, or null if the node has none that stands still. */
function solidsOf({ body, bodyDef, tilemap }: NodeState): readonly Solid[] | null {
  // While a scene is edited there are only the descriptions of bodies.
  if (body !== null) {
    if (!body.alive || !body.enabled || body.type !== 'static') return null;
    return tilemap === null ? body.shapes : body.shapes.filter((shape) => !tilemap.owns(shape));
  }
  if (bodyDef === null || bodyDef.type !== 'static') return null;
  return bodyDef.shapes.map((def) => ({ ...def, outline: shapeOutline(def) }));
}

/** The upright rectangle around some points. */
export function rectAround(points: readonly Readonly<Vec2>[]): Rect {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Everything below `root` that stands still, is solid and reaches into `within`. `into` takes places from
 * the world to where they are wanted, and `within` is there. Only shapes of the categories `blockedBy`
 * count, or all of them.
 */
export function collectWalls(root: NodeState, into: Readonly<Affine>, within: Rect, blockedBy: readonly string[] | null): Walls {
  const areas: Vec2[][][] = [];
  const lines: { points: Vec2[]; loop: boolean }[] = [];
  const isNear = (points: readonly Vec2[]): boolean => {
    const { x, y, width, height } = rectAround(points);
    return x < within.x + within.width && x + width > within.x && y < within.y + within.height && y + height > within.y;
  };
  const counts = (category = 'Default'): boolean => blockedBy === null || blockedBy.includes(category);
  const visit = (state: NodeState): void => {
    if (!state.enabled || state.destroyed) return;
    const solids = solidsOf(state);
    if (solids !== null) {
      const { tx, ty } = worldMatrix(state);
      // Shapes turn with their node, and are neither scaled nor skewed.
      const turn = angleToWorld(parentMatrix(state), state.rotation);
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      const place = ({ x, y }: Readonly<Vec2>): Vec2 => apply(into, tx + x * cos - y * sin, ty + x * sin + y * cos);
      for (const { kind, trigger, oneWay, category, outline } of solids) {
        if (trigger || oneWay || !counts(category)) continue;
        if (kind === 'chain') {
          const [first, last] = [outline[0]!, outline.at(-1)!];
          const loop = outline.length > 2 && first.x === last.x && first.y === last.y;
          const points = (loop ? outline.slice(0, -1) : outline).map(place);
          if (isNear(points)) lines.push({ points, loop });
        } else {
          // The outline of a circle begins in its middle.
          const points = (kind === 'circle' ? outline.slice(1) : outline).map(place);
          if (isNear(points)) areas.push([points]);
        }
      }
      const { tilemap } = state;
      if (tilemap !== null && tilemap.category !== null && counts(tilemap.category)) {
        const outlines = tilemap.solidOutlines().map((points) => points.map(place)).filter(isNear);
        if (outlines.length > 0) areas.push(outlines);
      }
    }
    state.children.forEach(visit);
  };
  visit(root);
  return { areas, lines };
}
