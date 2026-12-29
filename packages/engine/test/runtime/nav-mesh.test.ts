import { describe, expect, test } from 'vitest';
import type { Vec2 } from '../../src/math.ts';
import { bakeMesh, type Walls } from '../../src/runtime/bake-mesh.ts';
import { MeshPaths, type MeshShape } from '../../src/runtime/mesh-paths.ts';

const box = (x: number, y: number, width: number, height: number): Vec2[] => [
  { x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height },
];
const walls = (...areas: Vec2[][]): Walls => ({ areas: areas.map((area) => [area]), lines: [] });
const places = (path: readonly Vec2[] | null) => path?.map(({ x, y }) => [x, y].map((value) => Math.round(value * 100) / 100 + 0));
const lengthOf = (path: readonly Vec2[]) => path.slice(1).reduce((sum, { x, y }, index) => sum + Math.hypot(x - path[index]!.x, y - path[index]!.y), 0);
const areaOf = ({ points, polygons }: MeshShape) => polygons.reduce((sum, polygon) => sum + polygon.reduce((part, at, index) => {
  const [[ax, ay], [bx, by]] = [points[at]!, points[polygon[(index + 1) % polygon.length]!]!];
  return part + (ax * by - bx * ay) / 2;
}, 0), 0);

describe('baking', () => {
  test('leaves out what is in the way, and keeps a distance from it', () => {
    const open = bakeMesh(box(0, 0, 10, 8), walls(), 0);
    expect(open.polygons).toHaveLength(1);
    expect(areaOf(open)).toBeCloseTo(80);
    expect(areaOf(bakeMesh(box(0, 0, 10, 8), walls(box(4, 2, 2, 4)), 0))).toBeCloseTo(72);
    // 0.5 m less on each side, and 0.5 m more around the wall.
    expect(areaOf(bakeMesh(box(0, 0, 10, 8), walls(box(4, 2, 2, 4)), 0.5))).toBeCloseTo(9 * 7 - 3 * 5);
  });

  test('does not mind in which direction outlines go, or that walls lie over each other', () => {
    const around = [...box(5, 1, 2, 2)].reverse();
    const mesh = bakeMesh([...box(0, 0, 10, 4)].reverse(), walls(box(4, 1, 2, 2), around, box(4, 1, 2, 2)), 0);
    expect(areaOf(mesh)).toBeCloseTo(40 - 6);
  });

  test('keeps the inside of a ring open, and that of a thin line', () => {
    const ring: Walls = { areas: [[box(2, 2, 6, 6), [...box(3, 3, 4, 4)].reverse()]], lines: [] };
    expect(areaOf(bakeMesh(box(0, 0, 10, 10), ring, 0))).toBeCloseTo(100 - 36 + 16);
    const fence: Walls = { areas: [], lines: [{ points: box(2, 2, 6, 6), loop: true }] };
    const mesh = new MeshPaths(bakeMesh(box(0, 0, 10, 10), fence, 0));
    expect([mesh.contains(5, 5), mesh.contains(1, 1)]).toEqual([true, true]);
    expect(mesh.findPath({ x: 5, y: 5 }, { x: 1, y: 1 })).toBeNull();
  });

  test('gives convex polygons that share their sides, as few as it can', () => {
    const mesh = bakeMesh(box(0, 0, 20, 20), walls(box(4, 4, 3, 3), box(12, 5, 3, 3), box(8, 13, 3, 3)), 0.25);
    expect(mesh.polygons.length).toBeLessThan(14);
    for (const polygon of mesh.polygons) {
      polygon.forEach((at, index) => {
        const [[ax, ay], [bx, by], [cx, cy]] = [mesh.points[at]!, mesh.points[polygon[(index + 1) % polygon.length]!]!, mesh.points[polygon[(index + 2) % polygon.length]!]!];
        expect((bx - ax) * (cy - by) - (by - ay) * (cx - bx)).toBeGreaterThanOrEqual(-1e-9);
      });
    }
  });

  test('can come out empty', () => {
    const mesh = bakeMesh(box(0, 0, 1, 1), walls(box(-1, -1, 4, 4)), 0);
    expect(mesh).toEqual({ points: [], polygons: [] });
    expect(new MeshPaths(mesh).findPath({ x: 0, y: 0 }, { x: 1, y: 1 })).toBeNull();
    expect(new MeshPaths(mesh).waysTo([{ x: 0, y: 0 }]).pathFrom(0, 0)).toBeNull();
  });
});

