/** Outlines: closed lines around an area, given by their corners in order, in either direction. */
import earcut from 'earcut';

type Pair = readonly [x: number, y: number];
export type Outline = readonly Pair[];

/** Box2D takes polygons with up to so many corners. */
export const MOST_CORNERS = 8;

/** What is inside. Negative if the corners go counterclockwise on screen. */
export function signedArea(outline: Outline): number {
  let sum = 0;
  for (let i = 0; i < outline.length; i++) {
    const [ax, ay] = outline[i]!;
    const [bx, by] = outline[(i + 1) % outline.length]!;
    sum += ax * by - bx * ay;
  }
  return sum / 2;
}

/** On which side of the line from a to b the point c is, times twice the area between them. */
const turn = ([ax, ay]: Pair, [bx, by]: Pair, [cx, cy]: Pair): number => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** Whether the line from a to b crosses that from c to d. One that only touches the other doesn't. */
const doCross = (a: Pair, b: Pair, c: Pair, d: Pair): boolean => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;

/** The numbers of two sides that cross each other, each named by its first corner. Null if none do. */
export function crossingOf(outline: Outline): readonly [one: number, other: number] | null {
  const count = outline.length;
  for (let i = 0; i < count; i++) {
    for (let j = i + 2; j < count; j++) {
      if (doCross(outline[i]!, outline[(i + 1) % count]!, outline[j]!, outline[(j + 1) % count]!)) return [i, j];
    }
  }
  return null;
}

/** Whether a side of one outline crosses a side of another one. */
export const isCrossing = (one: Outline, other: Outline): boolean =>
  one.some((a, i) => other.some((c, j) => doCross(a, one[(i + 1) % one.length]!, c, other[(j + 1) % other.length]!)));

/** Whether triangles cover an outline once. They don't if it crosses itself at a corner. */
const isWhole = (outline: Outline, triangles: readonly number[]): boolean => {
  const area = Math.abs(signedArea(outline));
  let covered = 0;
  for (let i = 0; i < triangles.length; i += 3) covered += Math.abs(turn(outline[triangles[i]!]!, outline[triangles[i + 1]!]!, outline[triangles[i + 2]!]!)) / 2;
  return Math.abs(covered - area) <= area * 0.001;
};

/**
 * Cuts an area into convex pieces that Box2D takes. All cuts go from corner to corner, so that nothing
 * gets stuck at one while it slides along a side. Null if the line crosses itself.
 */
export function splitConvex(outline: Outline): Outline[] | null {
  const triangles = earcut(outline.flat());
  if (crossingOf(outline) !== null || !isWhole(outline, triangles)) return null;
  const isConvex = (piece: readonly number[]): boolean =>
    piece.length <= MOST_CORNERS &&
    piece.every((_, i) => {
      const [a, b, c] = [piece.at(i - 2)!, piece.at(i - 1)!, piece[i]!].map((corner) => outline[corner]!) as [Pair, Pair, Pair];
      // A dent this small is filled by Box2D.
      return turn(a, b, c) >= -1e-7;
    });
  return merge(outline, triangles, isConvex);
}

/** Cuts an area with holes into as few outlines without holes as is easy. */
export function cutHoles(outline: Outline, holes: readonly Outline[]): Outline[] {
  if (holes.length === 0) return [outline];
  const corners = [outline, ...holes].flat();
  const starts = holes.map((_, i) => holes.slice(0, i).reduce((sum, { length }) => sum + length, outline.length));
  return merge(corners, earcut(corners.flat(), starts), (piece) => new Set(piece).size === piece.length);
}

/** Joins triangles over the sides that they share, the longest first, as long as the result `fits`. */
function merge(corners: Outline, triangles: readonly number[], fits: (piece: readonly number[]) => boolean): Outline[] {
  const pieces = new Set<number[]>();
  const pieceAt = new Map<string, number[]>();
  const put = (piece: number[]): void => {
    pieces.add(piece);
    piece.forEach((from, i) => pieceAt.set(`${from} ${piece[(i + 1) % piece.length]}`, piece));
  };
  const cuts: { readonly from: number; readonly to: number; readonly length: number }[] = [];
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!];
    const piece = turn(corners[a]!, corners[b]!, corners[c]!) < 0 ? [a, c, b] : [a, b, c];
    piece.forEach((from, at) => {
      const to = piece[(at + 1) % 3]!;
      const [[x, y], [toX, toY]] = [corners[from]!, corners[to]!];
      if (pieceAt.has(`${to} ${from}`)) cuts.push({ from, to, length: Math.hypot(toX - x, toY - y) });
    });
    put(piece);
  }
  for (const { from, to } of cuts.sort((one, other) => other.length - one.length)) {
    const [one, other] = [pieceAt.get(`${from} ${to}`)!, pieceAt.get(`${to} ${from}`)!];
    if (one === other) continue;
    /** All of a piece from one corner on, without the last one. */
    const around = (piece: readonly number[], start: number): number[] => {
      const at = piece.indexOf(start);
      return [...piece.slice(at), ...piece.slice(0, at)].slice(0, -1);
    };
    const both = [...around(one, to), ...around(other, from)];
    if (!fits(both)) continue;
    pieces.delete(one);
    pieces.delete(other);
    put(both);
  }
  return [...pieces].map((piece) => piece.map((corner) => corners[corner]!));
}
