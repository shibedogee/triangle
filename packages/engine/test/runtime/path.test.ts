import { describe, expect, test } from 'vitest';
import { Curve } from '../../src/curve.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import type { Game } from '../../src/runtime/game.ts';
import type { Node2D } from '../../src/runtime/node.ts';
import type { FakeBody } from './fake-physics.ts';
import { STEP, startTestGame } from './fakes.ts';

/** The handle length that makes a quarter of a circle with radius 1. */
const ROUND = 0.5522847;
const quarter = [{ at: [0, -1], out: [ROUND, 0] }, { at: [1, 0], in: [0, -ROUND] }] as const;

describe('curves', () => {
  test('a line with corners is measured along its pieces', () => {
    const line = new Curve([[0, 0], [3, 0], [3, 4]], false);
    expect(line.length).toBe(7);
    expect(line.placeAt(1.5)).toMatchObject({ x: 1.5, y: 0, dx: 1, dy: 0 });
    expect(line.placeAt(5)).toMatchObject({ x: 3, y: 2, dx: 0, dy: 1 });
    expect(line.placeAt(-1)).toMatchObject({ x: 0, y: 0 });
    expect(line.placeAt(99)).toMatchObject({ x: 3, y: 4 });
  });

  test('a closed line goes around', () => {
    const square = new Curve([[0, 0], [1, 0], [1, 1], [0, 1]], true);
    expect(square.length).toBe(4);
    expect(square.placeAt(3.5)).toMatchObject({ x: 0, y: 0.5, dx: 0, dy: -1 });
    expect(square.placeAt(4.25)).toMatchObject({ x: 0.25, y: 0 });
    expect(square.placeAt(-0.25)).toMatchObject({ x: 0, y: 0.25 });
    expect(square.outline()).toHaveLength(5);
  });

  test('a curve is gone along evenly', () => {
    const arc = new Curve(quarter, false);
    expect(arc.length).toBeCloseTo(Math.PI / 2, 2);
    for (let part = 0; part <= 1; part += 0.125) {
      const { x, y, dx, dy } = arc.placeAt(arc.length * part);
      const angle = (part * Math.PI) / 2;
      expect(x).toBeCloseTo(Math.sin(angle), 2);
      expect(y).toBeCloseTo(-Math.cos(angle), 2);
      expect(dx).toBeCloseTo(Math.cos(angle), 2);
      expect(dy).toBeCloseTo(Math.sin(angle), 2);
    }
  });

  test('a curve with a handle on one side only has a direction everywhere', () => {
    const curve = new Curve([[0, 0], { at: [2, 0], in: [0, -1] }], false);
    for (const distance of [0, curve.length / 2, curve.length]) {
      const { dx, dy } = curve.placeAt(distance);
      expect(Math.hypot(dx, dy)).toBeCloseTo(1);
    }
  });

  test('the nearest place', () => {
    const line = new Curve([[0, 0], [4, 0], [4, 4]], false);
    expect(line.nearest(1, -3)).toBe(1);
    expect(line.nearest(9, 2)).toBe(6);
    expect(line.nearest(-5, -5)).toBe(0);
    expect(new Curve(quarter, false).nearest(5, -5)).toBeCloseTo(Math.PI / 4, 2);
  });

  test('one point, and points in the same place', () => {
    expect(new Curve([[2, 3]], true).placeAt(1)).toMatchObject({ x: 2, y: 3 });
    expect(new Curve([[2, 3], [2, 3]], false).placeAt(1)).toMatchObject({ x: 2, y: 3 });
    expect(new Curve([[2, 3], [2, 3], [4, 3]], false).placeAt(1)).toMatchObject({ x: 3, y: 3 });
  });
});

const start = (nodes: NodeDef[], more: Parameters<typeof startTestGame>[0] = {}) =>
  startTestGame({ nodes, project: { world: { gravity: [0, 0] } }, ...more });
const run = (game: Game, seconds: number): void => {
  for (let frame = Math.round(seconds / STEP); frame > 0; frame--) game.advance(STEP);
};
const track = { name: 'Track', position: [10, 0], path: { points: [[0, 0], [4, 0]] } } as const satisfies NodeDef;

describe('nodes with a path', () => {
  test('places are in the world, and lengths are the node\'s own', async () => {
    const { game } = await start([{ ...track, rotation: Math.PI / 2, scale: [2, 2] }]);
    const { path } = game.scene.find('Track')!;
    expect(path.length).toBe(4);
    expect(path.pointAt(1).x).toBeCloseTo(10);
    expect(path.pointAt(1).y).toBeCloseTo(2);
    expect(path.angleAt(1)).toBeCloseTo(Math.PI / 2);
    expect(path.nearest(3, 4)).toBeCloseTo(2);
    path.points = [[0, 0], [1, 0], [1, 1]];
    path.closed = true;
    expect(path.length).toBeCloseTo(2 + Math.SQRT2);
    expect(() => (path.points = [])).toThrow('needs at least one point');
  });

  test('a file needs points', async () => {
    await expect(start([{ name: 'A', path: { points: [] } }])).rejects.toThrow('path.points must have at least 1 item');
    await expect(start([{ name: 'A', path: { points: [{ in: [0, 1] }] as never } }])).rejects.toThrow('path.points[0].at is missing');
  });
});

