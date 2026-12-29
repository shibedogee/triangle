import { describe, expect, test } from 'vitest';
import type { Vec2 } from '../../src/math.ts';
import { createPhysicsWorld } from './real-physics.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { Navigation } from '../../src/runtime/navigation.ts';
import type { PathOptions } from '../../src/runtime/nav-map.ts';
import { Node2D } from '../../src/runtime/node.ts';
import { STEP, startTestGame } from './fakes.ts';

const tileset = { format: 1, image: 'tiles.png', grid: { width: 32, height: 32 }, tiles: { 0: { solid: true } } };

/** A map from a drawing, where # is a wall. */
async function startMap(drawing: string, nodes: NodeDef[] = [], shape: 'square' | 'isometric' | 'hexagonal' = 'square') {
  const lines = drawing.trim().split('\n').map((line) => line.trim());
  const width = lines[0]!.length;
  const cells = lines.flatMap((line) => [...line].map((letter) => (letter === '#' ? 1 : 2)));
  const map = { format: 1, tileset: 'a.tileset', shape, chunks: [{ column: 0, row: 0, width, cells }] };
  const result = await startTestGame({
    nodes: [{ name: 'Map', tilemap: { map: 'a.tilemap' } }, ...nodes],
    images: { 'tiles.png': [64, 32] },
    files: { 'a.tilemap': JSON.stringify(map), 'a.tileset': JSON.stringify(tileset) },
    platform: { createPhysicsWorld },
  });
  const { tilemap } = result.game.scene.find('Map')!;
  return { ...result, tilemap, grid: Navigation.fromTilemap(tilemap) };
}

const places = (path: readonly Vec2[] | null) => path?.map(({ x, y }) => [x, y].map((value) => Math.round(value * 100) / 100));

describe('a way through tiles', () => {
  const maze = `
    .......
    .#####.
    .#...#.
    .#.#.#.
    ...#...`;

  test('goes around walls and leaves out what is not needed', async () => {
    const { grid } = await startMap(maze);
    expect(places(grid.findPath(0.5, 0.5, 2.5, 2.5))).toEqual([[0.5, 0.5], [0.5, 4.5], [2.5, 4.5], [2.5, 2.5]]);
    const steps = grid.findPath(0.5, 0.5, 2.5, 2.5, { smooth: false });
    expect(steps).toHaveLength(9);
    expect(places(grid.findPath(0.2, 0.3, 0.7, 0.6))).toEqual([[0.2, 0.3], [0.7, 0.6]]);
  });

  test('can be straight or diagonal, but never through a corner', async () => {
    const { grid } = await startMap(`
      ...
      ...
      ...`);
    const count = (options: PathOptions) => grid.findPath(0.5, 0.5, 2.5, 2.5, { smooth: false, ...options })!.length;
    expect(count({})).toBe(3);
    expect(count({ diagonal: false })).toBe(5);
    expect(places(grid.findPath(0.5, 0.5, 2.5, 1.5))).toEqual([[0.5, 0.5], [2.5, 1.5]]);
    const corner = await startMap(`
      .#
      ..`);
    expect(places(corner.grid.findPath(0.5, 0.5, 1.5, 1.5))).toEqual([[0.5, 0.5], [0.5, 1.5], [1.5, 1.5]]);
  });

  test('follows changes, doors and slow places', async () => {
    const { grid, tilemap } = await startMap(`
      .#.
      .#.
      ...`);
    expect(grid.findPath(0.5, 0.5, 2.5, 0.5, { smooth: false })).toHaveLength(7);
    tilemap.set(1, 0, 1);
    expect(grid.isOpen(1.5, 0.5)).toBe(true);
    expect(places(grid.findPath(0.5, 0.5, 2.5, 0.5))).toEqual([[0.5, 0.5], [2.5, 0.5]]);
    grid.setCost(1.5, 0.5, 20);
    expect(grid.findPath(0.5, 0.5, 2.5, 0.5)!.length).toBeGreaterThan(2);
    grid.setCost(1.5, 0.5, 1);
    grid.setOpen(1.5, 0.5, false);
    expect(grid.isOpen(1.5, 0.5)).toBe(false);
    grid.refresh();
    expect(grid.findPath(0.5, 0.5, 2.5, 0.5, { smooth: false })).toHaveLength(7);
  });

  test('may not exist, and can then end as near as possible', async () => {
    const { grid } = await startMap(`
      ..#.
      ..#.`);
    expect(grid.findPath(0.5, 0.5, 3.5, 0.5)).toBeNull();
    expect(places(grid.findPath(0.5, 0.5, 3.5, 0.5, { nearest: true }))).toEqual([[0.5, 0.5], [1.5, 0.5]]);
    expect(grid.findPath(0.5, 0.5, 2.5, 0.5)).toBeNull();
    expect(grid.findPath(0.5, 0.5, 99, 0.5)).toBeNull();
    // From inside of a wall it goes out first.
    expect(places(grid.findPath(2.4, 0.5, 0.5, 0.5))).toEqual([[2.4, 0.5], [1.5, 0.5], [0.5, 0.5]]);
  });

  test('works on isometric and hexagonal maps', async () => {
    for (const shape of ['isometric', 'hexagonal'] as const) {
      const { grid, tilemap } = await startMap(maze, [], shape);
      const from = tilemap.centerOf(0, 0);
      const to = tilemap.centerOf(2, 2);
      const path = grid.findPath(from.x, from.y, to.x, to.y)!;
      expect(path.at(-1)).toEqual(to);
      for (const { x, y } of path) {
        const { column, row } = tilemap.cellAt(x, y);
        expect(tilemap.get(column, row)?.solid).toBe(false);
      }
    }
  });
});

