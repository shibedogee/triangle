import {
  booleanOpWithPolyTree,
  ClipType,
  EndType,
  FillRule,
  inflatePaths,
  JoinType,
  type Path64,
  type Paths64,
  type PolyPath64,
  PolyTree64,
  simplifyPaths,
  union,
} from 'clipper2-ts';
import earcut, { refine } from 'earcut';
import type { Vec2 } from '../math.ts';
import type { MeshShape } from './mesh-paths.ts';

/** What is in the way. All of it is in the same meters as the area. */
export interface Walls {
  /** Solid things. Each is made of outlines, of which those that go the other way are holes. */
  readonly areas: readonly (readonly (readonly Vec2[])[])[];
  /** Lines without an inside. */
  readonly lines: readonly { readonly points: readonly Vec2[]; readonly loop: boolean }[];
}

/** The work is done in whole millimeters, so that corners which should meet do meet. */
const PER_METER = 1000;
/** Half the thickness of a line. */
const THIN = 5;
/** How far a sharp corner may stick out, in clearances. The same as in Godot. */
const MITER = 2;

const toPath = (points: readonly Vec2[]): Path64 =>
  points.map(({ x, y }) => ({ x: Math.round(x * PER_METER), y: Math.round(y * PER_METER) }));

/** Makes convex polygons that cover the part of an area where nothing is nearer than `clearance`. */
export function bakeMesh(area: readonly Vec2[], { areas, lines }: Walls, clearance: number): MeshShape {
  const far = Math.round(clearance * PER_METER);
  // What sticks out by less than this only makes more corners.
  const fine = Math.min(far / 10, 10);
  const simple = (paths: Paths64): Paths64 => (fine >= 1 ? simplifyPaths(paths, fine) : paths);
  const grow = (paths: Paths64, by: number): Paths64 =>
    by === 0 ? paths : inflatePaths(paths, by, JoinType.Miter, EndType.Polygon, MITER);

  // Each by itself first: outlines that go in different directions would open each other otherwise.
  const solid = areas.flatMap((outlines) => union(outlines.map(toPath), FillRule.NonZero));
  const thin = lines.flatMap(({ points, loop }) =>
    inflatePaths([toPath(points)], Math.max(far, THIN), JoinType.Miter, loop ? EndType.Joined : EndType.Square, MITER));
  const blocked = simple(union([...grow(union(solid, FillRule.NonZero), far), ...thin], FillRule.NonZero));
  const ground = simple(grow(union([toPath(area)], FillRule.EvenOdd), -far));

  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Difference, ground, blocked, tree, FillRule.NonZero);
  const mesh = new Mesh();
  const visit = (parent: PolyPath64): void => {
    for (let index = 0; index < parent.count; index++) {
      const outer = parent.child(index);
      const holes = Array.from({ length: outer.count }, (_, at) => outer.child(at));
      mesh.fill([outer, ...holes].map(({ polygon }) => polygon!));
      // Inside of a hole there can be ground again.
      holes.forEach(visit);
    }
  };
  visit(tree);
  return mesh.shape();
}

/** Triangles that are joined to larger polygons as long as these stay convex. */
class Mesh {
  readonly #points: { readonly x: number; readonly y: number }[] = [];
  readonly #numbers = new Map<string, number>();
  readonly #polygons: number[][] = [];

  #numberOf(x: number, y: number): number {
    const key = `${x},${y}`;
    let number = this.#numbers.get(key);
    if (number === undefined) {
      number = this.#points.push({ x, y }) - 1;
      this.#numbers.set(key, number);
    }
    return number;
  }

  /** Above 0 if one turns right on screen at `b`, as at all corners of these polygons. */
  #turn(a: number, b: number, c: number): number {
    const [from, at, to] = [this.#points[a]!, this.#points[b]!, this.#points[c]!];
    return (at.x - from.x) * (to.y - at.y) - (at.y - from.y) * (to.x - at.x);
  }

  /** Adds an area with holes. */
  fill(outlines: readonly Path64[]): void {
    const coords = outlines.flatMap((outline) => outline.flatMap(({ x, y }) => [x, y]));
    const holes: number[] = [];
    let count = 0;
    for (const outline of outlines) {
      if (count > 0) holes.push(count);
      count += outline.length;
    }
    const corners = earcut(coords, holes);
    refine(corners, coords);
    const numbers = corners.map((corner) => this.#numberOf(coords[corner * 2]!, coords[corner * 2 + 1]!));
    const triangles: number[][] = [];
    for (let index = 0; index < numbers.length; index += 3) {
      const [a, b, c] = [numbers[index]!, numbers[index + 1]!, numbers[index + 2]!];
      const turn = this.#turn(a, b, c);
      if (turn !== 0) triangles.push(turn > 0 ? [a, b, c] : [a, c, b]);
    }
    this.#polygons.push(...this.#join(triangles));
  }

  #join(pieces: number[][]): number[][] {
    const sides = new Map<string, number>();
    pieces.forEach((piece, index) => piece.forEach((from, at) => sides.set(`${from} ${piece[(at + 1) % piece.length]}`, index)));
    const shared: { readonly a: number; readonly b: number; readonly one: number; readonly other: number; readonly length: number }[] = [];
    for (const [side, one] of sides) {
      const [a, b] = side.split(' ').map(Number) as [number, number];
      const other = a < b ? sides.get(`${b} ${a}`) : undefined;
      if (other === undefined) continue;
      const [from, to] = [this.#points[a]!, this.#points[b]!];
      shared.push({ a, b, one, other, length: Math.hypot(to.x - from.x, to.y - from.y) });
    }
    /** Which piece a piece has become a part of. */
    const into = pieces.map((_, index) => index);
    const find = (index: number): number => {
      let at = index;
      while (into[at] !== at) at = into[at] = into[into[at]!]!;
      return at;
    };
    const startingAt = (piece: readonly number[], corner: number): number[] => {
      const at = piece.indexOf(corner);
      return [...piece.slice(at), ...piece.slice(0, at)];
    };
    // The longest sides first, which leaves fewer narrow polygons.
    for (const { a, b, one, other } of shared.sort((x, y) => y.length - x.length)) {
      const [first, second] = [find(one), find(other)];
      // The side goes from a to b in the first one, and back in the second.
      const right = startingAt(pieces[first]!, b);
      const left = startingAt(pieces[second]!, a);
      if (this.#turn(right.at(-2)!, a, left[1]!) < 0 || this.#turn(left.at(-2)!, b, right[1]!) < 0) continue;
      pieces[first] = [...right, ...left.slice(1, -1)];
      into[second] = first;
    }
    return pieces.filter((_, index) => into[index] === index);
  }

  shape(): MeshShape {
    const used = new Map<number, number>();
    const polygons = this.#polygons.map((polygon) => polygon.map((number) => {
      if (!used.has(number)) used.set(number, used.size);
      return used.get(number)!;
    }));
    const points = [...used.keys()].map((number): [number, number] => [this.#points[number]!.x / PER_METER, this.#points[number]!.y / PER_METER]);
    return { points, polygons };
  }
}
