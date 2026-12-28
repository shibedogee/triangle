import { expect, it } from 'vitest';
import type { Pose } from '../../src/physics/types.ts';
import { addGround, ball, box, describePhysics, dt, run } from './helpers.ts';

describePhysics('bodies', (createWorld) => {
  it('fall with gravity', () => {
    const world = createWorld();
    const body = world.createBody({ shapes: [box] }, 'box', { x: 3, y: -10 });
    run(world, 60);
    expect(body.velocity.y).toBeCloseTo(9.81, 3);
    expect(body.position.y).toBeCloseTo(-10 + 9.81 / 2, 1);
    expect(body.position.x).toBe(3);
  });

  it('come to rest on the ground', () => {
    const world = createWorld();
    addGround(world);
    const body = world.createBody({ shapes: [box] }, 'box', { y: -3 });
    run(world, 180);
    expect(body.position.y).toBeCloseTo(-0.5, 2);
    expect(body.velocity.y).toBeCloseTo(0, 3);
    expect(body.rotation).toBeCloseTo(0, 3);
  });

  it('bounce as high as their bounce says', () => {
    const world = createWorld();
    addGround(world);
    const highest = (bounce: number): number => {
      const body = world.createBody({ shapes: [{ ...ball, bounce }] }, 'ball', { y: -3 });
      while (body.velocity.y >= 0 && body.position.y < -0.51) world.step(dt);
      run(world, 2);
      let top = 0;
      for (let i = 0; i < 90; i++) {
        world.step(dt);
        top = Math.min(top, body.position.y);
      }
      body.destroy();
      return -top - 0.5;
    };
    expect(highest(0)).toBeCloseTo(0, 1);
    // The height goes with the square of the speed: a ball that fell 2.5 m.
    expect(highest(0.5)).toBeGreaterThan(2.5 * 0.25 * 0.85);
    expect(highest(0.5)).toBeLessThan(2.5 * 0.25 * 1.15);
    expect(highest(1)).toBeGreaterThan(2.5 * 0.85);
    expect(highest(1)).toBeLessThan(2.5 * 1.05);
  });

  it('slide until friction stops them', () => {
    const slide = (friction: number): number => {
      const world = createWorld();
      addGround(world, { width: 100, friction });
      const body = world.createBody({ shapes: [{ ...box, friction }] }, 'box', { y: -0.5 });
      body.velocity.x = 4;
      run(world, 120);
      return body.position.x;
    };
    // v² / (2 * friction * g)
    expect(slide(0.4)).toBeCloseTo(16 / (2 * 0.4 * 9.81), 1);
    expect(slide(0)).toBeCloseTo(8, 1);
  });

  it('change their velocity by impulse / mass at once', () => {
    const world = createWorld();
    const body = world.createBody({ shapes: [{ ...box, density: 2 }] }, 'box');
    expect(body.mass).toBeCloseTo(2, 5);
    body.applyImpulse(6, -8);
    expect(body.velocity.x).toBeCloseTo(3, 5);
    expect(body.velocity.y).toBeCloseTo(-4, 5);
    body.applyImpulse(-6, 8);
    expect(body.velocity).toMatchObject({ x: 0, y: 0 });
  });

  it('feel a force and a torque for one step', () => {
    const world = createWorld({ gravity: [0, 0] });
    const body = world.createBody({ shapes: [{ ...box, density: 2 }] }, 'box');
    body.applyForce(120, 0);
    body.applyTorque(2);
    expect(body.velocity.x).toBe(0);
    world.step(dt);
    expect(body.velocity.x).toBeCloseTo((120 / 2) * dt, 4);
    // A square's inertia is mass * side² / 6.
    expect(body.angularVelocity).toBeCloseTo((2 / (2 / 6)) * dt, 3);
    world.step(dt);
    expect(body.velocity.x).toBeCloseTo((120 / 2) * dt, 4);
  });

  it('read and write their velocity through live views', () => {
    const world = createWorld({ gravity: [0, 0] });
    const body = world.createBody({ shapes: [box] }, 'box');
    const { velocity, position } = body;
    velocity.x = 5;
    velocity.y = -2;
    body.angularVelocity = 1;
    run(world, 60);
    expect(position.x).toBeCloseTo(5, 3);
    expect(position.y).toBeCloseTo(-2, 3);
    expect(body.rotation).toBeCloseTo(1, 3);
    velocity.x += 1;
    expect(body.velocity.x).toBeCloseTo(6, 5);
    expect(body.velocity.y).toBeCloseTo(-2, 5);
  });

  it('keep their rotation when it is fixed', () => {
    const world = createWorld();
    addGround(world);
    const tilted = { x: 0, y: -2, rotation: 0.5 };
    const fixed = world.createBody({ shapes: [box], fixedRotation: true }, 'fixed', tilted);
    const free = world.createBody({ shapes: [box] }, 'free', { ...tilted, x: 5 });
    fixed.angularVelocity = 3;
    expect(fixed.angularVelocity).toBe(0);
    run(world, 120);
    expect(fixed.rotation).toBeCloseTo(0.5, 5);
    expect(free.rotation).not.toBeCloseTo(0.5, 1);
  });

  it('that are kinematic move by their velocity alone and push others', () => {
    const world = createWorld();
    const lift = world.createBody(
      { type: 'kinematic', shapes: [{ kind: 'box', width: 4, height: 1 }] },
      'lift',
    );
    const cargo = world.createBody({ shapes: [box] }, 'cargo', { y: -1 });
    expect(lift.mass).toBe(0);
    lift.applyImpulse(100, 0);
    lift.applyForce(100, 0);
    run(world, 60);
    expect(lift.position).toMatchObject({ x: 0, y: 0 });
    expect(cargo.position.y).toBeCloseTo(-1, 2);
    lift.velocity.y = -2;
    run(world, 60);
    expect(lift.position.y).toBeCloseTo(-2, 3);
    expect(cargo.position.y).toBeCloseTo(-3, 1);
  });

  it('that are static never move', () => {
    const world = createWorld();
    const wall = world.createBody({ type: 'static', shapes: [box] }, 'wall', { x: 1, y: 2 });
    wall.velocity.x = 5;
    wall.applyImpulse(5, 5);
    run(world, 10);
    expect(wall.velocity.x).toBe(0);
    expect(wall.position).toMatchObject({ x: 1, y: 2 });
    wall.position.x = 7;
    expect(wall.position.x).toBe(7);
  });

  it('follow their gravity scale and damping', () => {
    const world = createWorld();
    const balloon = world.createBody({ shapes: [ball], gravityScale: -1 }, 'balloon');
    const feather = world.createBody({ shapes: [ball], linearDamping: 5 }, 'feather', { x: 5 });
    const top = world.createBody({ shapes: [ball], angularDamping: 2 }, 'top', { x: 10 });
    top.angularVelocity = 10;
    run(world, 60);
    expect(balloon.velocity.y).toBeCloseTo(-9.81, 3);
    expect(feather.velocity.y).toBeLessThan(2.1);
    expect(top.angularVelocity).toBeCloseTo(10 * Math.exp(-2), 0);
    expect(balloon.gravityScale).toBe(-1);
    balloon.gravityScale = 0;
    expect(balloon.gravityScale).toBe(0);
    run(world, 60);
    expect(balloon.velocity.y).toBeCloseTo(-9.81, 3);
  });

  it('that are bullets do not pass through thin moving bodies', () => {
    const shoot = (bullet: boolean): number => {
      const world = createWorld({ gravity: [0, 0] });
      const plate = { kind: 'box', width: 0.1, height: 4, density: 100 } as const;
      world.createBody({ shapes: [plate] }, 'plate', { x: 8 });
      const shot = world.createBody({ shapes: [{ kind: 'circle', radius: 0.05 }], bullet }, 'shot');
      shot.velocity.x = 300;
      run(world, 5);
      return shot.position.x;
    };
    expect(shoot(false)).toBeGreaterThan(20);
    expect(shoot(true)).toBeLessThan(8.5);
  });

  it('never pass through static ones', () => {
    const world = createWorld({ gravity: [0, 0] });
    const wall = { kind: 'box', width: 0.1, height: 4 } as const;
    world.createBody({ type: 'static', shapes: [wall] }, 'wall', { x: 8 });
    const shot = world.createBody({ shapes: [{ kind: 'circle', radius: 0.05 }] }, 'shot');
    shot.velocity.x = 300;
    run(world, 5);
    expect(shot.position.x).toBeLessThan(8);
  });

  it('read a rotation back as it was set', () => {
    const world = createWorld();
    const body = world.createBody({ shapes: [box] }, 'box', { rotation: 0.3 });
    expect(body.rotation).toBeCloseTo(0.3, 6);
    for (const angle of [-3, -1.234, 0, 0.5, Math.PI / 2, 3.1]) {
      body.rotation = angle;
      expect(body.rotation).toBeCloseTo(angle, 6);
    }
    body.rotation = 2 * Math.PI + 1;
    expect(body.rotation).toBeCloseTo(1, 5);
  });
});

