import { readFileSync } from 'node:fs';
import { bodyState, loadBox2D, type Box2DFlavor } from '@triangle/box2d';
import { describe, expect, it } from 'vitest';
import type { Body, ShapeDef } from '../../src/physics/types.ts';
import { World } from '../../src/physics/world.ts';
import { addGround, ball, box, describePhysics, dt, flavors, load, record, run } from './helpers.ts';

describePhysics('raycast', (createWorld) => {
  const wall = { type: 'static', shapes: [box] } as const;

  it('finds the nearest shape', () => {
    const world = createWorld();
    world.createBody(wall, 'far', { x: 8 });
    const near = world.createBody(
      { type: 'static', shapes: [{ ...ball, offset: [0, 9] }, box] },
      'near',
      { x: 4 },
    );
    const hit = world.raycast(-1, 0.25, 9, 0.25)!;
    expect(hit.other).toBe('near');
    expect(hit.body).toBe(near);
    expect(hit.shape).toBe(1);
    expect(hit.x).toBeCloseTo(3.5, 5);
    expect(hit.y).toBeCloseTo(0.25, 5);
    expect(hit.normal.x).toBeCloseTo(-1, 5);
    expect(hit.normal.y).toBeCloseTo(0, 5);
    expect(hit.distance).toBeCloseTo(4.5, 5);
    expect(world.raycast(20, 0, 5, 0)!.other).toBe('far');
  });

  it('finds nothing beyond its end, beside it or without a length', () => {
    const world = createWorld();
    world.createBody(wall, 'wall', { x: 4 });
    expect(world.raycast(0, 0, 3.4, 0)).toBeNull();
    expect(world.raycast(0, 0, 3.6, 0)).not.toBeNull();
    expect(world.raycast(0, 2, 9, 2)).toBeNull();
    expect(world.raycast(4, 0, 4, 0)).toBeNull();
  });

  it('ignores triggers and the shape it starts in', () => {
    const world = createWorld();
    world.createBody({ type: 'static', shapes: [{ ...box, trigger: true }] }, 'zone', { x: 2 });
    world.createBody(wall, 'own');
    world.createBody(wall, 'wall', { x: 4 });
    expect(world.raycast(0, 0, 9, 0)?.other).toBe('wall');
    expect(world.raycast(0, 0, 3, 0)).toBeNull();
  });

  it('looks only for the given categories', () => {
    const world = createWorld();
    const shape = (category: string): ShapeDef => ({ ...box, category });
    world.createBody({ type: 'static', shapes: [shape('Glass')] }, 'window', { x: 2 });
    world.createBody({ shapes: [shape('Enemy')] }, 'enemy', { x: 4 });
    expect(world.raycast(0, 0, 9, 0, { collidesWith: ['Enemy'] })?.other).toBe('enemy');
    expect(world.raycast(0, 0, 9, 0, { collidesWith: ['Glass', 'Enemy'] })?.other).toBe('window');
    expect(world.raycast(0, 0, 9, 0, { collidesWith: ['Unheard of'] })).toBeNull();
    expect(world.raycast(0, 0, 9, 0, { collidesWith: [] })).toBeNull();
  });

  it('sees bodies where they are now, not where they were at the last step', () => {
    const world = createWorld();
    const body = world.createBody({ shapes: [box] }, 'box', { x: 4 });
    expect(world.raycast(0, 0, 9, 0)?.body).toBe(body);
    body.position.y = 5;
    expect(world.raycast(0, 0, 9, 0)).toBeNull();
    body.position.y = 0;
    expect(world.raycast(0, 0, 9, 0)?.body).toBe(body);
    body.destroy();
    expect(world.raycast(0, 0, 9, 0)).toBeNull();
  });
});

