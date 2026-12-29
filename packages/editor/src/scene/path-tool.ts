/** Drawing and bending the paths that nodes can follow. */
import { signal } from '@preact/signals';
import { type Affine, apply, Curve, invert, type Knot, knotOf, type PathPoint } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';
import { active, editDef, project } from '../state.ts';
import { type Point, round, stage } from './stage.ts';
import { type Gesture, type Handle, isSnapping, snapped, tool } from './tools.ts';

type PathDef = NonNullable<NodeDef['path']>;
type Pair = readonly [number, number];

/** Which point of the path is being edited. */
export const pointIndex = signal(0);

const curves = new WeakMap<PathDef, Curve>();
export function curveOf(def: PathDef): Curve {
  let curve = curves.get(def);
  if (curve === undefined) curves.set(def, (curve = new Curve(def.points, def.closed ?? false)));
  return curve;
}

const isNone = ([x, y]: Pair): boolean => x === 0 && y === 0;
const rounded = ([x, y]: Pair): Pair => [round(x), round(y)];
/** As short as possible: a corner is `[x, y]` in the file. */
function toPoint(knot: Knot): PathPoint {
  const at = rounded(knot.at);
  if (isNone(knot.in) && isNone(knot.out)) return at;
  return { at, ...(!isNone(knot.in) && { in: rounded(knot.in) }), ...(!isNone(knot.out) && { out: rounded(knot.out) }) };
}

const pathOfActive = (): { readonly id: string; readonly path: PathDef } | null => {
  const node = active.peek();
  return node?.def.path === undefined ? null : { id: node.id, path: node.def.path };
};
export const isDrawing = (): boolean => tool.peek() === 'path' && pathOfActive() !== null;

function setPoints(id: string, label: string, change: (points: readonly PathPoint[]) => readonly PathPoint[], key: string | null = null): void {
  editDef(id, label, (def) => (def.path === undefined ? def : { ...def, path: { ...def.path, points: change(def.path.points) } }), key);
}
export function setKnot(id: string, index: number, change: (knot: Knot) => Knot, key: string | null = null): void {
  setPoints(id, 'Change path', (points) => points.map((each, at) => (at === index ? toPoint(change(knotOf(each))) : each)), key);
}

export function removePoint(): boolean {
  const own = pathOfActive();
  if (own === null || tool.peek() !== 'path') return false;
  if (own.path.points.length > 1) {
    const index = Math.min(pointIndex.peek(), own.path.points.length - 1);
    setPoints(own.id, 'Remove point', (points) => points.toSpliced(index, 1));
    pointIndex.value = Math.max(index - 1, 0);
  }
  return true;
}

export const isSmooth = (point: PathPoint): boolean => !('length' in point);

/** Makes a corner round, in the direction of its neighbors, or a round point a corner. */
export function setSmooth(id: string, { points, closed = false }: PathDef, index: number, smooth: boolean): void {
  const knots = points.map(knotOf);
  const count = knots.length;
  const [x, y] = knots[index]!.at;
  const before = closed || index > 0 ? knots[(index - 1 + count) % count]!.at : null;
  const after = closed || index < count - 1 ? knots[(index + 1) % count]!.at : null;
  const from = before ?? [x, y];
  const to = after ?? [x, y];
  const size = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  const far = (other: Pair | null): number => (other === null ? 0 : Math.hypot(other[0] - x, other[1] - y) / 3 / size);
  const along = (by: number): Pair => [(to[0] - from[0]) * by, (to[1] - from[1]) * by];
  setKnot(id, index, ({ at }) => (smooth ? { at, in: along(-far(before)), out: along(far(after)) } : { at, in: [0, 0], out: [0, 0] }));
}

/** A place in the world as one in the node, on the grid if that is on. */
function toNode(inverse: Affine, world: Point, event: { ctrlKey: boolean; metaKey: boolean }): Pair {
  const { x, y } = isSnapping(event) ? { x: snapped(world.x), y: snapped(world.y) } : world;
  const at = apply(inverse, x, y);
  return [at.x, at.y];
}

