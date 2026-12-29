import { describe, expect, test } from 'vitest';
import {
  type Affine,
  angleToWorld,
  compose,
  createAffine,
  IDENTITY,
  poseToLocal,
} from '../../src/runtime/affine.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { Node2D } from '../../src/runtime/node.ts';
import type { FakeBody } from './fake-physics.ts';
import { STEP, startTestGame } from './fakes.ts';

const QUARTER = Math.PI / 2;
const circle = { shapes: [{ kind: 'circle', radius: 0.5 }] } as const;
const still = { ...circle, type: 'static' } as const;

const start = (nodes: NodeDef[], scripts: Record<string, unknown> = {}) =>
  startTestGame({
    nodes,
    scripts,
    images: { 'dot.png': [32, 32] },
    project: { world: { gravity: [0, 0] } },
  });

const sprite = { texture: 'dot.png' };

function matrix(...steps: [x: number, y: number, rotation: number, sx: number, sy: number][]) {
  let result: Affine = createAffine();
  for (const step of steps) {
    const next = createAffine();
    compose(next, result, ...step);
    result = next;
  }
  return result;
}

describe('matrices', () => {
  test('a child of a turned and stretched parent is sheared', () => {
    // Turning first and stretching after is what a stretched parent does to a turned child.
    const sheared = matrix([10, 20, 0, 2, 1], [1, 1, QUARTER / 2, 1, 1]);
    const half = Math.SQRT1_2;
    expect(sheared.a).toBeCloseTo(2 * half);
    expect(sheared.b).toBeCloseTo(half);
    expect(sheared.c).toBeCloseTo(-2 * half);
    expect(sheared.d).toBeCloseTo(half);
    expect([sheared.tx, sheared.ty]).toEqual([12, 21]);
    // The axes are no longer at a right angle.
    expect(sheared.a * sheared.c + sheared.b * sheared.d).not.toBeCloseTo(0);
  });

  test.each([
    ['nothing', matrix()],
    ['a turn', matrix([3, -2, 2.5, 1, 1])],
    ['a stretch', matrix([3, -2, 0.3, 4, 0.5])],
    ['a shear', matrix([1, 2, 0.4, 3, 1], [5, 6, 0.9, 1, 2])],
    ['a mirror', matrix([1, 2, 0.4, -1, 1])],
    ['a sheared mirror', matrix([1, 2, 0.4, 2, -1], [5, 6, 0.9, 1, 3])],
  ])('a pose goes to the inside of %s and back', (_name, parent) => {
    for (const rotation of [0, 1, -2, 3]) {
      const local = { x: 0, y: 0, rotation: 0 };
      expect(poseToLocal(local, parent, { x: 7, y: -8, rotation })).toBe(true);
      const world = createAffine();
      compose(world, parent, local.x, local.y, local.rotation, 1, 1);
      expect(world.tx).toBeCloseTo(7);
      expect(world.ty).toBeCloseTo(-8);
      expect(angleToWorld(parent, local.rotation)).toBeCloseTo(rotation);
    }
  });

  test('skew turns the y axis further than the x axis', () => {
    const leaning = createAffine();
    compose(leaning, matrix([0, 0, 0.3, 2, 1]), 1, 0, 0.2, 3, 4, 0.5);
    const straight = createAffine();
    compose(straight, matrix([0, 0, 0.3, 2, 1]), 1, 0, 0.2, 3, 4);
    const turned = createAffine();
    compose(turned, matrix([0, 0, 0.3, 2, 1]), 1, 0, 0.7, 3, 4);
    expect([leaning.a, leaning.b]).toEqual([straight.a, straight.b]);
    expect(leaning.c).toBeCloseTo(turned.c);
    expect(leaning.d).toBeCloseTo(turned.d);
  });

  test('a mirrored parent turns angles around but not upside down', () => {
    const mirrored = matrix([0, 0, 0, -1, 1]);
    expect(angleToWorld(mirrored, 0)).toBeCloseTo(0);
    expect(angleToWorld(mirrored, 0.3)).toBeCloseTo(-0.3);
    expect(angleToWorld(IDENTITY, 9)).toBe(9);
  });

  test('there is no way into a parent that is scaled to nothing', () => {
    const local = { x: 1, y: 2, rotation: 3 };
    expect(poseToLocal(local, matrix([0, 0, 0, 0, 1]), { x: 5, y: 5, rotation: 0 })).toBe(false);
    expect(local).toEqual({ x: 1, y: 2, rotation: 3 });
  });
});