describePhysics('world', (createWorld) => {
  it('counts what it simulates', () => {
    const world = createWorld();
    expect(world.stats).toEqual({ bodies: 0, awake: 0, contacts: 0, stepMs: 0 });
    addGround(world);
    const zone: ShapeDef = { ...box, trigger: true };
    world.createBody({ type: 'static', shapes: [zone] }, 'zone', { y: -0.5 });
    const body = world.createBody({ shapes: [box] }, 'box', { y: -0.5 });
    const upper = world.createBody({ shapes: [box] }, 'upper', { y: -1.5 });
    expect(world.stats.bodies).toBe(4);
    run(world, 5);
    expect(world.stats).toMatchObject({ bodies: 4, awake: 2, contacts: 2 });
    expect(world.stats.stepMs).toBeGreaterThan(0);
    run(world, 120);
    expect(world.stats).toMatchObject({ bodies: 4, awake: 0, contacts: 2 });
    upper.destroy();
    body.destroy();
    world.step(dt);
    expect(world.stats).toMatchObject({ bodies: 2, awake: 0, contacts: 0 });
  });

  it('has gravity that can change', () => {
    const world = createWorld({ gravity: [3, -2] });
    expect(world.gravity).toMatchObject({ x: 3, y: -2 });
    const body = world.createBody({ shapes: [ball] }, 'ball');
    run(world, 60);
    world.gravity.x = 0;
    world.gravity.y = 0;
    run(world, 60);
    expect(body.velocity.x).toBeCloseTo(3, 3);
    expect(body.velocity.y).toBeCloseTo(-2, 3);
  });

  it('does not affect other worlds', () => {
    const worlds = [createWorld(), createWorld({ gravity: [0, 0] })];
    const logs = worlds.map(() => [] as string[]);
    const bodies = worlds.map((world, i) => {
      if (i === 0) world.createBody({ type: 'static', shapes: [box] }, 'extra', { x: 50 });
      const ground = addGround(world);
      const body = world.createBody({ shapes: [box] }, `box ${i}`, { y: -1 });
      record(logs[i]!, ground, body);
      return body;
    });
    for (let i = 0; i < 60; i++) for (const world of worlds) world.step(dt);
    expect(logs[0]!.toSorted()).toEqual(['box 0 + ground', 'ground + box 0']);
    expect(logs[1]).toEqual([]);
    expect(bodies[0]!.position.y).toBeCloseTo(-0.5, 2);
    expect(bodies[1]!.position.y).toBe(-1);

    worlds[0]!.destroy();
    bodies[1]!.velocity.y = 2;
    run(worlds[1]!, 60);
    expect(bodies[1]!.position.y).toBeCloseTo(-0.5, 1);
    expect(logs[1]).toHaveLength(2);
  });

  it('ignores every call once it is destroyed', () => {
    const world = createWorld();
    addGround(world);
    const body = world.createBody({ shapes: [box] }, 'box', { x: 1, y: -2 });
    run(world, 5);
    const { x, y } = body.position;
    world.destroy();
    world.destroy();
    world.step(dt);
    world.gravity.y = 5;
    expect(body.alive).toBe(false);
    expect(body.position).toMatchObject({ x, y });
    expect(world.raycast(0, -9, 0, 9)).toBeNull();
    expect(world.stats).toEqual({ bodies: 0, awake: 0, contacts: 0, stepMs: 0 });
    const late = world.createBody({ shapes: [box] }, 'late', { x: 4 });
    expect(late.alive).toBe(false);
    expect(late.owner).toBe('late');
    expect(late.position.x).toBe(4);
    late.destroy();
  });
});

describePhysics('a destroyed body', (createWorld) => {
  it('keeps its last state and ignores every call', () => {
    const world = createWorld();
    const body = world.createBody({ shapes: [box] }, 'box', { x: 1, y: 2, rotation: 0.5 });
    body.velocity.x = 3;
    run(world, 2);
    const state = (of: Body<string>): number[] => {
      const out = { x: 0, y: 0, rotation: 0 };
      of.interpolate(1, out);
      const { position, velocity } = of;
      return [position.x, position.y, of.rotation, velocity.x, velocity.y, out.x, out.rotation];
    };
    const last = state(body);
    body.destroy();
    body.destroy();
    // These take the places of the destroyed body, as soon as it is safe.
    const heirs = Array.from({ length: 5 }, (_, i) => {
      world.step(dt);
      return world.createBody({ shapes: [ball] }, 'heir', { x: 10 * (i + 1) });
    });
    expect(body.alive).toBe(false);
    expect(body.awake).toBe(false);

    body.position.x = NaN;
    body.velocity.y = 9;
    body.rotation = 1;
    body.angularVelocity = 1;
    body.gravityScale = 3;
    body.awake = true;
    body.teleport(9, 9);
    body.applyForce(1, 1);
    body.applyImpulse(1, 1);
    body.applyTorque(1);
    body.onContact(() => {})();
    body.onContactEnd(() => {})();
    expect(state(body)).toEqual(last);
    expect(body.gravityScale).toBe(1);
    expect(heirs.map(({ velocity }) => velocity.x)).toEqual([0, 0, 0, 0, 0]);
    expect(world.stats.bodies).toBe(5);
  });
});

