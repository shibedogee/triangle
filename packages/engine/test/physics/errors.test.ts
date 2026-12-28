import { expect, it } from 'vitest';
import type { BodyDef, ShapeDef } from '../../src/physics/types.ts';
import { ball, box, describePhysics, dt } from './helpers.ts';

describePhysics('a mistake in a shape', (createWorld) => {
  const errorOf = (shape: unknown, def: Partial<BodyDef> = {}): string => {
    const world = createWorld();
    try {
      world.createBody({ shapes: [box, shape as ShapeDef], ...def }, 'body');
      return 'no error';
    } catch (error) {
      expect(world.stats.bodies).toBe(0);
      world.step(dt);
      return (error as Error).message;
    } finally {
      world.destroy();
    }
  };
  const polygon = (...points: [number, number][]): ShapeDef => ({ kind: 'polygon', points });
  const chain = (...points: [number, number][]): ShapeDef => ({ kind: 'chain', points });

  it('is a size that can not be', () => {
    expect(errorOf({ kind: 'box', width: 0, height: 1 })).toBe(
      'shapes[1] (box): width must be between 0.005 and 100000 meters, but is 0.',
    );
    expect(errorOf({ kind: 'box', width: 1, height: NaN })).toMatch(/height .* but is NaN/);
    expect(errorOf({ kind: 'box', width: 1 })).toMatch(/height .* but is undefined/);
    expect(errorOf({ kind: 'circle', radius: -1 })).toMatch(/radius .* but is -1/);
    expect(errorOf({ kind: 'circle', radius: Infinity })).toMatch(/radius .* but is Infinity/);
    expect(errorOf({ kind: 'circle', radius: '1' })).toMatch(/radius .* but is "1"/);
    expect(errorOf({ kind: 'capsule', radius: 1, height: 1.5 })).toMatch(
      /height includes the round ends, so it must be at least twice the radius \(2\), but is 1.5/,
    );
  });

  it('is a polygon that is not convex, or has the wrong points', () => {
    const notConvex = /shapes\[1\] \(polygon\) must be convex/;
    expect(errorOf(polygon([0, 0], [4, 0], [4, 4], [3, 1]))).toMatch(notConvex);
    expect(errorOf(polygon([3, 1], [4, 4], [4, 0], [0, 0]))).toMatch(notConvex);
    // In the wrong order.
    expect(errorOf(polygon([0, 0], [1, 1], [1, 0], [0, 1]))).toMatch(notConvex);
    const star = [0, 2, 4, 1, 3].map((i): [number, number] => [
      Math.sin((i * 2 * Math.PI) / 5),
      Math.cos((i * 2 * Math.PI) / 5),
    ]);
    expect(errorOf(polygon(...star))).toMatch(notConvex);
    expect(errorOf(polygon([0, 0], [1, 0]))).toMatch(/needs 3 to 8 points, but has 2/);
    const many = Array.from({ length: 9 }, (_, i): [number, number] => [Math.cos(i), Math.sin(i)]);
    expect(errorOf(polygon(...many))).toMatch(/needs 3 to 8 points, but has 9/);
    expect(errorOf({ kind: 'polygon' })).toMatch(/needs 3 to 8 points, but has none/);
    expect(errorOf(polygon([0, 0], [1, NaN], [1, 1]))).toMatch(/points\[1\]\[1\] .* but is NaN/);
  });

  it('is a polygon that is too small or too thin', () => {
    expect(errorOf(polygon([0, 0], [0.001, 0], [0, 0.001]))).toMatch(
      /points\[2\] and points\[0\] must be more than 0.005 meters apart/,
    );
    const tooThin = /shapes\[1\] \(polygon\) is too small or too thin/;
    expect(errorOf(polygon([0, 0], [1, 0], [0.5, 0.001]))).toMatch(tooThin);
    expect(errorOf(polygon([0, 0], [1, 0], [2, 0]))).toMatch(tooThin);
  });

  it('is a chain with too few points, or points that are too close', () => {
    const wall = { type: 'static' } as const;
    expect(errorOf(chain([0, 0], [1, 0], [2, 0]), wall)).toMatch(
      /shapes\[1\] \(chain\) needs at least 4 points, but has 3/,
    );
    expect(errorOf(chain([0, 0], [1, 0], [1, 0], [2, 0]), wall)).toMatch(
      /points\[1\] and points\[2\] must be more than 0.005 meters apart/,
    );
    const closed = { ...chain([0, 0], [1, 0], [1, 1], [0, 0]), loop: true };
    expect(errorOf(closed, wall)).toMatch(/points\[3\] and points\[0\]/);
    expect(errorOf({ ...closed, loop: false }, wall)).toBe('no error');
  });

  it('is a chain that is a trigger', () => {
    const points: [number, number][] = [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ];
    expect(errorOf({ kind: 'chain', points, trigger: true }, { type: 'static' })).toMatch(
      /shapes\[1\] \(chain\) can't be a trigger/,
    );
  });

  it('is a material, a place or a category that can not be', () => {
    expect(errorOf({ ...box, density: -1 })).toMatch(/density must be 0 or more, but is -1/);
    expect(errorOf({ ...box, friction: NaN })).toMatch(/friction must be a finite number/);
    expect(errorOf({ ...box, bounce: -0.5 })).toMatch(/bounce must be 0 or more/);
    expect(errorOf({ ...box, offset: [0, NaN] })).toMatch(/offset\[1\] must be a finite number/);
    expect(errorOf({ ...box, angle: Infinity })).toMatch(/angle must be a finite number/);
    expect(errorOf({ ...box, collidesWith: 'Player' })).toMatch(
      /collidesWith must be a list of category names/,
    );
    expect(errorOf({ kind: 'sphere' })).toMatch(/shapes\[1\] \(sphere\) is not a kind of shape/);
  });
});