describe('nodes without bodies', () => {
  test('the world place goes through all parents', async () => {
    const { game } = await start([
      {
        name: 'A',
        position: [10, 0],
        rotation: QUARTER,
        scale: [2, 2],
        children: [{ name: 'B', position: [1, 0], rotation: 0.1 }],
      },
    ]);
    const b = game.scene.find('B')!;
    expect(b.worldPosition.x).toBeCloseTo(10);
    expect(b.worldPosition.y).toBeCloseTo(2);
    expect(b.worldRotation).toBeCloseTo(QUARTER + 0.1);
    b.parent!.position.x = 0;
    b.parent!.rotation = 0;
    expect(b.worldPosition).toEqual({ x: 2, y: 0 });
    expect(b.position).toMatchObject({ x: 1, y: 0 });
  });

  test('a node that leans takes those below along', async () => {
    const { game } = await start([
      { name: 'A', skew: QUARTER / 2, children: [{ name: 'B', position: [0, -1], sprite }] },
    ]);
    const b = game.scene.find('B')!;
    // The top goes to the right.
    expect(b.worldPosition.x).toBeCloseTo(Math.SQRT1_2);
    expect(b.worldPosition.y).toBeCloseTo(-Math.SQRT1_2);
    expect(b.worldRotation).toBe(0);
    b.parent!.skew = 0;
    expect(b.worldPosition).toEqual({ x: 0, y: -1 });
  });

  test('skewing a node takes the bodies below along, and leaves its own alone', async () => {
    const { game } = await start([
      { name: 'A', body: still, children: [{ name: 'B', position: [0, -1], body: circle }] },
    ]);
    const a = game.scene.find('A')!;
    const b = a.find('B')!;
    a.skew = -QUARTER / 2;
    expect(b.body.position.x).toBeCloseTo(-Math.SQRT1_2);
    expect(b.body.position.y).toBeCloseTo(-Math.SQRT1_2);
    expect(a.body.rotation).toBe(0);
    expect(a.position).toMatchObject({ x: 0, y: 0 });
  });

  test('a file can not skew a node with a body', async () => {
    await expect(start([{ name: 'A', skew: 0.1, body: circle }])).rejects.toThrow('nodes[0].skew must be 0');
  });

  test('places must be numbers', () => {
    const node = new Node2D('N');
    expect(() => (node.position.x = Number.NaN)).toThrow('The position of "N"');
    expect(() => node.scale.set(1, Infinity)).toThrow('The scale of "N"');
    expect(() => (node.rotation = Number.NaN)).toThrow('The rotation of "N"');
    expect(() => (node.skew = Infinity)).toThrow('The skew of "N"');
    expect(node.position.x).toBe(0);
  });
});

