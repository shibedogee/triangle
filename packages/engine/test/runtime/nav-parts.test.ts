import { describe, expect, test } from 'vitest';
import type { Vec2 } from '../../src/math.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { Navigation } from '../../src/runtime/navigation.ts';
import { createPhysicsWorld } from './real-physics.ts';
import { STEP, startTestGame } from './fakes.ts';

const places = (path: readonly Vec2[] | null) => path?.map(({ x, y }) => [x, y].map((value) => Math.round(value * 100) / 100 + 0));
const wall = (name: string, x: number, y: number, width: number, height: number, more: Partial<NodeDef> = {}): NodeDef => ({
  name, position: [x, y], body: { type: 'static', shapes: [{ kind: 'box', width, height }] }, ...more,
});
const ground = (more: object = {}): NodeDef => ({ name: 'Ground', navmesh: { area: [[0, 0], [10, 0], [10, 8], [0, 8]], clearance: 0.5, ...more } });

async function start(...nodes: NodeDef[]) {
  const { game } = await startTestGame({ nodes, platform: { createPhysicsWorld } });
  const find = (name: string) => game.scene.find(name)!;
  const run = (seconds: number, until: () => boolean = () => false) => {
    let steps = 0;
    for (; steps < seconds * 60 && !until(); steps++) game.advance(STEP);
    return steps / 60;
  };
  return { game, find, run };
}

describe('a navigation mesh', () => {
  test('is baked from the static bodies of the scene when it is first used', async () => {
    const { find } = await start(
      ground(), wall('Wall', 5, 3, 2, 6),
      { name: 'Crate', position: [2, 5], body: { shapes: [{ kind: 'box', width: 1, height: 1 }] } },
      { name: 'Zone', position: [2, 5], body: { type: 'static', shapes: [{ kind: 'box', width: 1, height: 1, trigger: true }] } },
    );
    const { navmesh } = find('Ground');
    expect(places(navmesh.findPath(1, 1, 9, 1))).toEqual([[1, 1], [3.5, 6.5], [6.5, 6.5], [9, 1]]);
    expect([navmesh.isOpen(2, 5), navmesh.isOpen(5, 3), navmesh.isOpen(3.7, 3)]).toEqual([true, false, false]);
    // A place beside the wall, nearer than the clearance, is reached as far as one gets.
    expect(places(navmesh.findPath(1, 1, 3.9, 1))).toEqual([[1, 1], [3.5, 1]]);
    expect(navmesh.findPath(1, 1, 5, 1)).toBeNull();
    expect(places(navmesh.findPath(1, 1, 4.8, 1, { nearest: true }))).toEqual([[1, 1], [3.5, 1]]);
    expect(navmesh.nearest(3.8, 2)).toEqual({ x: 3.5, y: 2 });
    for (let i = 0; i < 50; i++) {
      const { x, y } = navmesh.randomPlace()!;
      expect(navmesh.isOpen(x, y)).toBe(true);
    }
  });

  test('is used as it was baked, until it is baked again', async () => {
    const baked = { points: [[1, 1], [9, 1], [9, 7], [1, 7]], polygons: [[0, 1, 2, 3]] };
    const { find } = await start(ground({ baked }), wall('Wall', 5, 3, 2, 6));
    const { navmesh } = find('Ground');
    expect(navmesh.polygons).toHaveLength(1);
    const before = navmesh.changes;
    const routes = navmesh.routesTo(8, 2);
    expect(places(routes.pathFrom(2, 2))).toEqual([[2, 2], [8, 2]]);
    navmesh.bake();
    expect(navmesh.changes).not.toBe(before);
    expect(places(routes.pathFrom(2, 2))).toEqual([[2, 2], [3.5, 6.5], [6.5, 6.5], [8, 2]]);
    expect(routes.distanceFrom(8, 4)).toBeCloseTo(2);
    // A body that is switched off is in nobody's way.
    find('Wall').body.enabled = false;
    navmesh.bake();
    expect(places(navmesh.findPath(1, 1, 9, 1))).toEqual([[1, 1], [9, 1]]);
    find('Wall').body.enabled = true;
    find('Wall').destroy();
    navmesh.clearance = 0;
    navmesh.bake();
    expect(places(navmesh.findPath(0, 0, 10, 8))).toEqual([[0, 0], [10, 8]]);
  });

  test('is made in the axes of its node, wherever that is', async () => {
    const node: NodeDef = { ...ground(), position: [100, 50], scale: [2, 2], rotation: Math.PI / 2 };
    const { find } = await start(node, wall('Wall', 94, 60, 12, 4));
    const { navmesh } = find('Ground');
    // The area goes from 84 to 100 and from 50 to 70 in the world.
    expect([navmesh.isOpen(86, 52), navmesh.isOpen(94, 60), navmesh.isOpen(102, 52), navmesh.isOpen(99.8, 52)]).toEqual([true, false, false, false]);
    expect(places(navmesh.findPath(99, 52, 99, 68))).toEqual([[99, 52], [87.5, 57.5], [87.5, 62.5], [99, 68]]);
    expect(navmesh.routesTo(99, 55).distanceFrom(99, 52)).toBeCloseTo(3);
  });

  test('knows which bodies count, turned ones and tile maps too', async () => {
    const tilemap: NodeDef = { name: 'Map', position: [4, 0], tilemap: { map: 'a.tilemap', category: 'Rock' } };
    const { game } = await startTestGame({
      nodes: [ground({ clearance: 0, blockedBy: ['Rock'] }), tilemap, wall('Fence', 1, 4, 1, 1), { ...wall('Rock', 8, 4, 0, 0), rotation: Math.PI / 4, body: { type: 'static', shapes: [{ kind: 'box', width: 2, height: 2, category: 'Rock' }] } }],
      images: { 'tiles.png': [64, 32] },
      files: {
        'a.tilemap': JSON.stringify({ format: 1, tileset: 'a.tileset', chunks: [{ column: 0, row: 0, width: 3, cells: [1, 1, 1, 1, 0, 1, 1, 1, 1] }] }),
        'a.tileset': JSON.stringify({ format: 1, image: 'tiles.png', grid: { width: 32, height: 32 }, tiles: { 0: { solid: true } } }),
      },
      platform: { createPhysicsWorld },
    });
    const { navmesh } = game.scene.find('Ground')!;
    const open = ([x, y]: readonly [number, number]) => navmesh.isOpen(x, y);
    // The fence is of another category. The middle of the ring of tiles is open, but nobody gets there.
    expect([[1, 4], [4.5, 0.5], [6.5, 2.5], [5.5, 1.5], [8, 2.7], [7.1, 3.1]].map((at) => open(at as [number, number]))).toEqual([true, false, false, true, false, true]);
    expect(navmesh.findPath(1, 4, 5.5, 1.5)).toBeNull();
  });

  test('says what is wrong with its description', async () => {
    await expect(start({ name: 'Ground', navmesh: { area: [[0, 0], [1, 0]] } })).rejects.toThrow('navmesh.area');
    const baked = { points: [[0, 0], [1, 0], [1, 1]], polygons: [[0, 1, 3]] };
    await expect(start(ground({ baked }))).rejects.toThrow('navmesh.baked.polygons[0][2]');
  });
});

