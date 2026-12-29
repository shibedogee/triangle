import { expect, it } from 'vitest';
import type { Mover, PhysicsWorld, ShapeDef } from '../../src/physics/types.ts';
import { addGround, box, describePhysics, dt } from './helpers.ts';

/** Gravity is 25 m/s², the capsule 1 m high and 0.5 m wide. */
class Walker {
  readonly position: { x: number; y: number };
  readonly velocity = { x: 0, y: 0 };
  readonly mover: Mover<string>;
  readonly #world: PhysicsWorld<string>;

  constructor(world: PhysicsWorld<string>, x: number, y: number) {
    this.#world = world;
    this.position = { x, y };
    this.mover = world.createMover({ radius: 0.25, height: 1 });
  }

  walk(speed: number, steps: number): void {
    for (let i = 0; i < steps; i++) {
      this.velocity.x = speed;
      this.velocity.y += 25 * dt;
      this.mover.move(this.position, this.velocity, dt);
      this.#world.step(dt);
    }
  }
}

describePhysics('a mover', (createWorld) => {
  const wall = (world: PhysicsWorld<string>, name: string, x: number, y: number, shape: ShapeDef) =>
    world.createBody({ type: 'static', shapes: [shape] }, name, { x, y });

  it('falls, stands, walks and stops at a wall', () => {
    const world = createWorld();
    addGround(world);
    wall(world, 'wall', 3, -1, { kind: 'box', width: 1, height: 2 });
    const walker = new Walker(world, 0, -3);
    walker.walk(0, 10);
    expect(walker.mover.grounded).toBe(false);
    walker.walk(0, 50);
    expect(walker.mover).toMatchObject({ grounded: true, onWall: false, ground: 'ground' });
    expect(walker.position.y).toBeCloseTo(-0.5, 1);
    expect(walker.velocity.y).toBe(0);
    expect(walker.mover.groundNormal.y).toBeCloseTo(-1);
    walker.walk(2, 30);
    expect(walker.position.x).toBeCloseTo(1, 1);
    walker.walk(2, 60);
    expect(walker.mover.onWall).toBe(true);
    expect(walker.velocity.x).toBeCloseTo(0);
    expect(walker.position.x).toBeCloseTo(2.25, 1);
    walker.walk(-2, 1);
    expect(walker.mover.onWall).toBe(false);
  });

  it('jumps and hits a ceiling', () => {
    const world = createWorld();
    addGround(world);
    wall(world, 'ceiling', 0, -2.5, { kind: 'box', width: 5, height: 1 });
    const walker = new Walker(world, 0, -0.5);
    walker.walk(0, 5);
    walker.velocity.y = -9;
    let touched = false;
    for (let i = 0; i < 30; i++) {
      walker.walk(1, 1);
      touched ||= walker.mover.onCeiling;
    }
    expect(touched).toBe(true);
    walker.walk(0, 30);
    expect(walker.mover.grounded).toBe(true);
  });

  it('walks up and down a slope at its own speed, and not up a steep one', () => {
    const world = createWorld();
    const hill: ShapeDef = {
      kind: 'chain',
      points: [[-20, 0], [0, 0], [4, -2], [8, 0], [12, 0], [13, -4], [30, -4]],
    };
    wall(world, 'hill', 0, 0, hill);
    const walker = new Walker(world, -1, -0.5);
    walker.walk(0, 5);
    const start = walker.position.x;
    walker.walk(3, 60);
    expect(walker.mover.grounded).toBe(true);
    // 3 m along the ground: one flat, two up.
    expect(walker.position.x - start).toBeGreaterThan(2.7);
    let lost = 0;
    for (let i = 0; i < 160; i++) {
      walker.walk(3, 1);
      if (!walker.mover.grounded) lost += 1;
    }
    expect(lost).toBe(0);
    expect(walker.position.y).toBeCloseTo(-0.5, 1);
    walker.walk(3, 180);
    expect(walker.position.x).toBeLessThan(12.5);
    walker.walk(0, 30);
    expect(walker.position.y).toBeCloseTo(-0.5, 1);
    expect(walker.mover.grounded).toBe(true);
    const { x } = walker.position;
    walker.walk(0, 60);
    expect(walker.position.x).toBeCloseTo(x, 2);
  });

  it('jumps through a one-way platform, stands on it and drops through', () => {
    const world = createWorld();
    addGround(world);
    wall(world, 'platform', 0, -2, { kind: 'box', width: 4, height: 0.2, oneWay: true });
    const walker = new Walker(world, 0, -0.5);
    walker.walk(0, 5);
    walker.velocity.y = -12;
    walker.walk(0.5, 60);
    expect(walker.mover.ground).toBe('platform');
    expect(walker.position.y).toBeCloseTo(-2.6, 1);
    walker.mover.dropThrough();
    walker.walk(0, 60);
    expect(walker.mover.ground).toBe('ground');
  });

  it('is carried by moving ground and pushes bodies', () => {
    const world = createWorld();
    const lift = world.createBody({ type: 'kinematic', shapes: [{ kind: 'box', width: 3, height: 1 }] }, 'lift', { y: 0.5 });
    const walker = new Walker(world, 0, -0.5);
    walker.walk(0, 5);
    lift.velocity.x = 1;
    lift.velocity.y = -1;
    const { x, y } = walker.position;
    walker.walk(0, 60);
    expect(walker.mover.ground).toBe('lift');
    expect(walker.position.x - x).toBeCloseTo(1, 1);
    expect(walker.position.y - y).toBeCloseTo(-1, 1);

    const other = createWorld();
    addGround(other);
    const crate = other.createBody({ shapes: [box] }, 'crate', { x: 1.5, y: -0.5 });
    const pusher = new Walker(other, 0, -0.5);
    pusher.walk(2, 90);
    expect(crate.position.x).toBeGreaterThan(2.2);
    expect(pusher.position.x).toBeGreaterThan(1.4);
  });

  it('goes through triggers, other categories and its own body', () => {
    const world = createWorld();
    addGround(world, { category: 'Ground' });
    wall(world, 'zone', 1, -0.5, { ...box, trigger: true });
    wall(world, 'bush', 2, -0.5, { ...box, category: 'Bush' });
    const own = world.createBody({ type: 'kinematic', shapes: [{ ...box, category: 'Ground' }] }, 'own', { x: 3, y: -0.5 });
    const mover = world.createMover({ radius: 0.25, height: 1, collidesWith: ['Ground'] });
    const position = { x: 0, y: -0.5 };
    for (let i = 0; i < 120; i++) mover.move(position, { x: 2, y: 1 }, dt, own);
    expect(position.x).toBeCloseTo(4, 1);
  });

  it('checks its size', () => {
    const world = createWorld();
    expect(() => world.createMover({ radius: 1, height: 1 })).toThrow(/at least twice the radius/);
    expect(() => world.createMover({ maxSlope: 2 })).toThrow(/maxSlope must be below/);
  });
});
