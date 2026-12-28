import { expect, it } from 'vitest';
import type { ShapeDef } from '../../src/physics/types.ts';
import type { World } from '../../src/physics/world.ts';
import { addGround, ball, box, describePhysics, record, run } from './helpers.ts';

const triangle = {
  kind: 'polygon',
  points: [
    [-1, 0.5],
    [0, -0.5],
    [1, 0.5],
  ],
} as const;

describePhysics('shapes', (createWorld) => {
  /** Drops a body with one shape on the ground, upright, and returns where its center ends up. */
  const restingY = (shape: ShapeDef, options: { rotation?: number } = {}): number => {
    const world = createWorld();
    addGround(world);
    const pose = { y: -3, ...options };
    const body = world.createBody({ shapes: [shape], fixedRotation: true }, 'body', pose);
    run(world, 120);
    return body.position.y;
  };

  const massOf = (shape: ShapeDef): number => {
    const world = createWorld();
    const { mass } = world.createBody({ shapes: [shape] }, 'body');
    world.destroy();
    return mass;
  };

  it('have the size they are given', () => {
    expect(restingY({ kind: 'box', width: 1, height: 3 })).toBeCloseTo(-1.5, 1);
    expect(restingY({ kind: 'circle', radius: 0.7 })).toBeCloseTo(-0.7, 1);
    expect(restingY({ kind: 'capsule', radius: 0.3, height: 1.8 })).toBeCloseTo(-0.9, 1);
    expect(restingY(triangle)).toBeCloseTo(-0.5, 1);
  });

  it('have the mass of their area', () => {
    expect(massOf({ kind: 'box', width: 2, height: 3, density: 0.5 })).toBeCloseTo(3, 4);
    expect(massOf({ kind: 'circle', radius: 2 })).toBeCloseTo(4 * Math.PI, 4);
    const capsule = { kind: 'capsule', radius: 0.5, height: 3 } as const;
    expect(massOf(capsule)).toBeCloseTo(0.25 * Math.PI + 2, 4);
    expect(massOf(triangle)).toBeCloseTo(1, 4);
  });

  it('add up their mass', () => {
    const world = createWorld();
    const shapes = [box, { ...box, offset: [2, 0], density: 3 }] as const;
    expect(world.createBody({ shapes }, 'body').mass).toBeCloseTo(4, 5);
  });

  it('turn into a circle when a capsule is as high as it is wide', () => {
    expect(massOf({ kind: 'capsule', radius: 0.5, height: 1 })).toBeCloseTo(0.25 * Math.PI, 4);
    expect(massOf({ kind: 'capsule', radius: 0.5, height: 1.004 })).toBeCloseTo(0.79, 2);
    expect(massOf({ kind: 'capsule', radius: 0.5, height: 1.02 })).toBeCloseTo(0.805, 2);
  });

  it('can sit off the center and at an angle', () => {
    const lying = { angle: Math.PI / 2, offset: [0, 0.5] } as const;
    expect(restingY({ kind: 'box', width: 1, height: 3, ...lying })).toBeCloseTo(-1, 1);
    expect(restingY({ kind: 'circle', radius: 0.5, ...lying })).toBeCloseTo(-1, 1);
    expect(restingY({ kind: 'capsule', radius: 0.3, height: 1.8, ...lying })).toBeCloseTo(-0.8, 1);
    expect(restingY({ ...triangle, ...lying })).toBeCloseTo(-1.5, 1);
    // Clockwise on screen: a quarter turn brings the right end down.
    const right = { kind: 'box', width: 2, height: 1, offset: [1, 0] } as const;
    expect(restingY(right, { rotation: Math.PI / 2 })).toBeCloseTo(-2, 1);
  });

  it('take the points of a polygon in either direction', () => {
    expect(massOf({ kind: 'polygon', points: triangle.points.toReversed() })).toBeCloseTo(1, 4);
    const octagon = Array.from({ length: 8 }, (_, i): [number, number] => [
      Math.cos((i * Math.PI) / 4),
      Math.sin((i * Math.PI) / 4),
    ]);
    expect(massOf({ kind: 'polygon', points: octagon })).toBeCloseTo(2 * Math.SQRT2, 4);
    // A point in the middle of a straight side is fine.
    const square = [
      [-1, -1],
      [0, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    expect(massOf({ kind: 'polygon', points: square })).toBeCloseTo(4, 4);
  });
});

describePhysics('chains', (createWorld) => {
  const addChain = (
    world: World<string>,
    points: readonly (readonly [number, number])[],
    options: Partial<ShapeDef> & { loop?: boolean } = {},
  ) => {
    const shape = { kind: 'chain', points, ...options } as ShapeDef;
    return world.createBody({ type: 'static', shapes: [shape] }, 'chain');
  };
  const floor = [
    [-6, 0],
    [-2, 0],
    [2, 0],
    [6, 0],
  ] as const;

  it('hold bodies up from the first point to the last', () => {
    const world = createWorld();
    addChain(world, floor);
    const balls = [-5.5, -2, 0, 2, 5.5].map((x) =>
      world.createBody({ shapes: [ball], fixedRotation: true }, `ball ${x}`, { x, y: -2 }),
    );
    run(world, 120);
    for (const { position } of balls) expect(position.y).toBeCloseTo(-0.5, 1);
  });

  it('are solid below when they go from left to right', () => {
    const world = createWorld({ gravity: [0, 0] });
    addChain(world, floor);
    const above = world.createBody({ shapes: [ball] }, 'above', { x: -1, y: -3 });
    const below = world.createBody({ shapes: [ball] }, 'below', { x: 1, y: 3 });
    above.velocity.y = 5;
    below.velocity.y = -5;
    run(world, 120);
    expect(above.position.y).toBeCloseTo(-0.5, 1);
    expect(below.position.y).toBeLessThan(-5);
  });

  it('are solid above when they go from right to left', () => {
    const world = createWorld({ gravity: [0, 0] });
    addChain(world, floor.toReversed());
    const below = world.createBody({ shapes: [ball] }, 'below', { y: 3 });
    below.velocity.y = -5;
    run(world, 120);
    expect(below.position.y).toBeCloseTo(0.5, 1);
  });

  it('make a solid hill or a container as loops', () => {
    // Clockwise on screen: the top goes from left to right.
    const clockwise = [
      [-3, -3],
      [3, -3],
      [3, 3],
      [-3, 3],
    ] as const;
    const world = createWorld();
    addChain(world, clockwise, { loop: true });
    const outside = world.createBody({ shapes: [ball] }, 'outside', { y: -6 });
    run(world, 120);
    expect(outside.position.y).toBeCloseTo(-3.5, 1);

    const other = createWorld();
    addChain(other, clockwise.toReversed(), { loop: true });
    const inside = other.createBody({ shapes: [ball] }, 'inside', { x: 2 });
    inside.velocity.x = 4;
    run(other, 300);
    expect(inside.position.y).toBeCloseTo(2.5, 1);
    expect(Math.abs(inside.position.x)).toBeLessThan(2.6);
  });

  it('have a corner at each end that a body can tip over', () => {
    const world = createWorld();
    addChain(world, floor);
    const tipping = world.createBody({ shapes: [box] }, 'box', { x: 6.2, y: -0.6 });
    const resting = world.createBody({ shapes: [box] }, 'box', { x: -5.8, y: -0.6 });
    run(world, 20);
    expect(tipping.position.y).toBeLessThan(-0.3);
    run(world, 100);
    expect(tipping.position.y).toBeGreaterThan(2);
    expect(resting.position.y).toBeCloseTo(-0.5, 1);
  });

  it('count as one shape', () => {
    const world = createWorld();
    const points = Array.from({ length: 41 }, (_, i): [number, number] => [i / 2 - 10, 0]);
    const chain = world.createBody(
      { type: 'static', shapes: [{ ...box, offset: [0, 50] }, { kind: 'chain', points }] },
      'chain',
    );
    const log: string[] = [];
    const slider = world.createBody({ shapes: [{ ...ball, friction: 0 }] }, 'ball', {
      x: -9,
      y: -0.55,
    });
    record(log, slider, chain);
    slider.onContact((_, { shape, otherShape }) => log.push(`shape ${shape} on ${otherShape}`));
    slider.velocity.x = 6;
    run(world, 120);
    expect(slider.position.x).toBeGreaterThan(2);
    expect(log).toHaveLength(3);
    expect(log).toEqual(
      expect.arrayContaining(['ball + chain', 'chain + ball', 'shape 0 on 1']),
    );
  });
});