describe('ways over a mesh', () => {
  const room = () => new MeshPaths(bakeMesh(box(0, 0, 10, 8), walls(box(4, 0, 2, 6)), 0.5));

  test('are straight, and bend only at corners', () => {
    const mesh = room();
    expect(places(mesh.findPath({ x: 1, y: 1 }, { x: 3, y: 5 }))).toEqual([[1, 1], [3, 5]]);
    expect(places(mesh.findPath({ x: 1, y: 1 }, { x: 9, y: 1 }))).toEqual([[1, 1], [3.5, 6.5], [6.5, 6.5], [9, 1]]);
    expect(places(mesh.findPath({ x: 1, y: 1 }, { x: 1, y: 1 }))).toEqual([[1, 1], [1, 1]]);
  });

  test('lead out of walls, and up to them', () => {
    const mesh = room();
    expect(places(mesh.findPath({ x: 0.1, y: 1 }, { x: 0.1, y: 7 }, { reach: 0.5 }))).toEqual([[0.1, 1], [0.5, 1], [0.5, 7]]);
    expect(places(mesh.findPath({ x: 1, y: 1 }, { x: 3.8, y: 1 }, { reach: 0.5 }))).toEqual([[1, 1], [3.5, 1]]);
    expect(mesh.findPath({ x: 1, y: 1 }, { x: 5, y: 1 }, { reach: 0.5 })).toBeNull();
    expect(places(mesh.findPath({ x: 1, y: 1 }, { x: 4.9, y: 1 }, { nearest: true }))).toEqual([[1, 1], [3.5, 1]]);
  });

  test('go only as near as possible if a wall is all around', () => {
    const fence: Walls = { areas: [], lines: [{ points: box(5, 2, 4, 4), loop: true }] };
    const mesh = new MeshPaths(bakeMesh(box(0, 0, 10, 8), fence, 0.2));
    expect(mesh.findPath({ x: 1, y: 4 }, { x: 7, y: 4 })).toBeNull();
    const path = places(mesh.findPath({ x: 1, y: 4 }, { x: 6.5, y: 4 }, { nearest: true }))!;
    expect(path).toEqual([[1, 4], [4.8, 4]]);
  });

  test('do not squeeze through where two walls touch', () => {
    const mesh = new MeshPaths(bakeMesh(box(0, 0, 4, 4), walls(box(0, 0, 2, 2), box(2, 2, 2, 2)), 0));
    expect(mesh.findPath({ x: 1, y: 3 }, { x: 3, y: 1 })).toBeNull();
    const open = new MeshPaths(bakeMesh(box(0, 0, 6, 6), walls(box(1, 1, 2, 2), box(3, 3, 2, 2)), 0));
    const path = open.findPath({ x: 2, y: 4 }, { x: 4, y: 2 })!;
    expect(lengthOf(path)).toBeGreaterThan(6);
  });

  test('are shared by a crowd, to the nearest of several goals', () => {
    const mesh = room();
    const ways = mesh.waysTo([{ x: 9, y: 1 }]);
    expect(places(ways.pathFrom(1, 1))).toEqual(places(mesh.findPath({ x: 1, y: 1 }, { x: 9, y: 1 })));
    expect(ways.distanceFrom(1, 1)).toBeCloseTo(lengthOf(ways.pathFrom(1, 1)!));
    expect(ways.distanceFrom(9, 4)).toBeCloseTo(3);
    const two = mesh.waysTo([{ x: 9, y: 1 }, { x: 1, y: 7 }]);
    expect(places(two.pathFrom(1, 1))).toEqual([[1, 1], [1, 7]]);
    expect(places(two.pathFrom(8, 2))).toEqual([[8, 2], [9, 1]]);
  });
});

