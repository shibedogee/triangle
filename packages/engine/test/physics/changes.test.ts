import { expect, it } from 'vitest';
import type { Hit } from '../../src/physics/types.ts';
import { addGround, ball, box, describePhysics, dt, record, run } from './helpers.ts';

describePhysics('changing a body', (createWorld) => {
  it('changes its type', () => {
    const world = createWorld();
    const body = world.createBody({ type: 'static', shapes: [box] }, 'crate');
    run(world, 10);
    expect(body.position.y).toBe(0);
    expect(body.mass).toBe(0);
    body.type = 'dynamic';
    expect(body.mass).toBeCloseTo(1);
    run(world, 10);
    expect(body.position.y).toBeGreaterThan(0.1);
    body.type = 'static';
    const { y } = body.position;
    run(world, 10);
    expect(body.position.y).toBe(y);

    const line = { kind: 'chain', points: [[0, 0], [1, 0], [2, 0], [3, 0]] } as const;
    const ground = world.createBody({ type: 'static', shapes: [line] }, 'ground');
    expect(() => (ground.type = 'dynamic')).toThrow(/needs mass/);
    expect(ground.type).toBe('static');
  });

  it('adds and removes shapes', () => {
    const world = createWorld({ gravity: [0, 0] });
    const body = world.createBody({ shapes: [box] }, 'body');
    const other = world.createBody({ type: 'static', shapes: [box] }, 'other', { x: 3 });
    const log: string[] = [];
    other.onContact((name, { otherShape }) => log.push(`+ ${name} ${otherShape}`));
    other.onContactEnd((name, { otherShape }) => log.push(`- ${name} ${otherShape}`));
    const arm = body.addShape({ kind: 'box', width: 3, height: 0.5, offset: [2, 0], trigger: true });
    expect(body.shapes).toHaveLength(2);
    expect(body.mass).toBeCloseTo(2.5);
    run(world, 2);
    expect(log).toEqual(['+ body 1']);
    expect(body.touching).toEqual(['other']);
    body.shapes[0]!.destroy();
    expect(body.shapes).toEqual([arm]);
    expect(body.mass).toBeCloseTo(1.5);
    arm.destroy();
    arm.destroy();
    run(world, 2);
    expect(log).toEqual(['+ body 1', '- body -1']);
    expect(body.shapes).toEqual([]);
    expect(body.touching).toEqual([]);
    expect(body.mass).toBe(0);
    expect(() => body.addShape({ kind: 'circle', radius: -1 })).toThrow(/radius/);
    expect(body.shapes).toEqual([]);
  });

  it('changes what a shape is made of', () => {
    const world = createWorld();
    addGround(world, { bounce: 0 });
    const body = world.createBody({ shapes: [ball] }, 'ball', { y: -2 });
    body.shapes[0]!.bounce = 1;
    run(world, 60);
    expect(body.velocity.y).toBeLessThan(-1);
    const before = body.mass;
    body.shapes[0]!.density = 3;
    expect(body.mass).toBeCloseTo(3 * before);
    body.shapes[0]!.collidesWith = ['Nothing'];
    run(world, 120);
    expect(body.position.y).toBeGreaterThan(1);
    expect(() => (body.shapes[0]!.friction = -1)).toThrow(/friction must be 0 or more/);
    expect(body.shapes[0]!.friction).toBe(0.4);
  });

  it('carries what lies on a belt', () => {
    const world = createWorld();
    const ground = addGround(world, { surfaceSpeed: 2 });
    const body = world.createBody({ shapes: [box] }, 'box', { y: -0.5 });
    run(world, 60);
    expect(Math.abs(body.velocity.x)).toBeCloseTo(2, 1);
    const direction = Math.sign(body.velocity.x);
    expect(direction).toBe(1);
    ground.shapes[0]!.surfaceSpeed = -1;
    body.awake = true;
    run(world, 60);
    expect(body.velocity.x).toBeCloseTo(-1, 1);
  });

  it('takes it out of the world and back', () => {
    const world = createWorld();
    const ground = addGround(world);
    const body = world.createBody({ shapes: [box] }, 'box', { y: -0.5 });
    const log: string[] = [];
    record(log, body);
    run(world, 5);
    body.enabled = false;
    const { y } = body.position;
    run(world, 5);
    expect(log).toEqual(['box + ground', 'box - ground']);
    expect(body.position.y).toBe(y);
    expect(world.nodesAt(0, -0.5)).toEqual([]);
    expect(body.awake).toBe(false);
    body.enabled = true;
    run(world, 5);
    expect(log).toEqual(['box + ground', 'box - ground', 'box + ground']);
    expect(ground.touching).toEqual(['box']);
  });

  it('moves it to a place with a velocity', () => {
    const world = createWorld();
    const lift = world.createBody({ type: 'kinematic', shapes: [box] }, 'lift');
    const load = world.createBody({ shapes: [box] }, 'load', { y: -1 });
    for (let i = 1; i <= 60; i++) {
      lift.moveTo(0, -i / 60, 0);
      world.step(dt);
    }
    expect(lift.position.y).toBeCloseTo(-1, 3);
    expect(lift.velocity.y).toBeCloseTo(-1, 2);
    expect(load.position.y).toBeCloseTo(-2, 1);
  });

  it('pushes at a point, turns, brakes', () => {
    const world = createWorld({ gravity: [0, 0] });
    const body = world.createBody({ shapes: [box], linearDamping: 0 }, 'box');
    body.applyImpulseAt(1, 0, 0, 0.5);
    expect(body.velocity.x).toBeCloseTo(1);
    expect(body.angularVelocity).toBeCloseTo(-3);
    const top = body.velocityAt(0, -0.5);
    expect(top.x).toBeCloseTo(1 - 1.5);
    body.applyAngularImpulse(body.mass / 6 * 3);
    expect(body.angularVelocity).toBeCloseTo(0);
    body.linearDamping = 5;
    run(world, 60);
    expect(body.velocity.x).toBeLessThan(0.05);
    body.fixedRotation = true;
    body.applyTorque(100);
    run(world, 2);
    expect(body.angularVelocity).toBe(0);
    body.fixedRotation = false;
    body.applyForceAt(0, 10, body.position.x + 0.5, body.position.y);
    run(world, 1);
    expect(body.angularVelocity).toBeGreaterThan(0.1);
    expect(body.centerOfMass.x).toBeCloseTo(body.position.x);
  });

  it('swims, and is blown away', () => {
    const world = createWorld();
    const wood = world.createBody({ shapes: [{ ...box, density: 0.5 }] }, 'wood');
    const stone = world.createBody({ shapes: [{ ...box, density: 3 }] }, 'stone', { x: 5 });
    for (let i = 0; i < 600; i++) {
      for (const body of [wood, stone]) body.applyBuoyancy(2, 1);
      world.step(dt);
    }
    expect(wood.position.y).toBeCloseTo(2, 1);
    expect(stone.position.y).toBeGreaterThan(5);

    wood.gravityScale = 0;
    wood.applyWind(10, 0);
    world.step(dt);
    expect(wood.velocity.x).toBeGreaterThan(0);
  });

  it('knows its bounds', () => {
    const world = createWorld();
    const body = world.createBody(
      { shapes: [{ kind: 'box', width: 2, height: 1 }, { ...ball, offset: [0, -2] }] },
      'body',
      { x: 1, y: 1 },
    );
    const { x, y, width, height } = body.bounds;
    expect([x, y, width, height].map((value) => Math.round(value * 100) / 100)).toEqual([0, -1.5, 2, 3]);
    expect(body.shapes[0]!.contains(1.9, 1)).toBe(true);
    expect(body.shapes[1]!.contains(1.9, 1)).toBe(false);
    const near = body.shapes[1]!.nearest(1, -9);
    expect(near.y).toBeCloseTo(-1.5);
  });
});