describe('shared ways through tiles', () => {
  const map = `
    .....
    .###.
    .....
    ####.
    .....`;

  test('are as short as those found one by one', async () => {
    const { grid } = await startMap(map);
    const routes = grid.routesTo(0.5, 4.5);
    for (const [x, y] of [[0.5, 0.5], [4.5, 0.5], [0.5, 2.5], [2.5, 0.5], [0.3, 4.2]] as const) {
      expect(places(routes.pathFrom(x, y))).toEqual(places(grid.findPath(x, y, 0.5, 4.5)));
    }
    expect(routes.distanceFrom(4.5, 4.5)).toBeCloseTo(4);
    expect(routes.distanceFrom(4.5, 2.5)).toBeCloseTo(6);
  });

  test('lead to the nearest of several goals, and follow doors and moving goals', async () => {
    const { grid } = await startMap(map);
    const routes = grid.routesTo(0.5, 4.5);
    grid.setOpen(4.5, 3.5, false);
    expect([routes.pathFrom(0.5, 0.5), routes.distanceFrom(0.5, 0.5)]).toEqual([null, Infinity]);
    routes.goals = [{ x: 0.5, y: 4.5 }, { x: 4.5, y: 0.5 }];
    expect(places(routes.pathFrom(3.5, 0.5))).toEqual([[3.5, 0.5], [4.5, 0.5]]);
    expect(routes.pathFrom(3.5, 4.5)!.at(-1)).toEqual({ x: 0.5, y: 4.5 });
    // A goal in a wall leads to the open cell beside it.
    routes.goals = [[0.5, 3.5]];
    expect(routes.pathFrom(3.5, 2.5)!.at(-1)).toEqual({ x: 0.5, y: 2.5 });
  });

  test('go around slow places, and straight or diagonally as asked', async () => {
    const { grid } = await startMap(`
      .....
      .....
      .....`);
    const routes = grid.routesTo(4.5, 1.5, { diagonal: false, smooth: false });
    expect(routes.pathFrom(0.5, 0.5)).toHaveLength(6);
    grid.setCost(2.5, 1.5, 10);
    grid.setCost(2.5, 0.5, 10);
    expect(places(routes.pathFrom(0.5, 1.5))).toContainEqual([2.5, 2.5]);
  });
});