describe('on random maps', () => {
  /** Always the same numbers for a seed. */
  const randomFrom = (seed: number) => {
    let state = seed;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
  };
  const cross = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  /** Whether a line goes through the inside of a convex polygon. */
  const goesThrough = (from: Vec2, to: Vec2, polygon: readonly Vec2[]) => {
    let [start, end] = [0, 1];
    for (let i = 0; i < polygon.length; i++) {
      const [a, b] = [polygon[i]!, polygon[(i + 1) % polygon.length]!];
      const [one, other] = [cross(a, b, from), cross(a, b, to)];
      if (one <= 2e-3 && other <= 2e-3) return false;
      if (one < 0) start = Math.max(start, one / (one - other));
      else if (other < 0) end = Math.min(end, one / (one - other));
    }
    return end - start > 1e-3;
  };

  test('ways are as short as those over all corners that see each other', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const random = randomFrom(seed);
      const pieces = Array.from({ length: 3 + Math.floor(random() * 10) }, () => {
        const [x, y, size] = [1 + random() * 16, 1 + random() * 16, 0.5 + random() * 2];
        const turn = random() * 7;
        const corners = 3 + Math.floor(random() * 4);
        return Array.from({ length: corners }, (_, at): Vec2 => ({
          x: Math.round((x + size * Math.cos(turn + (at * 2 * Math.PI) / corners)) * 1000) / 1000,
          y: Math.round((y + size * Math.sin(turn + (at * 2 * Math.PI) / corners)) * 1000) / 1000,
        }));
      });
      const mesh = new MeshPaths(bakeMesh(box(0, 0, 18, 18), walls(...pieces), 0));
      const free = ({ x, y }: Vec2) => x >= 0 && y >= 0 && x <= 18 && y <= 18;
      const isOpen = (at: Vec2) => pieces.every((piece) => piece.some((a, i) => cross(a, piece[(i + 1) % piece.length]!, at) < 1e-3));
      const ends: Vec2[] = [];
      while (ends.length < 4) {
        const at = { x: random() * 18, y: random() * 18 };
        if (isOpen(at)) ends.push(at);
      }
      // Every corner of every wall, and all straight lines between them.
      const [from, to] = [ends[0]!, ends[1]!];
      const nodes = [from, to, ...pieces.flat().filter((at) => free(at) && isOpen(at))];
      const costs = nodes.map((_, index) => (index === 0 ? 0 : Infinity));
      const done = new Set<number>();
      for (;;) {
        let at = -1;
        costs.forEach((cost, index) => { if (!done.has(index) && cost < (at < 0 ? Infinity : costs[at]!)) at = index; });
        if (at < 0) break;
        done.add(at);
        nodes.forEach((node, index) => {
          const cost = costs[at]! + Math.hypot(node.x - nodes[at]!.x, node.y - nodes[at]!.y);
          if (cost < costs[index]! && !pieces.some((piece) => goesThrough(nodes[at]!, node, piece))) costs[index] = cost;
        });
      }
      const path = mesh.findPath(from, to);
      if (costs[1] === Infinity) expect(path, `seed ${seed}`).toBeNull();
      else {
        expect(path, `seed ${seed}`).not.toBeNull();
        expect(lengthOf(path!), `seed ${seed}`).toBeCloseTo(costs[1]!, 1);
        for (let i = 1; i < path!.length; i++) expect(pieces.some((piece) => goesThrough(path![i - 1]!, path![i]!, piece)), `seed ${seed}`).toBe(false);
        expect(mesh.waysTo([to]).distanceFrom(from.x, from.y), `seed ${seed}`).toBeCloseTo(lengthOf(path!), 5);
      }
    }
  });

  test('a large level is baked and searched quickly', () => {
    const random = randomFrom(7);
    const pieces = Array.from({ length: 1000 }, () => box(random() * 198, random() * 198, 0.5 + random() * 3, 0.5 + random() * 3));
    let start = performance.now();
    const shape = bakeMesh(box(0, 0, 200, 200), walls(...pieces), 0.3);
    const baking = performance.now() - start;
    const mesh = new MeshPaths(shape);
    start = performance.now();
    const ways = mesh.waysTo([{ x: 199, y: 199 }]);
    ways.distanceFrom(1, 1);
    const routes = performance.now() - start;
    start = performance.now();
    let found = 0;
    for (let i = 0; i < 1000; i++) if (ways.pathFrom(random() * 200, random() * 200) !== null) found += 1;
    const crowd = performance.now() - start;
    start = performance.now();
    for (let i = 0; i < 100; i++) mesh.findPath({ x: random() * 200, y: random() * 200 }, { x: random() * 200, y: random() * 200 });
    const paths = performance.now() - start;
    console.info(`${shape.polygons.length} polygons, bake ${baking.toFixed(0)} ms, routes ${routes.toFixed(0)} ms, 1000 of a crowd ${crowd.toFixed(0)} ms, 100 paths ${paths.toFixed(0)} ms`);
    expect(found).toBeGreaterThan(900);
    expect(baking).toBeLessThan(3000);
    expect(routes + crowd + paths).toBeLessThan(6000);
  });
});