describePhysics('teleport and interpolate', (createWorld) => {
  const drawn = (body: { interpolate(alpha: number, out: Pose): void }, alpha: number): Pose => {
    const out = { x: 0, y: 0, rotation: 0 };
    body.interpolate(alpha, out);
    return out;
  };

  it('blends the last two steps', () => {
    const world = createWorld({ gravity: [0, 0] });
    const body = world.createBody({ shapes: [box] }, 'box');
    body.velocity.x = 60;
    body.velocity.y = -30;
    body.angularVelocity = 6;
    run(world, 3);
    expect(drawn(body, 0).x).toBeCloseTo(2, 4);
    expect(drawn(body, 1).x).toBeCloseTo(3, 4);
    expect(drawn(body, 0.25).x).toBeCloseTo(2.25, 4);
    expect(drawn(body, 0.5).y).toBeCloseTo(-1.25, 4);
    expect(drawn(body, 0.5).rotation).toBeCloseTo(0.25, 3);
  });

  it('does not blend across a teleport', () => {
    const world = createWorld({ gravity: [0, 0] });
    const body = world.createBody({ shapes: [box] }, 'box');
    body.velocity.x = 60;
    run(world, 2);
    body.teleport(100, 50, 1);
    for (const alpha of [0, 0.5, 1]) {
      const pose = drawn(body, alpha);
      expect(pose.x).toBe(100);
      expect(pose.y).toBe(50);
      expect(pose.rotation).toBeCloseTo(1, 6);
    }
    world.step(dt);
    expect(drawn(body, 0).x).toBe(100);
    expect(drawn(body, 0.5).x).toBeCloseTo(100.5, 3);
    // Also when the new place has the same x as the current one.
    body.teleport(body.position.x, 0);
    expect(drawn(body, 0).x).toBe(body.position.x);
  });

  it('keeps blending what a teleport leaves alone', () => {
    const world = createWorld({ gravity: [0, 0] });
    const body = world.createBody({ shapes: [box] }, 'box');
    body.velocity.x = 60;
    body.velocity.y = 60;
    body.angularVelocity = 6;
    run(world, 2);
    body.position.x = 10;
    expect(drawn(body, 0.5).x).toBe(10);
    expect(drawn(body, 0.5).y).toBeCloseTo(1.5, 4);
    body.teleport(0, 0);
    expect(drawn(body, 0.5).y).toBe(0);
    expect(drawn(body, 0.5).rotation).toBeCloseTo(0.15, 3);
    body.rotation = 2;
    expect(drawn(body, 0.5).rotation).toBeCloseTo(2, 5);
  });

  it('turns the short way round at half a turn', () => {
    const world = createWorld({ gravity: [0, 0] });
    for (const direction of [1, -1]) {
      const start = direction * (Math.PI - 0.05);
      const pose = { x: 5 * direction, rotation: start };
      const body = world.createBody({ shapes: [box] }, 'box', pose);
      body.angularVelocity = direction * 6;
      world.step(dt);
      expect(Math.sign(body.rotation)).toBe(-direction);
      for (const alpha of [0, 0.25, 0.75, 1]) {
        const { rotation } = drawn(body, alpha);
        expect(Math.cos(rotation - (start + direction * 0.1 * alpha))).toBeCloseTo(1, 6);
        expect(Math.abs(rotation)).toBeLessThanOrEqual(Math.PI);
      }
    }
  });

  it('stands still for bodies that sleep or stopped', () => {
    const world = createWorld();
    addGround(world);
    const body = world.createBody({ shapes: [box] }, 'box', { y: -0.6 });
    body.velocity.x = 3;
    while (body.awake) world.step(dt);
    const { x, y } = body.position;
    expect(x).toBeGreaterThan(0.5);
    expect(drawn(body, 0).x).toBeCloseTo(x, 4);
    for (let i = 0; i < 3; i++) {
      world.step(dt);
      for (const alpha of [0, 0.5, 1]) expect(drawn(body, alpha)).toMatchObject({ x, y });
    }
  });

  it('keeps the velocity of a teleported body', () => {
    const world = createWorld({ gravity: [0, 0] });
    const body = world.createBody({ shapes: [box] }, 'box');
    body.velocity.x = 3;
    body.teleport(10, 10);
    expect(body.velocity.x).toBe(3);
    run(world, 60);
    expect(body.position.x).toBeCloseTo(13, 3);
  });
});

