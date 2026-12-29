import type { MeshBuilder } from './quads.ts';

/** A direction in which light goes, and how far it gets on each side of it. The two differ where a shadow begins. */
export interface Ray {
  /** An angle, or for light that goes the same way everywhere, a place across it. */
  readonly at: number;
  readonly before: number;
  readonly after: number;
}

/** How far to the side of a corner to look for what is next to it. */
const BESIDE = 2e-4;
/** Corners that are nearer to each other are one. Between them there would be less than a graphics card can draw. */
const SAME = 1e-4;
/** Meters that make no difference. */
const TINY = 1e-4;

/**
 * Looks along the corners of what is in the way, and at some places without a corner. The first and last place
 * are the borders of the light. `reach` says how far light gets at a place, by what is seen at `beside`.
 */
export function castRays(borders: readonly [number, number], places: readonly number[], corners: readonly number[], reach: (at: number, beside: number) => number): Ray[] {
  const [first, last] = borders;
  const isCorner = new Map<number, boolean>([[first, true]]);
  const sorted = [...places.map((at) => ({ at, isCorner: false })), ...corners.map((at) => ({ at, isCorner: true }))]
    .filter(({ at }) => at > first + SAME && at < last - SAME)
    .sort((one, other) => one.at - other.at);
  let before = first;
  for (const each of sorted) {
    if (each.at - before >= SAME) before = each.at;
    if (each.isCorner || !isCorner.has(before)) isCorner.set(before, each.isCorner);
  }
  isCorner.set(last, true);
  return [...isCorner].map(([at, isAtCorner]) => {
    if (!isAtCorner) {
      const distance = reach(at, at);
      return { at, before: distance, after: distance };
    }
    const [one, other] = [reach(at, at - BESIDE), reach(at, at + BESIDE)];
    return Math.abs(one - other) < TINY ? { at, before: one, after: one } : { at, before: one, after: other };
  });
}

/** The corners of the light on one ray: where it ends on the darker side, and further on, which may be the same. */
interface Ends {
  readonly near: number;
  readonly before: number;
  readonly after: number;
}

/**
 * Fills the space between rays. `start` returns the corner where a ray begins, and `end` makes one at a distance.
 *
 * The triangles on both sides of a ray have exactly the same side there, down to where the first of them ends.
 * If they only overlapped or nearly touched, or if there were very thin ones between them, single pixels would
 * get light twice or not at all.
 */
export function fillBetween(mesh: MeshBuilder, rays: readonly Ray[], start: (ray: Ray) => number, end: (ray: Ray, distance: number) => number): void {
  let last: (Ends & { readonly from: number }) | null = null;
  for (const ray of rays) {
    const from = start(ray);
    const near = end(ray, Math.min(ray.before, ray.after));
    const next = {
      from, near,
      before: ray.before > ray.after ? end(ray, ray.before) : near,
      after: ray.after > ray.before ? end(ray, ray.after) : near,
    };
    if (last !== null) {
      mesh.triangle(last.from, last.near, near);
      if (last.from !== from) mesh.triangle(last.from, near, from);
      if (last.after !== last.near) mesh.triangle(last.near, last.after, next.before);
      if (next.before !== near) mesh.triangle(last.near, next.before, near);
    }
    last = next;
  }
}