describe('line of sight through tiles', () => {
  const map = `
    ......
    ..#...
    ......
    ...#..
    ....#.`;

  test('ends at closed cells, and is the same in both directions', async () => {
    const { grid } = await startMap(map);
    const sees = (...line: [number, number, number, number]) => {
      const [ax, ay, bx, by] = line;
      const there = grid.canSee(ax, ay, bx, by);
      expect(grid.canSee(bx, by, ax, ay)).toBe(there);
      return there;
    };
    expect(sees(0.5, 0.5, 5.5, 0.5)).toBe(true);
    expect(sees(0.5, 1.5, 5.5, 1.5)).toBe(false);
    expect(sees(0.5, 1.5, 4.5, 2.5)).toBe(sees(4.5, 2.5, 0.5, 1.5));
    // Along the corner of one wall, but not between two that touch.
    expect(sees(1.5, 1.5, 2.5, 2.5)).toBe(true);
    expect(sees(3.5, 4.5, 4.5, 3.5)).toBe(false);
    // The wall itself can be seen from beside it, and nothing outside of the map.
    expect(sees(0.5, 1.5, 2.5, 1.5)).toBe(true);
    expect(sees(0.5, 0.5, 0.5, -3.5)).toBe(false);
    for (let i = 0; i < 200; i++) sees(...(Array.from({ length: 4 }, (_, at) => Math.random() * (at % 2 === 0 ? 6 : 5)) as [number, number, number, number]));
  });

  test('gives the cells of a line, one step at a time', async () => {
    const { grid } = await startMap(map);
    expect(places(grid.lineOfCells(0.2, 0.9, 5.7, 2.1))).toEqual([[0.5, 0.5], [1.5, 0.5], [2.5, 1.5], [3.5, 1.5], [4.5, 2.5], [5.5, 2.5]]);
    expect(places(grid.lineOfCells(1.2, 1.2, 1.4, 1.4))).toEqual([[1.5, 1.5]]);
    const hexagons = await startMap(map, [], 'hexagonal');
    const [from, to] = [hexagons.tilemap.centerOf(0, 0), hexagons.tilemap.centerOf(3, 4)];
    const line = hexagons.grid.lineOfCells(from.x, from.y, to.x, to.y);
    expect([line[0], line.at(-1)]).toEqual([from, to]);
    // Each cell touches the one before.
    for (let i = 1; i < line.length; i++) expect(Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.y - line[i - 1]!.y)).toBeLessThan(1.2);
  });
});

test('a map of a million cells is searched in a fraction of a second', async () => {
  await startTestGame({ nodes: [], platform: { createPhysicsWorld } });
  const grid = Navigation.createGrid({ area: { x: 0, y: 0, width: 1000, height: 1000 }, cellSize: 1 });
  for (let y = 0; y < 990; y++) grid.setOpen(500.5, y + 0.5, false);
  grid.findPath(1, 1, 2, 2);
  const start = performance.now();
  expect(grid.findPath(1, 1, 999, 1)!.length).toBeGreaterThan(2);
  expect(performance.now() - start).toBeLessThan(2000);
  const near = performance.now();
  for (let i = 0; i < 100; i++) grid.findPath(1, 1, 20, 15);
  // Most of this would go into making lists of a million numbers.
  expect(performance.now() - near).toBeLessThan(200);
});

test('a grid made from bodies keeps its distance from walls', async () => {
  const wall: NodeDef = { name: 'Wall', position: [5, 2], body: { type: 'static', shapes: [{ kind: 'box', width: 1, height: 4 }] } };
  const ball: NodeDef = { name: 'Ball', position: [2, 2], body: { shapes: [{ kind: 'circle', radius: 1 }] } };
  await startTestGame({ nodes: [wall, ball], platform: { createPhysicsWorld } });
  const area = { x: 0, y: 0, width: 10, height: 8 };
  const grid = Navigation.createGrid({ area, cellSize: 0.5 });
  expect([grid.isOpen(5, 2), grid.isOpen(2, 2), grid.isOpen(4.2, 2), grid.isOpen(-1, 0)]).toEqual([false, true, true, false]);
  const path = grid.findPath(1, 1, 9, 1)!;
  expect(Math.max(...path.map(({ y }) => y))).toBeCloseTo(4.25);
  const wide = Navigation.createGrid({ area, cellSize: 0.5, clearance: 1 });
  expect(wide.isOpen(4.2, 2)).toBe(false);
  expect(Math.max(...wide.findPath(1, 1, 9, 1)!.map(({ y }) => y))).toBeCloseTo(5.25);
  expect(() => Navigation.createGrid({ area, cellSize: 0 })).toThrow('needs an area and a cellSize above 0');
});