describePhysics('a hit', (createWorld) => {
  it('is reported with its speed and place', () => {
    const world = createWorld();
    addGround(world);
    const body = world.createBody({ shapes: [ball] }, 'ball', { x: 2, y: -5.5 });
    const hits: Hit<string>[] = [];
    body.onHit((other, hit) => {
      expect(other).toBe('ground');
      hits.push(hit);
    });
    run(world, 120);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.speed).toBeCloseTo(Math.sqrt(2 * 9.81 * 5), 0);
    expect(hits[0]!.normal.y).toBeCloseTo(1);
    expect(hits[0]!.point.x).toBeCloseTo(2);
    expect(hits[0]!.point.y).toBeCloseTo(0, 1);
  });

  it('is told to both, and only when it is fast enough', () => {
    const world = createWorld();
    const ground = addGround(world);
    const log: string[] = [];
    ground.onHit((other) => log.push(other));
    const drop = (name: string, y: number): void => {
      world.createBody({ shapes: [ball] }, name, { x: log.length * 2, y: y - 0.5 });
      run(world, 60);
    };
    drop('fast', -2);
    drop('slow', -0.02);
    expect(log).toEqual(['fast']);
    world.hitSpeed = 100;
    drop('not that fast', -2);
    expect(log).toEqual(['fast']);
  });
});