describe('bodies move nodes', () => {
  test('after a step the node is where its body is, also inside a transformed parent', async () => {
    const { game } = await start([
      {
        name: 'Frame',
        position: [5, 5],
        rotation: QUARTER,
        scale: [2, 2],
        children: [{ name: 'Ball', position: [1, 0], rotation: 0.25, body: circle }],
      },
    ]);
    const ball = game.scene.find('Ball')!;
    expect(ball.body.position.x).toBeCloseTo(5);
    expect(ball.body.position.y).toBeCloseTo(7);
    expect(ball.body.rotation).toBeCloseTo(QUARTER + 0.25);
    ball.body.velocity.y = 6;
    ball.body.angularVelocity = 1;
    game.advance(STEP);
    // Down in the world is along x of the parent, whose meters are twice as long.
    expect(ball.position.x).toBeCloseTo(1 + 0.05);
    expect(ball.position.y).toBeCloseTo(0);
    expect(ball.rotation).toBeCloseTo(0.25 + STEP);
    expect(ball.worldPosition.y).toBeCloseTo(7.1);
  });

  test('in a contact listener, and after a teleport by the body, the node has the new place', async () => {
    const { game, world, errors } = await start([
      { name: 'Ball', body: circle, children: [{ name: 'Hat', position: [0, -1] }] },
      { name: 'Wall', position: [9, 9], body: still },
    ]);
    const [ball, wall] = [game.scene.find('Ball')!, game.scene.find('Wall')!];
    ball.body.velocity.x = 60;
    const seen: number[] = [];
    ball.body.onContact(() => {
      seen.push(ball.position.x, game.scene.find('Hat')!.worldPosition.x);
      ball.position.y = 4;
    });
    world.touch(ball.body, wall.body);
    game.advance(STEP);
    expect(seen[0]).toBeCloseTo(1);
    expect(seen[1]).toBeCloseTo(1);
    expect(ball.position.x).toBeCloseTo(1);
    expect(ball.position.y).toBe(4);
    ball.body.teleport(-3, -4, 1);
    wall.body.position.x = 8;
    expect(ball.position.x).toBe(-3);
    expect(ball.rotation).toBe(1);
    expect(wall.position.x).toBe(8);
    expect(errors).toEqual([]);
  });

  test('the picture is between the last two steps, while position is the last one', async () => {
    const { game, renderer } = await start([
      {
        name: 'Ball',
        sprite,
        body: circle,
        children: [{ name: 'Hat', position: [0, -1], sprite }],
      },
    ]);
    const ball = game.scene.find('Ball')!;
    ball.body.velocity.x = 60;
    game.advance(STEP * 1.25);
    const [ballDrawn, hatDrawn] = renderer.lastFrame.sprites;
    expect(ball.position.x).toBeCloseTo(1);
    expect(ballDrawn?.tx).toBeCloseTo(0.25);
    expect(hatDrawn?.tx).toBeCloseTo(0.25);
    expect(hatDrawn?.ty).toBeCloseTo(-1);
  });

  test('static bodies below a moving one are carried along, and moving ones are not', async () => {
    const { game } = await start([
      {
        name: 'Truck',
        body: circle,
        children: [
          { name: 'Sensor', position: [2, 0], body: still },
          { name: 'Crate', position: [0, -1], body: circle },
        ],
      },
    ]);
    const [truck, sensor, crate] = ['Truck', 'Sensor', 'Crate'].map(
      (name) => game.scene.find(name)!,
    ) as [Node2D, Node2D, Node2D];
    truck.body.velocity.x = 60;
    game.advance(STEP);
    game.advance(STEP);
    expect(sensor.body.position.x).toBeCloseTo(4);
    expect(sensor.position.x).toBe(2);
    expect(crate.body.position.x).toBe(0);
    expect(crate.worldPosition.x).toBeCloseTo(0);
    expect(crate.position.x).toBeCloseTo(-2);
  });

  test('a body that is out of the world is carried along, and goes its own way once it is back', async () => {
    const { game, renderer } = await start([
      { name: 'Hero', body: circle, children: [{ name: 'Arm', position: [2, 0], sprite, body: circle }] },
    ]);
    const [hero, arm] = [game.scene.find('Hero')!, game.scene.find('Hero/Arm')!];
    arm.body.enabled = false;
    hero.body.velocity.x = 60;
    game.advance(STEP);
    game.advance(STEP * 1.25);
    expect(arm.position.x).toBe(2);
    expect(arm.worldPosition.x).toBeCloseTo(4);
    expect(renderer.lastFrame.sprites[0]?.tx).toBeCloseTo(3.25);
    arm.rotation = 1;
    game.advance(STEP * 0.75);
    expect(arm.rotation).toBe(1);
    expect(arm.body.rotation).toBeCloseTo(1);
    arm.body.enabled = true;
    game.advance(STEP);
    expect(arm.worldPosition.x).toBeCloseTo(5);
    expect(arm.position.x).toBeCloseTo(1);
  });

  test('a node that lost its body stays where the body was', async () => {
    const { game, world } = await start([
      { name: 'Ball', body: circle },
      { name: 'Other', body: circle },
    ]);
    const [ball, other] = [game.scene.find('Ball')!, game.scene.find('Other')!];
    for (const node of [ball, other]) node.body.velocity.x = 60;
    other.body.onContact(() => other.destroy());
    world.touch(ball.body, other.body);
    game.advance(STEP);
    ball.body.destroy();
    game.advance(STEP);
    expect(ball.position.x).toBeCloseTo(1);
    expect(other.alive).toBe(false);
    expect(other.position.x).toBeCloseTo(1);
    ball.position.x = 7;
    expect(ball.worldPosition.x).toBe(7);
  });
});