describe('nodes that follow a path', () => {
  test('start on it and go on with each picture', async () => {
    const { game } = await start([track, { name: 'Cart', position: [-3, -3], follower: { path: 'Track', speed: 1.5, progress: 0.25 } }]);
    const cart = game.scene.find('Cart')!;
    expect(cart.position).toMatchObject({ x: 11, y: 0 });
    run(game, 1);
    expect(cart.position.x).toBeCloseTo(12.5);
    expect(cart.follower.distance).toBeCloseTo(2.5);
    expect(cart.follower.progress).toBeCloseTo(0.625);
  });

  test.each([
    [true, 3, [13, 12, 11]],
    ['pingPong', 3, [13, 12, 11]],
    [false, 3, [13, 14, 14]],
  ] as const)('at the end with loop %s', async (loop, speed, places) => {
    const { game } = await start([track, { name: 'Cart', follower: { path: 'Track', speed, loop } }]);
    const cart = game.scene.find('Cart')!;
    let ends = 0;
    cart.follower.onFinish(() => (ends += 1));
    for (const place of places) {
      run(game, 1);
      expect(cart.position.x).toBeCloseTo(loop === 'pingPong' && place === 11 ? 11 : place);
    }
    expect(ends).toBe(loop === false ? 1 : 0);
  });

  test('back and forth turns around at both ends', async () => {
    const { game } = await start([track, { name: 'Cart', follower: { path: 'Track', speed: 4, loop: 'pingPong' } }]);
    const cart = game.scene.find('Cart')!;
    const seen = [0.75, 0.5, 0.5, 0.5].map((dt) => {
      run(game, dt);
      return Math.round(cart.position.x * 100) / 100;
    });
    expect(seen).toEqual([13, 13, 11, 11]);
  });

  test('turns with the path, also in a parent that is turned', async () => {
    const { game } = await start([
      { name: 'Track', path: { points: [[0, 0], [0, 4]] }, rotation: 0.5 },
      { name: 'Frame', rotation: 1, position: [3, 0], children: [{ name: 'Cart', follower: { path: 'Track', rotate: true } }] },
    ]);
    const cart = game.scene.find('Cart')!;
    run(game, 0.5);
    expect(cart.worldRotation).toBeCloseTo(Math.PI / 2 + 0.5);
    expect(cart.worldPosition.x).toBeCloseTo(-Math.sin(0.5));
    expect(cart.worldPosition.y).toBeCloseTo(Math.cos(0.5));
  });

  test('a body gets a velocity, and none once it is left alone', async () => {
    const shapes = [{ kind: 'box', width: 1, height: 1 }] as const;
    const { game } = await start([track, { name: 'Lift', body: { type: 'kinematic', shapes }, follower: { path: 'Track', speed: 1.5 } }]);
    const lift = game.scene.find('Lift')!;
    const body = lift.body as unknown as FakeBody<Node2D>;
    expect(body.position.x).toBe(10);
    run(game, 0.5);
    expect(lift.position.x).toBeCloseTo(10.75);
    expect(body.velocity.x).toBeCloseTo(1.5);
    // Only to the start.
    expect(body.teleports).toBe(1);
    lift.follower.active = false;
    run(game, 0.1);
    expect(body.velocity.x).toBe(0);
  });

  test('the nearest path with the name counts, and the parent\'s without one', async () => {
    const lift = (x: number): NodeDef => ({
      name: `Lift ${x}`, position: [x, 0],
      children: [{ name: 'Track', path: { points: [[0, 1], [0, 2]] } }, { name: 'Cart', follower: { path: 'Track', speed: 0 } }],
    });
    const { game } = await start([lift(5), lift(7), { ...track, children: [{ name: 'Below', follower: { speed: 0 } }] }]);
    expect(game.scene.root.findAll({ component: 'follower' }).map(({ worldPosition: { x, y } }) => [x, y])).toEqual([[5, 1], [7, 1], [10, 0]]);
  });

  test('scripts can choose the path and the place', async () => {
    const { game } = await start([track, { name: 'Cart' }, { name: 'Other', path: { points: [[0, 5], [0, 9]] } }]);
    const [cart, other] = [game.scene.find('Cart')!, game.scene.find('Other')!];
    const follower = cart.addComponent('follower', { speed: 0, progress: 0.5 });
    follower.path = game.scene.find('Track');
    run(game, 0.1);
    expect(cart.position.x).toBe(12);
    follower.distance = 3;
    run(game, 0.1);
    expect(cart.position.x).toBe(13);
    follower.path = other;
    run(game, 0.1);
    expect(cart.position).toMatchObject({ x: 0, y: 5 });
    other.destroy();
    run(game, 0.1);
    expect(cart.position).toMatchObject({ x: 0, y: 5 });
    expect(() => (follower.path = cart)).toThrow('has no path to follow');
  });

  test('mistakes in files say where they are', async () => {
    const follower = { path: 'Nowhere' };
    await expect(start([{ name: 'Cart', follower }])).rejects.toThrow('nodes[0].follower.path names the node "Nowhere", which isn\'t in the scene');
    await expect(start([{ name: 'Cart', follower: { path: 'B' } }, { name: 'B' }])).rejects.toThrow('which has no path');
    await expect(start([{ name: 'Cart', follower: { path: 'Track' }, children: [track] }])).rejects.toThrow('which moves with it');
  });
});