describePhysics('a one-way platform', (createWorld) => {
  it('lets bodies through from below and holds them from above', () => {
    const world = createWorld();
    world.createBody({ type: 'static', shapes: [{ kind: 'box', width: 6, height: 0.2, oneWay: true }] }, 'platform');
    const body = world.createBody({ shapes: [box] }, 'box', { y: 1 });
    const log: string[] = [];
    record(log, body);
    body.velocity.y = -9;
    let highest = 0;
    for (let i = 0; i < 180; i++) {
      world.step(dt);
      highest = Math.min(highest, body.position.y);
    }
    expect(highest).toBeLessThan(-2);
    expect(body.position.y).toBeCloseTo(-0.6, 1);
    expect(log).toEqual(['box + platform']);
  });

  it('holds a fast body, too', () => {
    const world = createWorld();
    world.createBody({ type: 'static', shapes: [{ kind: 'box', width: 6, height: 0.02, oneWay: true }] }, 'platform');
    const down = world.createBody({ shapes: [{ kind: 'circle', radius: 0.1 }] }, 'down', { y: -5 });
    down.velocity.y = 200;
    const up = world.createBody({ shapes: [{ kind: 'circle', radius: 0.1 }] }, 'up', { x: 2, y: 5 });
    up.velocity.y = -200;
    run(world, 10);
    expect(down.position.y).toBeLessThan(0);
    expect(up.position.y).toBeLessThan(-5);
  });
});

describePhysics('a thick one-way platform', (createWorld) => {
  it('holds bodies however fast they fall, and lets them jump off', () => {
    const world = createWorld();
    world.createBody({ type: 'static', shapes: [{ kind: 'box', width: 200, height: 1, oneWay: true }] }, 'platform', { y: 0.5 });
    const bodies = Array.from({ length: 60 }, (_, index) =>
      world.createBody({ shapes: [index % 2 === 0 ? box : ball] }, `body ${index}`, { x: index * 2 - 60, y: -0.6 - index * 0.13 }),
    );
    run(world, 180);
    for (const body of bodies) expect(body.position.y).toBeCloseTo(-0.5, 1);
    for (const body of bodies) body.velocity.y = -5;
    run(world, 20);
    for (const body of bodies) expect(body.position.y).toBeLessThan(-1.4);
  });
});

describePhysics('another world', (createWorld) => {
  it('takes a body as it is', () => {
    const first = createWorld();
    const second = createWorld({ gravity: [0, 0] });
    const ground = addGround(first);
    second.createBody({ type: 'static', shapes: [{ ...box, category: 'Wall' }] }, 'wall', { x: 2.5, y: -0.5 });
    const body = first.createBody({ shapes: [{ ...box, collidesWith: ['Default', 'Wall'] }] }, 'box', { y: -0.5 });
    const log: string[] = [];
    record(log, body);
    ground.onContactEnd((other) => log.push(`ground - ${other}`));
    run(first, 3);
    body.velocity.x = 1.5;
    body.linearDamping = 0.1;
    second.adopt(body);
    expect(body.alive).toBe(true);
    expect(body.touching).toEqual([]);
    expect(body.velocity.x).toBe(1.5);
    expect([first.stats.bodies, second.stats.bodies]).toEqual([2, 2]);
    run(first, 1);
    expect(first.stats.bodies).toBe(1);
    expect(log).toEqual(['box + ground', 'ground - box']);
    run(second, 90);
    expect(log).toEqual(['box + ground', 'ground - box', 'box + wall']);
    expect(body.position.x).toBeGreaterThan(1);
    first.destroy();
    expect(body.alive).toBe(true);
  });
});