/** The points of the selected path, and the handles of the chosen one. */
export function pathHandles(): Handle[] {
  const own = pathOfActive();
  if (own === null || !isDrawing()) return [];
  const { id, path } = own;
  const matrix = stage.matrixOf(id);
  const inverse = invert(matrix);
  if (inverse === null) return [];
  const chosen = Math.min(pointIndex.peek(), path.points.length - 1);
  const knots = path.points.map(knotOf);
  const bend = (index: number, side: 'in' | 'out'): Handle['start'] => () => {
    project.peek()!.history.seal();
    const other = side === 'in' ? 'out' : 'in';
    const before = knots[index]!;
    const [ox, oy] = before[other];
    const [sx, sy] = before[side];
    const length = Math.hypot(ox, oy);
    // Both sides of a round point turn together, unless Alt breaks them apart.
    const isRound = length > 0 && Math.abs(ox * sy - oy * sx) < 1e-2 * length * Math.hypot(sx, sy) && ox * sx + oy * sy <= 0;
    return (to, event) => {
      const [x, y] = toNode(inverse, to, event);
      const pull: Pair = [x - before.at[0], y - before.at[1]];
      const size = Math.hypot(...pull);
      const turned: Pair = isRound && !event.altKey && size > 0 ? [(-pull[0] / size) * length, (-pull[1] / size) * length] : before[other];
      setKnot(id, index, ({ at }) => ({ at, [side]: pull, [other]: turned }) as unknown as Knot, 'path');
    };
  };
  const points = knots.map((knot, index): Handle => ({
    kind: 'point', at: apply(matrix, ...knot.at), cursor: 'move', on: index === chosen,
    start: (_world, press) => {
      pointIndex.value = index;
      project.peek()!.history.seal();
      if (press.altKey) return pullHandles(id, index, inverse);
      return (to, event) => {
        const at = toNode(inverse, to, event);
        setKnot(id, index, (each) => ({ ...each, at }), 'path');
      };
    },
  }));
  const { at: [x, y], in: into, out } = knots[chosen]!;
  const handles = ([['in', into], ['out', out]] as const).filter(([, side]) => !isNone(side)).map(([side, [dx, dy]]): Handle => ({
    kind: 'bend', at: apply(matrix, x + dx, y + dy), to: stage.toScreen(apply(matrix, x, y)), cursor: 'move', start: bend(chosen, side),
  }));
  return [...points, ...handles];
}

/** Pulls both handles out of a point, one the mirror image of the other. */
function pullHandles(id: string, index: number, inverse: Affine): ReturnType<Handle['start']> {
  return (to, event) => {
    const [x, y] = toNode(inverse, to, event);
    setKnot(id, index, ({ at }) => ({ at, in: [at[0] - x, at[1] - y], out: [x - at[0], y - at[1]] }), 'path');
  };
}

/** Puts a new point on the line where it was clicked, or at the end. Dragging on makes it round. */
export function addPoint(world: Point, screen: Point, event: PointerEvent): Gesture | null {
  const own = pathOfActive();
  if (own === null || !isDrawing()) return null;
  const { id, path } = own;
  const matrix = stage.matrixOf(id);
  const inverse = invert(matrix);
  if (inverse === null) return null;
  project.peek()!.history.seal();
  const end = (): void => project.peek()?.history.seal();
  const curve = curveOf(path);
  const inNode = apply(inverse, world.x, world.y);
  const place = curve.placeAt(curve.nearest(inNode.x, inNode.y));
  const near = stage.toScreen(apply(matrix, place.x, place.y));
  if (path.points.length > 1 && Math.hypot(near.x - screen.x, near.y - screen.y) < 7) {
    const { piece, t } = place;
    setPoints(id, 'Add point', (points) => split(points, piece, t), 'path');
    pointIndex.value = piece + 1;
    return { move: (to, next) => setKnot(id, piece + 1, (each) => ({ ...each, at: toNode(inverse, to, next) }), 'path'), end };
  }
  // At the start, the line can grow the other way.
  const index = pointIndex.peek() === 0 && path.points.length > 1 && !path.closed ? 0 : path.points.length;
  setPoints(id, 'Add point', (points) => points.toSpliced(index, 0, toPoint({ at: toNode(inverse, world, event), in: [0, 0], out: [0, 0] })), 'path');
  pointIndex.value = index;
  return { move: pullHandles(id, index, inverse), end };
}

/** Puts a point into a piece of the line without changing its shape. */
function split(points: readonly PathPoint[], piece: number, t: number): readonly PathPoint[] {
  const next = (piece + 1) % points.length;
  const [from, to] = [knotOf(points[piece]!), knotOf(points[next]!)];
  const mix = ([ax, ay]: Pair, [bx, by]: Pair): Pair => [ax + (bx - ax) * t, ay + (by - ay) * t];
  const [a, d] = [from.at, to.at];
  if (isNone(from.out) && isNone(to.in)) return points.toSpliced(piece + 1, 0, rounded(mix(a, d)));
  const b: Pair = [a[0] + from.out[0], a[1] + from.out[1]];
  const c: Pair = [d[0] + to.in[0], d[1] + to.in[1]];
  const [ab, bc, cd] = [mix(a, b), mix(b, c), mix(c, d)];
  const [abc, bcd] = [mix(ab, bc), mix(bc, cd)];
  const at = mix(abc, bcd);
  const minus = ([x, y]: Pair, [ox, oy]: Pair): Pair => [x - ox, y - oy];
  return points
    .with(piece, toPoint({ ...from, out: minus(ab, a) }))
    .with(next, toPoint({ ...to, in: minus(cd, d) }))
    .toSpliced(piece + 1, 0, toPoint({ at, in: minus(abc, at), out: minus(bcd, at) }));
}