describePhysics('a mistake with a body or a world', (createWorld) => {
  it('is a dynamic body without mass', () => {
    const world = createWorld();
    expect(() => world.createBody({ shapes: [] }, 'body')).toThrow(
      'A dynamic body needs at least one shape',
    );
    expect(() => world.createBody({ shapes: [{ ...ball, density: 0 }] }, 'body')).toThrow(
      'A dynamic body needs mass',
    );
    expect(world.createBody({ type: 'static', shapes: [] }, 'body').alive).toBe(true);
    expect(world.createBody({ type: 'kinematic', shapes: [] }, 'body').alive).toBe(true);
    // A body that failed leaves nothing behind.
    expect(world.raycast(-5, 0, 5, 0)).toBeNull();
    world.step(dt);
    expect(world.stats).toMatchObject({ bodies: 2, contacts: 0 });
  });

  it('is a number that is not finite', () => {
    const world = createWorld();
    const body = world.createBody({ shapes: [box] }, 'box');
    const finite = (name: string): RegExp => new RegExp(`${name} must be a finite number`);
    expect(() => (body.position.x = NaN)).toThrow(finite('position.x'));
    expect(() => (body.position.y = Infinity)).toThrow(finite('position.y'));
    expect(() => (body.velocity.x = NaN)).toThrow(finite('velocity.x'));
    // Too large for a 32-bit float.
    expect(() => (body.velocity.y = 1e39)).toThrow(finite('velocity.y'));
    expect(() => (body.rotation = NaN)).toThrow(finite('rotation'));
    expect(() => (body.angularVelocity = NaN)).toThrow(finite('angularVelocity'));
    expect(() => (body.gravityScale = NaN)).toThrow(finite('gravityScale'));
    expect(() => body.teleport(0, NaN)).toThrow(finite('y'));
    expect(() => body.teleport(0, 0, NaN)).toThrow(finite('rotation'));
    expect(() => body.applyForce(NaN, 0)).toThrow(finite('force x'));
    expect(() => body.applyImpulse(0, NaN)).toThrow(finite('impulse y'));
    expect(() => body.applyTorque(NaN)).toThrow(finite('torque'));
    expect(() => (world.gravity.y = NaN)).toThrow(finite('gravity.y'));
    expect(() => world.raycast(0, 0, NaN, 0)).toThrow(/must be a finite number/);
    expect(() => createWorld({ gravity: [0, NaN] })).toThrow(finite('gravity\\[1\\]'));
    expect(world.gravity.y).toBe(9.81);

    world.step(dt);
    expect(body.position.y).toBeGreaterThan(0);
    expect(body.position.y).toBeLessThan(0.01);
  });

  it('is a definition with a wrong value', () => {
    const world = createWorld();
    const create = (def: Partial<BodyDef>, pose = {}) =>
      () => world.createBody({ shapes: [box], ...def }, 'body', pose);
    expect(create({}, { x: NaN })).toThrow('x must be a finite number, but is NaN');
    expect(create({ linearDamping: -1 })).toThrow('linearDamping must be 0 or more, but is -1');
    expect(create({ angularDamping: NaN })).toThrow('angularDamping must be a finite number');
    expect(create({ gravityScale: Infinity })).toThrow('gravityScale must be a finite number');
    expect(create({ type: 'ghost' as never })).toThrow(
      'type must be static, kinematic or dynamic, but is "ghost"',
    );
    expect(() => createWorld({ subSteps: 0 })).toThrow('subSteps must be a whole number');
    expect(() => createWorld({ subSteps: 1.5 })).toThrow('subSteps must be a whole number');
  });

  it('is a step that takes no time', () => {
    const world = createWorld();
    for (const seconds of [0, -1, 1e-50]) {
      expect(() => world.step(seconds)).toThrow(/dt must be above 0 seconds/);
    }
    expect(() => world.step(NaN)).toThrow('dt must be a finite number, but is NaN');
  });
});