describe('memory', () => {
  it('can grow while bodies are in use', async () => {
    for (const flavor of ['simd', 'scalar'] as const) {
      const box2d = await load(flavor);
      const world = new World<number>(box2d, { gravity: [0, 0] });
      const before = box2d.floats;
      const bodies = Array.from({ length: 20_000 }, (_, i) => {
        const pose = { x: (i % 200) * 2, y: Math.floor(i / 200) * 2 };
        const body = world.createBody({ shapes: [box] }, i, pose);
        body.velocity.x = 0.6;
        return body;
      });
      expect(box2d.floats.length).toBeGreaterThan(before.length);
      expect(before.length).toBe(0);
      for (let i = 0; i < 3; i++) world.step(dt);
      for (const { owner, position } of bodies) {
        expect(Math.abs(position.x - (owner % 200) * 2 - 0.03)).toBeLessThan(1e-4);
      }
      expect(world.stats).toMatchObject({ bodies: 20_000, awake: 20_000 });
      world.destroy();
    }
  });

  it('can grow while a listener runs', async () => {
    const box2d = await load('simd');
    const world = new World<string>(box2d, { gravity: [0, 0] });
    const pairs = [0, 1, 2].map((i) => {
      world.createBody({ shapes: [box] }, `left ${i}`, { y: 3 * i });
      return world.createBody({ shapes: [box] }, `right ${i}`, { x: 1, y: 3 * i });
    });
    const log: string[] = [];
    pairs.forEach((body, i) => {
      body.onContact((other) => {
        log.push(other);
        const size = box2d.floats.length;
        for (let n = 0; box2d.floats.length === size; n++) {
          world.createBody({ type: 'static', shapes: [box] }, 'filler', { x: 100 + 2 * n, y: 9 * i });
        }
      });
    });
    world.step(dt);
    expect(log).toEqual(['left 0', 'left 1', 'left 2']);
  });

  it('is given back by destroyed worlds and bodies', async () => {
    const box2d = await load('simd');
    let size = 0;
    for (let round = 0; round < 400; round++) {
      const world = new World<string>(box2d);
      addGround(world);
      const points = [
        [-5, 0],
        [-2, 0],
        [2, 0],
        [5, 0],
      ] as const;
      world.createBody({ type: 'static', shapes: [{ kind: 'chain', points }] }, 'chain');
      for (let i = 0; i < 100; i++) {
        const shape = i % 3 ? box : { ...box, trigger: true };
        const body = world.createBody({ shapes: [shape] }, 'box', { x: i % 10, y: -i / 10 });
        if (i % 2) body.destroy();
      }
      run(world, 3);
      world.destroy();
      if (round === 20) size = box2d.floats.length;
    }
    expect(box2d.floats.length).toBe(size);
  });

  it('holds 128 worlds', async () => {
    const box2d = await load('scalar');
    const worlds = Array.from({ length: 128 }, () => new World<string>(box2d));
    expect(() => new World(box2d)).toThrow('There are 128 physics worlds already');
    worlds[5]!.destroy();
    const world = new World<string>(box2d);
    const body = world.createBody({ shapes: [ball] }, 'ball');
    run(world, 10);
    expect(body.position.y).toBeGreaterThan(0);
  });
});

describe('determinism', () => {
  it('gives the same result on both builds, bit for bit', () => {
    const play = (flavor: Box2DFlavor) => {
      const world = new World<number>(flavors[flavor]);
      const points = [
        [-12, -30],
        [-9, 0],
        [0, 1],
        [9, 0],
        [12, -30],
      ] as const;
      world.createBody({ type: 'static', shapes: [{ kind: 'chain', points }] }, -1);
      const mixer = world.createBody(
        { type: 'kinematic', shapes: [{ kind: 'box', width: 6, height: 0.3 }] },
        -2,
        { y: -4 },
      );
      mixer.angularVelocity = 1.5;
      const shapes: ShapeDef[] = [
        { kind: 'box', width: 0.8, height: 0.6, bounce: 0.3 },
        { kind: 'circle', radius: 0.35, friction: 0.1 },
        { kind: 'capsule', radius: 0.25, height: 1.1, angle: 0.4 },
        {
          kind: 'polygon',
          points: [
            [-0.4, 0.3],
            [0.1, -0.5],
            [0.5, 0.4],
          ],
        },
        { kind: 'circle', radius: 0.8, trigger: true, density: 0.2 },
      ];
      const events: (number | boolean)[] = [];
      const bodies = Array.from({ length: 300 }, (_, i) => {
        const pose = { x: (i % 15) - 7 + (i % 7) * 0.03, y: -5 - Math.floor(i / 15), rotation: i };
        const body = world.createBody({ shapes: [shapes[i % 5]!] }, i, pose);
        body.onContact((other, { normal }) => events.push(i, other, normal.x, normal.y));
        body.onContactEnd((other) => events.push(i, other));
        return body;
      });
      for (let i = 0; i < 600; i++) {
        world.step(dt);
        if (i % 50 === 0) bodies[i % 300]!.applyImpulse(3, -5);
      }
      const states = bodies.flatMap((body) =>
        Array.from({ length: bodyState.size }, (_, field) => (body as never as {
          read(field: number): number;
        }).read(field)),
      );
      world.destroy();
      return { states: new Uint8Array(new Float32Array(states).buffer), events };
    };
    const simd = play('simd');
    const scalar = play('scalar');
    expect(simd.events.length).toBeGreaterThan(10_000);
    expect(Buffer.compare(simd.states, scalar.states)).toBe(0);
    expect(simd.events).toEqual(scalar.events);
  });
});

describe('loading', () => {
  it('picks the SIMD build where it works', async () => {
    const bytes = new Uint8Array(
      readFileSync(new URL('../../../box2d/dist/box2d-simd.wasm', import.meta.url)),
    );
    expect((await loadBox2D({ bytes })).flavor).toBe('simd');
  });
});