describe('a character that finds its way', () => {
  test('uses the mesh that it stands on, without being told', async () => {
    const { find, run } = await start(ground(), wall('Wall', 5, 3, 2, 6), { name: 'Guard', position: [1, 1], agent: { speed: 5 } });
    const { agent, position } = find('Guard');
    const answers: boolean[] = [];
    void agent.goTo(9, 1).then((answer) => answers.push(answer));
    expect(agent.path).toHaveLength(3);
    let lowest = 0;
    run(10, () => { lowest = Math.max(lowest, position.y); return !agent.moving; });
    await Promise.resolve();
    expect([position.x, position.y].map(Math.round)).toEqual([9, 1]);
    expect(lowest).toBeCloseTo(6.5, 1);
    expect(answers).toEqual([true]);
    expect(await agent.goTo(5, 3)).toBe(false);
  });

  test('chases a node by its name from the start', async () => {
    const { find, run } = await start(
      ground(), wall('Wall', 5, 3, 2, 6), { name: 'Player', position: [9, 1] },
      { name: 'Ghost', position: [1, 1], agent: { speed: 6, chase: 'Player', arriveDistance: 0.5 } },
    );
    run(4);
    expect(find('Ghost').position.x).toBeCloseTo(9, 0);
    await expect(start({ name: 'Ghost', agent: { chase: 'Nobody' } })).rejects.toThrow('names the node "Nobody", which isn\'t in the scene');
  });

  test('looks for another way when the map changes', async () => {
    const { find, run } = await start({ name: 'Guard', position: [0.5, 1.5], agent: { speed: 2 } });
    const { agent, position } = find('Guard');
    const grid = Navigation.createGrid({ area: { x: 0, y: 0, width: 9, height: 3 }, cellSize: 1 });
    agent.map = grid;
    void agent.goTo(8.5, 1.5);
    run(1);
    expect(position.y).toBeCloseTo(1.5);
    grid.setOpen(5.5, 1.5, false);
    let farthest = 0;
    run(10, () => { farthest = Math.max(farthest, Math.abs(position.y - 1.5)); return !agent.moving; });
    expect(farthest).toBeGreaterThan(0.4);
    expect(position.x).toBeCloseTo(8.5, 0);
    // With no way left it gives up.
    const back = agent.goTo(0.5, 1.5);
    run(0.5);
    for (const y of [0.5, 1.5, 2.5]) grid.setOpen(3.5, y, false);
    run(1);
    expect([await back, agent.moving]).toEqual([false, false]);
  });

  test('comes back to its way when it was pushed off', async () => {
    const { find, run } = await start(ground(), wall('Wall', 5, 3, 2, 6), {
      name: 'Guard', position: [1, 1], agent: { speed: 3 }, body: { gravityScale: 0, fixedRotation: true, shapes: [{ kind: 'circle', radius: 0.4 }] },
    });
    const guard = find('Guard');
    void guard.agent.goTo(9, 1);
    run(1);
    guard.setWorldPosition(9, 6);
    run(6, () => !guard.agent.moving);
    expect([guard.position.x, guard.position.y].map(Math.round)).toEqual([9, 1]);
  });
});