describe('an agent', () => {
  const map = `
    .....
    .###.
    .....`;

  test('walks to a place and tells when it is there', async () => {
    const { game, grid } = await startMap(map, [{ name: 'Guard', position: [0.5, 1.5], agent: { speed: 6 } }]);
    const guard = game.scene.find('Guard')!;
    guard.agent.grid = grid;
    let arrived = 0;
    guard.agent.onArrive(() => (arrived += 1));
    const answers: boolean[] = [];
    void guard.agent.goTo(4.5, 1.5).then((answer) => answers.push(answer));
    expect(guard.agent.moving).toBe(true);
    let farthest = 0;
    for (let i = 0; i < 90 && guard.agent.moving; i++) {
      game.advance(STEP);
      farthest = Math.max(farthest, Math.abs(guard.position.y - 1.5));
    }
    await Promise.resolve();
    expect(guard.position.x).toBeCloseTo(4.5, 0);
    expect(farthest).toBeCloseTo(1, 1);
    expect([arrived, answers]).toEqual([1, [true]]);
    expect(await guard.agent.goTo(2.5, 1.5)).toBe(false);
    const sent = guard.agent.goTo(0.5, 0.5);
    guard.agent.stop();
    expect(await sent).toBe(false);
  });

  test('chases a node with its body', async () => {
    const { game } = await startMap(map, [
      { name: 'Dog', agent: { speed: 4, arriveDistance: 0.5 }, body: { gravityScale: 0, shapes: [{ kind: 'circle', radius: 0.2 }] } },
      { name: 'Cat', position: [4, 0] },
    ]);
    const [dog, cat] = [game.scene.find('Dog')!, game.scene.find('Cat')!];
    dog.agent.chase(cat);
    for (let i = 0; i < 90; i++) game.advance(STEP);
    expect(dog.position.x).toBeCloseTo(3.5, 0);
    cat.position.set(0, 0);
    for (let i = 0; i < 90; i++) game.advance(STEP);
    expect(dog.position.x).toBeLessThan(0.8);
    cat.destroy();
    for (let i = 0; i < 30; i++) game.advance(STEP);
    expect(dog.agent.moving).toBe(false);
    expect(dog.body.velocity.x).toBeCloseTo(0);
  });
});

test('a mover walks on the ground and is drawn between two steps', async () => {
  class Hero extends Node2D {
    readonly speed = { x: 0, y: 0 };
    override onFixedUpdate(dt: number): void {
      this.speed.y += 20 * dt;
      this.mover.move(this.speed, dt);
    }
  }
  const { game, renderer } = await startTestGame({
    scripts: { 'hero.ts': Hero },
    nodes: [
      { name: 'Ground', position: [0, 3], body: { type: 'static', shapes: [{ kind: 'box', width: 20, height: 1 }] } },
      { name: 'Hero', position: [0, 1], mover: { radius: 0.3, height: 1 }, sprite: { texture: 'a.png' }, script: { file: 'hero.ts' } },
    ],
    images: { 'a.png': [32, 32] },
    platform: { createPhysicsWorld },
  });
  const hero = game.scene.find<Hero>('Hero')!;
  game.advance(STEP);
  const { y } = hero.position;
  // Half a step later it is drawn half way.
  game.advance(STEP * 1.5);
  const next = hero.position.y;
  expect(renderer.lastFrame.sprites[0]!.ty).toBeCloseTo((y + next) / 2, 5);
  for (let i = 0; i < 60; i++) game.advance(STEP);
  expect(hero.position.y).toBeCloseTo(2, 1);
  expect(hero.mover.grounded).toBe(true);
  expect(hero.mover.ground?.name).toBe('Ground');
  // Moved by something else, it is drawn there at once.
  hero.position.x = 5;
  game.advance(STEP * 0.1);
  expect(renderer.lastFrame.sprites[0]!.tx).toBe(5);
});
