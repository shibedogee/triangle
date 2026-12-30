import { expect, it } from 'vitest';
import type { Body, JointDef, PhysicsWorld } from '../../src/physics/types.ts';
import { ball, box, describePhysics, dt, run } from './helpers.ts';

const small = { ...box, width: 0.2, height: 0.2 } as const;

describePhysics('a joint', (createWorld) => {
  const pair = (world: PhysicsWorld<string>, x: number, y = 0): [Body<string>, Body<string>] => [
    world.createBody({ type: 'static', shapes: [small] }, 'a'),
    world.createBody({ shapes: [small] }, 'b', { x, y }),
  ];

  it('is a hinge with a motor and limits', () => {
    const world = createWorld({ gravity: [0, 0] });
    const a = world.createBody({ type: 'static', shapes: [small] }, 'a');
    const b = world.createBody({ shapes: [box] }, 'b', { x: 2 });
    const joint = world.join({ kind: 'revolute', a, b, motor: { speed: 1, maxTorque: 50 } });
    expect(joint).toMatchObject({ kind: 'revolute', a: 'a', b: 'b', alive: true, motorSpeed: 1 });
    expect(joint.value).toBeCloseTo(0);
    run(world, 60);
    expect(joint.value).toBeCloseTo(1, 1);
    expect(Math.atan2(b.position.y, b.position.x)).toBeCloseTo(joint.value, 1);
    expect(Math.hypot(b.position.y, b.position.x)).toBeCloseTo(2, 1);
    joint.motorSpeed = -2;
    joint.limits = [-0.5, 0.5];
    run(world, 120);
    expect(joint.value).toBeCloseTo(-0.5, 1);
    expect(joint.limits).toEqual([-0.5, 0.5]);
    joint.limits = null;
    run(world, 30);
    expect(joint.value).toBeLessThan(-1);
  });

  it('turns `a` against the world when there is no `b`', () => {
    const world = createWorld({ gravity: [0, 0] });
    const wheel = world.createBody({ shapes: [ball] }, 'wheel', { x: 3, y: 1, rotation: 0.5 });
    const joint = world.join({ kind: 'revolute', a: wheel, b: null, motor: { speed: 1, maxTorque: 1000 } });
    expect(joint.b).toBeNull();
    expect(joint.value).toBeCloseTo(0);
    run(world, 60);
    expect(joint.value).toBeCloseTo(1, 2);
    expect(wheel.rotation).toBeCloseTo(1.5, 2);
    expect(wheel.position.x).toBeCloseTo(3, 2);
  });

  it('is a rod, a rope and a spring', () => {
    const world = createWorld();
    const [a, rod] = pair(world, 0, 2);
    const joint = world.join({ kind: 'distance', a, b: rod });
    expect(joint.length).toBeCloseTo(2);
    run(world, 60);
    expect(joint.value).toBeCloseTo(2, 1);
    expect(joint.force).toBeCloseTo(rod.mass * 9.81, 1);
    joint.length = 3;
    run(world, 60);
    expect(rod.position.y).toBeCloseTo(3, 1);

    const bob = world.createBody({ shapes: [small] }, 'bob', { x: 5, y: 1 });
    const rope = world.join({ kind: 'distance', a: bob, b: null, anchorB: [5, 0], limits: [0, 4] });
    expect(rope.value).toBeCloseTo(1);
    run(world, 200);
    expect(rope.value).toBeCloseTo(4, 1);
    rope.limits = [0, 2];
    run(world, 200);
    expect(rope.value).toBeCloseTo(2, 1);

    const spring = world.createBody({ shapes: [small] }, 'spring', { x: 9, y: 2 });
    const soft = world.join({ kind: 'distance', a: spring, b: null, anchorB: [9, 0], spring: { hertz: 1, damping: 0 } });
    let farthest = 0;
    for (let i = 0; i < 60; i++) {
      world.step(dt);
      farthest = Math.max(farthest, soft.value);
    }
    expect(farthest).toBeGreaterThan(2.3);
  });

  it('slides along a line', () => {
    const world = createWorld();
    const lift = world.createBody({ shapes: [box] }, 'lift', { x: 1, y: 5 });
    const joint = world.join({
      kind: 'prismatic',
      a: lift,
      b: null,
      axis: [0, -1],
      limits: [0, 3],
      motor: { speed: 2, maxForce: 1000 },
    });
    run(world, 30);
    expect(joint.value).toBeCloseTo(1, 1);
    expect(lift.position.y).toBeCloseTo(4, 1);
    expect(lift.position.x).toBeCloseTo(1, 2);
    run(world, 120);
    expect(lift.position.y).toBeCloseTo(2, 1);
  });

  it('holds two bodies together, and drives a wheel', () => {
    const world = createWorld();
    const [a, b] = pair(world, 1);
    world.join({ kind: 'weld', a, b });
    run(world, 60);
    expect(b.position.x).toBeCloseTo(1, 1);
    expect(b.position.y).toBeCloseTo(0, 1);

    const ground = { type: 'static', shapes: [{ kind: 'box', width: 50, height: 1 }] } as const;
    world.createBody(ground, 'ground', { y: 5 });
    const car = world.createBody({ shapes: [{ kind: 'box', width: 2, height: 0.5 }] }, 'car', { y: 3.6 });
    const wheels = [-0.8, 0.8].map((x) => {
      const wheel = world.createBody({ shapes: [{ kind: 'circle', radius: 0.3, friction: 1 }] }, 'wheel', { x, y: 4.1 });
      return world.join({
        kind: 'wheel',
        a: car,
        b: wheel,
        anchorA: [x, 0.5],
        limits: [-0.2, 0.2],
        motor: { speed: 10, maxTorque: 20 },
        spring: { hertz: 4, damping: 0.7 },
      });
    });
    run(world, 120);
    expect(car.position.x).toBeGreaterThan(2);
    expect(Math.abs(wheels[0]!.value)).toBeLessThan(0.2);
  });

  it('pulls a body to a place', () => {
    const world = createWorld();
    const body = world.createBody({ shapes: [box] }, 'box');
    const joint = world.join({ kind: 'mouse', a: body, b: null, anchorA: [0, -0.5], target: [0, -0.5] });
    joint.setTarget(3, -2);
    expect(joint.ends).toEqual([{ x: 0, y: -0.5 }, { x: 3, y: -2 }]);
    run(world, 60);
    expect(joint.ends[0].x).toBeCloseTo(3, 1);
    const { x, y } = body.position;
    expect(x + 0.5 * Math.sin(body.rotation)).toBeCloseTo(3, 1);
    expect(y - 0.5 * Math.cos(body.rotation)).toBeCloseTo(-2, 1);
    run(world, 600);
    expect(body.position.y).toBeCloseTo(-1.5, 1);
    expect(body.awake).toBe(false);
    joint.destroy();
    run(world, 30);
    expect(body.position.y).toBeGreaterThan(-1);
  });

  it('knows where it holds its bodies, and they know it', () => {
    const world = createWorld({ gravity: [0, 0] });
    const a = world.createBody({ shapes: [box] }, 'a', { x: 2, y: 1, rotation: Math.PI / 2 });
    const b = world.createBody({ shapes: [small] }, 'b', { x: 5, y: 1 });
    const rod = world.join({ kind: 'distance', a, b, anchorA: [0.5, 0], anchorB: [0, 0.1] });
    const hinge = world.join({ kind: 'revolute', a: b, b: null, anchorA: [0.1, 0] });
    expect(rod.ends).toEqual([{ x: expect.closeTo(2, 5), y: expect.closeTo(1.5, 5) }, { x: 5, y: 1.1 }]);
    expect(hinge.ends).toEqual([{ x: 5.1, y: 1 }, { x: 5.1, y: 1 }]);
    expect([a.joints, b.joints]).toEqual([[rod], [rod, hinge]]);
    a.teleport(3, 1, 0);
    expect(rod.ends[0]).toEqual({ x: 3.5, y: 1 });
    rod.destroy();
    expect([a.joints, b.joints]).toEqual([[], [hinge]]);
  });

  it('breaks', () => {
    const world = createWorld();
    const [a, b] = pair(world, 0, 1);
    const joint = world.join({ kind: 'distance', a, b, breakForce: b.mass * 9.81 * 3 });
    let broken = 0;
    joint.onBreak(() => (broken += 1));
    run(world, 60);
    expect(joint.alive).toBe(true);
    b.applyForce(0, 100);
    run(world, 2);
    expect(broken).toBe(1);
    expect(joint.alive).toBe(false);
    expect(joint.force).toBe(0);
    run(world, 30);
    expect(b.position.y).toBeGreaterThan(1.5);
  });

  it('ends with its bodies', () => {
    const world = createWorld();
    const [a, b] = pair(world, 0, 1);
    const first = world.join({ kind: 'distance', a, b });
    const c = world.createBody({ shapes: [small] }, 'c', { y: 2 });
    const second = world.join({ kind: 'distance', a: b, b: c });
    b.destroy();
    expect([first.alive, second.alive]).toEqual([false, false]);
    expect(first.value).toBeCloseTo(1);
    first.destroy();
    run(world, 2);
    const third = world.join({ kind: 'distance', a, b: c });
    world.destroy();
    expect(third.alive).toBe(false);
    third.limits = [0, 1];
  });

  it('names what is wrong with it', () => {
    const world = createWorld();
    const [a, b] = pair(world, 1);
    const other = createWorld().createBody({ shapes: [box] }, 'other');
    const errorOf = (def: unknown): string => {
      try {
        world.join(def as JointDef<Body<string>>);
        return 'no error';
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(errorOf({ kind: 'weld', a, b: a })).toMatch(/the same body/);
    expect(errorOf({ kind: 'weld', a, b: other })).toMatch(/b must be a body that is in this/);
    expect(errorOf({ kind: 'glue', a, b })).toMatch(/kind must be revolute, .*, but is "glue"/);
    expect(errorOf({ kind: 'prismatic', a, b, axis: [0, 0] })).toMatch(/axis must have a direction/);
    expect(errorOf({ kind: 'revolute', a, b, limits: [0, 9] })).toMatch(/between -3.1 and 3.1/);
    expect(errorOf({ kind: 'revolute', a, b, limits: [1, 0] })).toMatch(/from the smaller/);
    expect(errorOf({ kind: 'mouse', a, b: null, target: [0, 0] })).toMatch(/only pull a dynamic/);
    const joint = world.join({ kind: 'weld', a, b });
    expect(() => (joint.motorSpeed = 1)).toThrow(/has no motor/);
    expect(() => (joint.limits = [0, 1])).toThrow(/can't have limits/);
    expect(() => joint.setTarget(0, 0)).toThrow(/has no target/);
  });
});
