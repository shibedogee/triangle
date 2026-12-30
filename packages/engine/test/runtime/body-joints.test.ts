import { describe, expect, test } from 'vitest';
import type { BodyJointDef } from '../../src/runtime/files/body-file.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import type { Node2D } from '../../src/runtime/node.ts';
import { startTestGame, STEP, type TestGame } from './fakes.ts';
import { createPhysicsWorld } from './real-physics.ts';

const box = (name: string, x: number, y: number, joints?: readonly BodyJointDef[], more: Partial<NodeDef> = {}): NodeDef =>
  ({ name, position: [x, y], body: { shapes: [{ kind: 'box', width: 1, height: 1 }], ...(joints && { joints }) }, ...more });
const start = (nodes: readonly NodeDef[], files: Record<string, unknown> = {}) =>
  startTestGame({ nodes, files: Object.fromEntries(Object.entries(files).map(([name, file]) => [name, JSON.stringify(file)])), platform: { createPhysicsWorld } });
const run = (game: TestGame['game'], seconds: number): void => { for (let at = 0; at < seconds; at += STEP) game.advance(STEP); };

describe('joints of a scene', () => {
  test('hold a node at the world, from where it starts', async () => {
    const { game } = await start([
      box('Door', 4, 2, [{ kind: 'revolute', anchorA: [-0.5, 0], limits: [-0.5, 0.5] }]),
      box('Rope', 10, 2, [{ kind: 'distance', anchorB: [0, -3], limits: [0, 3.5] }]),
      box('Pulled', 20, 2, [{ kind: 'mouse', target: [1, -1] }]),
      box('Turned', 30, 2, [{ kind: 'distance', anchorB: [0, -3] }], { rotation: Math.PI }),
      box('Loose', 40, 2),
    ]);
    const find = (name: string): Node2D => game.scene.find(name)!;
    expect(find('Door').body.joints).toMatchObject([{ kind: 'revolute', b: null, alive: true, limits: [-0.5, 0.5] }]);
    expect(find('Door').body.joints[0]!.ends).toEqual([{ x: 3.5, y: 2 }, { x: 3.5, y: 2 }]);
    expect(find('Rope').body.joints[0]!.ends).toEqual([{ x: 10, y: 2 }, { x: 10, y: -1 }]);
    expect(find('Pulled').body.joints[0]!.ends[1]).toEqual({ x: 21, y: 1 });
    // The place in the world turns with the node.
    expect(find('Turned').body.joints[0]!.ends[1].y).toBeCloseTo(5, 5);
    expect(find('Loose').body.joints).toEqual([]);
    run(game, 2);
    expect(find('Door').rotation).toBeCloseTo(0.5, 1);
    expect(find('Rope').position.y).toBeCloseTo(2.5, 1);
    expect(find('Pulled').position.x).toBeCloseTo(21, 0);
    expect(find('Loose').position.y).toBeGreaterThan(15);
  });

  test('hold two nodes, in any order, and end with either of them', async () => {
    const { game } = await start([
      box('Trailer', 3, 0, [{ kind: 'distance', b: 'Car' }, { kind: 'weld', b: 'Load' }]),
      box('Car', 0, 0),
      box('Load', 3, -1),
    ]);
    const [trailer, car, load] = ['Trailer', 'Car', 'Load'].map((name) => game.scene.find(name)!) as [Node2D, Node2D, Node2D];
    const [rod, weld] = trailer.body.joints as [Node2D['body']['joints'][0], Node2D['body']['joints'][0]];
    expect([rod.a, rod.b, weld.b]).toEqual([trailer, car, load]);
    expect(rod.length).toBeCloseTo(3, 5);
    expect(car.body.joints).toEqual([rod]);
    load.destroy();
    run(game, 0.1);
    expect(weld.alive).toBe(false);
    expect(trailer.body.joints).toEqual([rod]);
  });

  test('stay within their prefab, however often it is there', async () => {
    const chain = { format: 1, node: { name: 'Chain', children: [box('Top', 0, 0, [{ kind: 'revolute' }]), box('Link', 0, 1, [{ kind: 'revolute', b: 'Top', anchorA: [0, -0.5] }])] } };
    const { game } = await start([{ name: 'One', prefab: 'chain.prefab' }, { name: 'Two', prefab: 'chain.prefab', position: [5, 0] }], { 'chain.prefab': chain });
    const partsOf = (root: Node2D): Node2D[] => ['Top', 'Link'].map((name) => root.find(name) as Node2D);
    for (const name of ['One', 'Two']) {
      const [top, link] = partsOf(game.scene.find(name)!) as [Node2D, Node2D];
      expect(link.body.joints[0]!.b).toBe(top);
      expect(top.body.joints).toHaveLength(2);
    }
    const [top, link] = partsOf(await game.scene.spawn('chain.prefab', { position: { x: 10, y: 0 } }) as Node2D) as [Node2D, Node2D];
    expect(link.body.joints[0]!.b).toBe(top);
    run(game, 0.5);
    expect(link.body.joints[0]!.ends[0].x).toBeCloseTo(10, 2);
    expect(link.position.y).toBeCloseTo(1, 1);
  });

  test('come with a body that a script gives a node', async () => {
    const { game } = await start([box('Hook', 0, 0, undefined, { body: { type: 'static', shapes: [{ kind: 'circle', radius: 0.1 }] } }), { name: 'Lamp', position: [0, 2] }]);
    const lamp = game.scene.find('Lamp')!;
    const body = lamp.addComponent('body', { shapes: [{ kind: 'circle', radius: 0.3 }], joints: [{ kind: 'distance', b: 'Hook' }] });
    expect(body.joints[0]).toMatchObject({ kind: 'distance', a: lamp, b: game.scene.find('Hook') });
    run(game, 1);
    expect(lamp.position.y).toBeCloseTo(2, 1);
  });

  test('say where it is that a node is missing or has no body', async () => {
    await expect(start([box('Door', 0, 0, [{ kind: 'weld' }, { kind: 'weld', b: 'Frame' }])])).rejects.toThrow(/nodes\[0\]\.body\.joints\[1\]\.b names the node "Frame", which isn't in the scene/);
    await expect(start([{ name: 'Frame' }, box('Door', 0, 0, [{ kind: 'weld', b: 'Frame' }])])).rejects.toThrow(/nodes\[1\]\.body\.joints\[0\]\.b names the node "Frame", which has no body/);
    await expect(start([box('Door', 0, 0, [{ kind: 'weld', b: 'Door' }])])).rejects.toThrow(/nodes\[0\]\.body\.joints\[0\] can't be made/);
  });
});