test('two that meet head-on at a point of their ways get past each other', async () => {
  const walker = (name: string, x: number): NodeDef => ({ name, position: [x, 0], agent: { speed: 4 }, body: { gravityScale: 0, fixedRotation: true, shapes: [{ kind: 'circle', radius: 0.3, friction: 0 }] } });
  const { find, run } = await start(walker('Left', 0), walker('Right', 10));
  const map = Navigation.createPoints();
  for (const [id, x, y] of [['left', 0, 0], ['middle', 5, 0], ['right', 10, 0], ['up', 5, -5], ['down', 5, 5]] as const) map.add(id, x, y);
  for (const id of ['left', 'right', 'up', 'down']) map.connect('middle', id);
  const walkers = [find('Left'), find('Right')] as const;
  for (const { agent } of walkers) agent.map = map;
  void walkers[0].agent.goTo(5, 5);
  void walkers[1].agent.goTo(5, -5);
  run(6);
  expect(walkers.map(({ position }) => Math.round(position.y) + 0)).toEqual([5, -5]);
});

test('a crowd follows shared routes to a goal that moves', async () => {
  const { find, run } = await start(
    ground(), wall('Wall', 5, 3, 2, 6),
    ...Array.from({ length: 20 }, (_, i): NodeDef => ({ name: `Sheep${i}`, position: [1 + (i % 5) * 0.4, 1 + Math.floor(i / 5) * 0.4], agent: { speed: 6 } })),
  );
  const routes = find('Ground').navmesh.routesTo(9, 1);
  let arrived = 0;
  const flock = Array.from({ length: 20 }, (_, i) => find(`Sheep${i}`));
  for (const { agent } of flock) {
    agent.onArrive(() => (arrived += 1));
    agent.follow(routes);
  }
  run(4);
  expect(arrived).toBe(20);
  for (const { position } of flock) expect(position.x).toBeCloseTo(9, 0);
  routes.goals = [[8, 7]];
  run(3);
  expect(arrived).toBe(40);
  for (const { position } of flock) expect(position.y).toBeCloseTo(7, 0);
  // One that is pushed away from the goal comes back, and one that is only shoved a little stays.
  flock[2]!.setWorldPosition(3, 7);
  flock[3]!.setWorldPosition(8, 6.6);
  run(2);
  expect(flock[2]!.position.x).toBeCloseTo(8, 0);
  expect([flock[3]!.position.y, arrived]).toEqual([6.6, 41]);
  flock[0]!.agent.stop();
  routes.goals = [[8, 5]];
  run(1);
  expect(flock[0]!.position.y).toBeCloseTo(7, 0);
  expect(flock[1]!.position.y).toBeCloseTo(5, 0);
});

describe('Debug.showNavigation', () => {
  test('draws the meshes and the ways of characters over the game', async () => {
    const { game, renderer } = await startTestGame({
      nodes: [ground(), { name: 'Guard', position: [1, 1], agent: { speed: 1 } }], platform: { createPhysicsWorld }, options: { debug: true },
    });
    /** How many corners the lines over the next picture have. */
    const corners = () => {
      game.advance(STEP);
      const item = renderer.lastPicture!.views[1]?.items[0];
      return item !== undefined && 'mesh' in item ? item.mesh.vertexCount : 0;
    };
    expect(corners()).toBe(0);
    game.debug.showNavigation = true;
    const mesh = corners();
    expect(mesh).toBeGreaterThan(0);
    void game.scene.find('Guard')!.agent.goTo(9, 7);
    expect(corners()).toBeGreaterThan(mesh);
  });
});
