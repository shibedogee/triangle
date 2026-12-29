import type { Vec2 } from '../math.ts';
import { castRays, fillBetween } from './light-rays.ts';
import type { Edge } from './lighting.ts';
import { type MeshBuilder, packColor } from './quads.ts';

/** Divides the width of the light, so that a ray only looks at the edges in its way. */
const STRIPS = 128;
const BRIGHT = packColor(0xffffff, 1);

/**
 * An edge as the light sees it, which goes along `u`. `v` is across, and grows clockwise on screen
 * from the way that the light goes.
 */
interface SeenEdge {
  readonly u1: number;
  readonly v1: number;
  readonly u2: number;
  readonly v2: number;
  readonly depth: number;
}

/**
 * Builds light that goes the same way everywhere in a circle, up to where its shadows begin. Around
 * the center, which is 0, 0. All corners have the same place in the texture, which says where the
 * light comes from, as if it were at the edge of its glow. See `LightItem.distance`.
 */
export function buildDaylight(mesh: MeshBuilder, facing: number, center: Vec2, radius: number, edges: readonly Edge[]): void {
  const dx = Math.cos(facing);
  const dy = Math.sin(facing);
  const seen = seenEdges(edges, dx, dy, center, radius);
  const strips = sortIntoStrips(seen, radius);
  const rays = castRays([-radius, radius], [], seen.flatMap(({ v1, v2 }) => [v1, v2]), (v, beside) => reach(seen, strips[stripOf(beside, radius)]!, v, beside, radius));
  mesh.begin(null);
  mesh.reserve(3 * rays.length, 12 * rays.length);
  const add = (u: number, v: number): number =>
    mesh.vertex(u * dx - v * dy, u * dy + v * dx, 0.5 + dx / 2, 0.5 + dy / 2, BRIGHT);
  fillBetween(mesh, rays, ({ at }) => add(-radius, at), ({ at }, end) => add(end, at));
  mesh.end();
}

/** The edges that stop light in the circle, also those outside of it that are in its way. */
function seenEdges(edges: readonly Edge[], dx: number, dy: number, { x, y }: Vec2, radius: number): SeenEdge[] {
  const seen: SeenEdge[] = [];
  for (const { x1, y1, x2, y2, from, depth } of edges) {
    const v1 = (y1 - y) * dx - (x1 - x) * dy;
    const v2 = (y2 - y) * dx - (x2 - x) * dy;
    if (v1 === v2 || Math.max(v1, v2) <= -radius || Math.min(v1, v2) >= radius) continue;
    if (from !== 'both' && (from === 'inside') !== v2 > v1) continue;
    const u1 = (x1 - x) * dx + (y1 - y) * dy;
    const u2 = (x2 - x) * dx + (y2 - y) * dy;
    if (Math.min(u1, u2) + depth < radius) seen.push({ u1, v1, u2, v2, depth });
  }
  return seen;
}

const stripOf = (v: number, radius: number): number =>
  Math.min(Math.max(Math.floor((v / radius + 1) * (STRIPS / 2)), 0), STRIPS - 1);

/** For each part of the width, the numbers of the edges that are in it. */
function sortIntoStrips(edges: readonly SeenEdge[], radius: number): readonly number[][] {
  const strips = Array.from({ length: STRIPS }, (): number[] => []);
  edges.forEach(({ v1, v2 }, index) => {
    const last = stripOf(Math.max(v1, v2) + 1e-6, radius);
    for (let strip = stripOf(Math.min(v1, v2) - 1e-6, radius); strip <= last; strip++) strips[strip]!.push(index);
  });
  return strips;
}

/** Where the light at `v` ends, between the two ends of the circle, by what is in its way at `beside`. */
function reach(edges: readonly SeenEdge[], strip: readonly number[], v: number, beside: number, radius: number): number {
  let end = radius;
  let found: SeenEdge | null = null;
  const endOn = ({ u1, v1, u2, v2, depth }: SeenEdge, at: number): number => u1 + (u2 - u1) * Math.min(Math.max((at - v1) / (v2 - v1), 0), 1) + depth;
  for (const index of strip) {
    const edge = edges[index]!;
    const along = (beside - edge.v1) / (edge.v2 - edge.v1);
    if (along < -1e-9 || along > 1 + 1e-9) continue;
    const here = endOn(edge, beside);
    if (here < end) [end, found] = [here, edge];
  }
  return Math.max(Math.min(found === null ? end : endOn(found, v), radius), -radius);
}