describePhysics('sleep', (createWorld) => {
  const settle = (): ReturnType<typeof setUp> => {
    const scene = setUp();
    run(scene.world, 120);
    expect(scene.body.awake).toBe(false);
    return scene;
  };
  const setUp = () => {
    const world = createWorld();
    const ground = addGround(world);
    const body = world.createBody({ shapes: [box] }, 'box', { y: -0.5 });
    return { world, ground, body };
  };

  it('starts when a body rests, and stops its speed', () => {
    const { body } = settle();
    expect(body.velocity).toMatchObject({ x: 0, y: 0 });
  });

  it('never starts for a body that may not sleep', () => {
    const { world } = setUp();
    const restless = world.createBody({ shapes: [box], canSleep: false }, 'box', { x: 5, y: -0.5 });
    run(world, 200);
    expect(restless.awake).toBe(true);
  });

  it('ends with a velocity, a force, an impulse, a torque or a new gravity scale', () => {
    for (const wake of [
      ({ body }) => (body.velocity.x = 5),
      ({ body }) => (body.angularVelocity = 1),
      ({ body }) => body.applyForce(1, 0),
      ({ body }) => body.applyImpulse(1, 0),
      ({ body }) => body.applyTorque(1),
      ({ body }) => (body.gravityScale = 2),
      ({ body }) => (body.awake = true),
    ] as ((scene: ReturnType<typeof setUp>) => unknown)[]) {
      const scene = settle();
      wake(scene);
      expect(scene.body.awake).toBe(true);
    }
  });

  it('ends when the body or what it rests on is moved', () => {
    const moved = settle();
    moved.body.position.y = -5;
    run(moved.world, 30);
    expect(moved.body.velocity.y).toBeGreaterThan(4);

    const dropped = settle();
    dropped.ground.position.y = 10;
    run(dropped.world, 30);
    expect(dropped.body.velocity.y).toBeGreaterThan(4);

    const bereft = settle();
    bereft.ground.destroy();
    run(bereft.world, 30);
    expect(bereft.body.velocity.y).toBeGreaterThan(4);
  });

  it('ends when gravity changes, but not when it is set to the same', () => {
    const { world, body } = settle();
    world.gravity.y = 9.81;
    expect(body.awake).toBe(false);
    world.gravity.y = -9.81;
    run(world, 30);
    expect(world.gravity).toMatchObject({ x: 0, y: -9.81 });
    expect(body.velocity.y).toBeLessThan(-4);
  });

  it('spreads to the bodies that touch, with their speed', () => {
    const { world, body } = setUp();
    const upper = world.createBody({ shapes: [box] }, 'upper', { y: -1.5 });
    run(world, 10);
    upper.velocity.x = 0.5;
    body.awake = false;
    expect(upper.awake).toBe(false);
    expect(upper.velocity.x).toBe(0);
    upper.awake = true;
    expect(body.awake).toBe(true);
  });
});