describe('nodes move bodies', () => {
  test('setting a place teleports the body and keeps the numbers as they were set', async () => {
    const { game } = await start([{ name: 'Ball', body: circle }]);
    const ball = game.scene.find('Ball')!;
    ball.position.set(0.1, 0.2);
    ball.rotation = 0.3;
    expect(ball.body.position.x).toBeCloseTo(0.1);
    expect(ball.body.rotation).toBeCloseTo(0.3);
    game.advance(STEP);
    expect([ball.position.x, ball.position.y, ball.rotation]).toEqual([0.1, 0.2, 0.3]);
  });

  test('setting x after the body moved leaves y and the rotation alone', async () => {
    const { game } = await start([{ name: 'Ball', body: circle }]);
    const ball = game.scene.find('Ball')!;
    ball.body.velocity.y = 60;
    ball.body.angularVelocity = 6;
    game.advance(STEP);
    ball.position.x = 5;
    expect(ball.body.position.x).toBe(5);
    expect(ball.body.position.y).toBeCloseTo(1);
    expect(ball.body.rotation).toBeCloseTo(0.1);
  });

  test('setting the same place or a scale does not teleport, which would make it jerk', async () => {
    const { game } = await start([{ name: 'Ball', body: circle }]);
    const ball = game.scene.find('Ball')!;
    const body = ball.body as FakeBody<Node2D>;
    body.velocity.x = 1.2345;
    game.advance(STEP);
    const { x } = ball.position;
    ball.position.x = x;
    ball.rotation = ball.rotation;
    ball.scale.set(1.5, 0.5);
    expect(body.teleports).toBe(0);
    game.advance(STEP);
    expect(ball.position.x).toBeGreaterThan(x);
  });

  test('moving, turning, scaling or changing the parent takes the bodies below along', async () => {
    const { game } = await start([
      { name: 'Level', children: [{ name: 'Group', children: [{ name: 'Tile', position: [1, 0], body: still }] }] },
      { name: 'Else', position: [0, 50] },
    ]);
    const [level, group, tile] = ['Level', 'Group', 'Tile'].map(
      (name) => game.scene.find(name)!,
    ) as [Node2D, Node2D, Node2D];
    const at = () => [tile.body.position.x, tile.body.position.y].map((value) => Math.round(value * 1000) / 1000);
    level.position.x = 10;
    expect(at()).toEqual([11, 0]);
    group.rotation = QUARTER;
    expect(at()).toEqual([10, 1]);
    expect(tile.body.rotation).toBeCloseTo(QUARTER);
    group.scale.x = 3;
    expect(at()).toEqual([10, 3]);
    game.scene.find('Else')!.add(group);
    expect(at()).toEqual([0, 53]);
    expect(tile.position).toMatchObject({ x: 1, y: 0 });
  });

  test('moving a parent keeps what physics did to the bodies below, also right away', async () => {
    const { game, world, errors } = await start([
      { name: 'Level', children: [{ name: 'Ball', body: circle }] },
      { name: 'Wall', body: still },
    ]);
    const [level, ball] = [game.scene.find('Level')!, game.scene.find('Ball')!];
    ball.body.velocity.x = 60;
    ball.body.onContact(() => {
      level.position.x = 10;
    });
    world.touch(ball.body, game.scene.find('Wall')!.body);
    game.advance(STEP);
    expect(ball.body.position.x).toBeCloseTo(11);
    expect(ball.position.x).toBeCloseTo(1);
    expect(errors).toEqual([]);
  });
});
