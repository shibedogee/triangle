import { describe, expect, it } from 'vitest';
import type { Body, Contact, ShapeDef } from '../../src/physics/types.ts';
import type { World } from '../../src/physics/world.ts';
import { addGround, ball, box, describePhysics, dt, record, run } from './helpers.ts';

/** Two boxes that touch from the first step on, in a world without gravity. */
function addTouchingBoxes(world: World<string>): [Body<string>, Body<string>] {
  return [
    world.createBody({ shapes: [box] }, 'a', { x: 0 }),
    world.createBody({ shapes: [box] }, 'b', { x: 1 }),
  ];
}

describePhysics('contacts', (createWorld) => {
  it('tell both bodies when they begin and end', () => {
    const world = createWorld();
    const ground = addGround(world);
    const body = world.createBody({ shapes: [box] }, 'box', { y: -2 });
    const log: string[] = [];
    record(log, ground, body);
    run(world, 10);
    expect(log).toEqual([]);
    run(world, 60);
    expect(log.toSorted()).toEqual(['box + ground', 'ground + box']);
    // Nothing more while it lies there, falls asleep and wakes up.
    run(world, 120);
    expect(body.awake).toBe(false);
    body.awake = true;
    run(world, 10);
    expect(log).toHaveLength(2);
    body.velocity.y = -10;
    run(world, 10);
    expect(log.slice(2).toSorted()).toEqual(['box - ground', 'ground - box']);
  });

  it('have a normal from the listening body to the other', () => {
    const world = createWorld();
    const contacts: Contact<string>[] = [];
    const ground = addGround(world);
    const body = world.createBody({ shapes: [box] }, 'box', { y: -0.5 });
    const wall = world.createBody({ type: 'static', shapes: [box] }, 'wall', { x: 1, y: -0.5 });
    for (const each of [ground, body, wall]) each.onContact((_, contact) => contacts.push(contact));
    run(world, 2);

    const normal = (from: Body<string>, to: Body<string>): number[] => {
      const found = contacts.filter(({ otherBody }) => otherBody === to);
      const contact = found.find(({ normal }) => {
        const dx = to.position.x - from.position.x;
        const dy = to.position.y - from.position.y;
        return normal.x * dx + normal.y * dy > 0;
      });
      return [contact!.normal.x, contact!.normal.y];
    };
    expect(contacts).toHaveLength(4);
    for (const contact of contacts) {
      expect(contact.other).toBe(contact.otherBody.owner);
      expect(contact.isTrigger).toBe(false);
    }
    expect(normal(body, ground)).toEqual([expect.closeTo(0, 5), expect.closeTo(1, 5)]);
    expect(normal(ground, body)).toEqual([expect.closeTo(0, 5), expect.closeTo(-1, 5)]);
    expect(normal(body, wall)).toEqual([expect.closeTo(1, 5), expect.closeTo(0, 5)]);
    expect(normal(wall, body)).toEqual([expect.closeTo(-1, 5), expect.closeTo(0, 5)]);
  });

  it('are reported for each pair of shapes', () => {
    const world = createWorld();
    const legs: ShapeDef[] = [
      { ...box, offset: [0, -20] },
      { ...box, offset: [-2, 0] },
      { ...box, offset: [2, 0] },
    ];
    const table = world.createBody({ shapes: legs, fixedRotation: true }, 'table', { y: -3 });
    const floors: ShapeDef[] = [
      { ...box, offset: [2, 0] },
      { ...box, offset: [-2, 0] },
    ];
    world.createBody({ type: 'static', shapes: floors }, 'floor');
    const pairs: string[] = [];
    table.onContact((_, { shape, otherShape }) => pairs.push(`${shape} on ${otherShape}`));
    table.onContactEnd((_, { shape, otherShape, normal }) => {
      pairs.push(`${shape} off ${otherShape}`);
      expect(normal).toEqual({ x: 0, y: 0 });
    });
    run(world, 60);
    expect(pairs.toSorted()).toEqual(['1 on 1', '2 on 0']);
    table.velocity.y = -5;
    run(world, 10);
    expect(pairs.slice(2).toSorted()).toEqual(['1 off 1', '2 off 0']);
  });

  it('come in the same order every time, with ends before begins', () => {
    const play = (): string[] => {
      const world = createWorld();
      addGround(world);
      const log: string[] = [];
      for (let i = 0; i < 40; i++) {
        const shape = i % 2 ? box : ball;
        const pose = { x: (i % 5) - 2, y: -2 - i };
        record(log, world.createBody({ shapes: [shape] }, `body ${i}`, pose));
      }
      for (let i = 0; i < 300; i++) {
        const start = log.length;
        world.step(dt);
        const signs = log.slice(start).map((line) => (line.includes(' - ') ? 0 : 1));
        expect(signs).toEqual(signs.toSorted());
      }
      return log;
    };
    const log = play();
    expect(log.length).toBeGreaterThan(100);
    expect(play()).toEqual(log);
  });

  it('do not happen between static and kinematic bodies', () => {
    const world = createWorld();
    const ground = addGround(world);
    const lift = world.createBody({ type: 'kinematic', shapes: [box] }, 'lift');
    const other = world.createBody({ type: 'kinematic', shapes: [box] }, 'other', { x: 0.5 });
    const log: string[] = [];
    record(log, ground, lift, other);
    run(world, 5);
    expect(log).toEqual([]);
  });
});

describePhysics('contact listeners', (createWorld) => {
  it('can destroy their own body, and the other still hears of it', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a, b] = addTouchingBoxes(world);
    const log: string[] = [];
    record(log, a, b);
    a.onContact(() => a.destroy());
    b.onContactEnd((_, { otherBody }) => log.push(`alive: ${otherBody.alive}`));
    world.step(dt);
    expect(log).toEqual(['a + b', 'b + a']);
    expect(a.alive).toBe(false);
    world.step(dt);
    expect(log.slice(2)).toEqual(['b - a', 'alive: false']);
    run(world, 5);
    expect(log).toHaveLength(4);
  });

  it('can destroy the other body, which then hears nothing more', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a, b] = addTouchingBoxes(world);
    const log: string[] = [];
    record(log, a, b);
    a.onContact(() => b.destroy());
    run(world, 3);
    expect(log).toEqual(['a + b', 'a - b']);
  });

  it('can destroy both bodies', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a, b] = addTouchingBoxes(world);
    const log: string[] = [];
    a.onContact(() => {
      a.destroy();
      b.destroy();
    });
    record(log, a, b);
    run(world, 3);
    expect(log).toEqual([]);
    expect(world.stats).toMatchObject({ bodies: 0, contacts: 0 });
  });

  it('are skipped for a body that another event of the step destroyed', () => {
    const world = createWorld({ gravity: [0, 0] });
    const log: string[] = [];
    const names = ['left', 'middle', 'right'];
    const bodies = names.map((name, x) => world.createBody({ shapes: [box] }, name, { x }));
    record(log, ...bodies);
    const middle = bodies[1]!;
    for (const body of [bodies[0]!, bodies[2]!]) {
      body.onContact((_, { otherBody }) => otherBody.destroy());
    }
    world.step(dt);
    const begins = log.filter((line) => line.includes('+'));
    expect(begins).toContain('left + middle');
    expect(begins).toContain('right + middle');
    expect(begins.filter((line) => line.startsWith('middle')).length).toBeLessThan(2);
    expect(middle.alive).toBe(false);
    world.step(dt);
    expect(log.slice(begins.length).toSorted()).toEqual(['left - middle', 'right - middle']);
  });

  it('hear that a contact ended when the other body is destroyed between steps', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a, b] = addTouchingBoxes(world);
    world.step(dt);
    const log: string[] = [];
    record(log, a, b);
    b.destroy();
    expect(log).toEqual([]);
    world.step(dt);
    expect(log).toEqual(['a - b']);
  });

  it('hear of the right bodies when many come and go between two steps', () => {
    const world = createWorld({ gravity: [0, 0] });
    const log: string[] = [];
    let expected: string[] = [];
    let pairs: [Body<string>, Body<string>][] = [];
    for (let round = 0; round < 6; round++) {
      const ends = pairs.map(([a, b]) => {
        b.destroy();
        return `${a.owner} - ${b.owner}`;
      });
      for (const [a] of pairs.slice(0, 10)) {
        ends.splice(ends.findIndex((line) => line.startsWith(`${a.owner} `)), 1);
        a.destroy();
      }
      pairs = Array.from({ length: 20 }, (_, i) => {
        const a = world.createBody({ shapes: [box] }, `a${round}.${i}`, { x: 3 * i, y: round * 3 });
        const b = world.createBody({ shapes: [box] }, `b${round}.${i}`, {
          x: 3 * i + 1,
          y: round * 3,
        });
        record(log, a);
        return [a, b];
      });
      expected = [...ends, ...pairs.map(([a, b]) => `${a.owner} + ${b.owner}`)];
      log.length = 0;
      world.step(dt);
      expect(log.toSorted()).toEqual(expected.toSorted());
    }
    expect(world.stats.contacts).toBe(20);
  });

  it('can create and move bodies', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a, b] = addTouchingBoxes(world);
    const log: string[] = [];
    record(log, a, b);
    let spark: Body<string> | undefined;
    a.onContact((other) => {
      if (other !== 'b') return;
      a.teleport(50, 50);
      spark = world.createBody({ shapes: [box] }, 'spark', { x: 50, y: 51 });
      spark.velocity.x = 0.1;
    });
    world.step(dt);
    expect(log).toEqual(['a + b', 'b + a']);
    expect(a.position).toMatchObject({ x: 50, y: 50 });
    world.step(dt);
    expect(log.slice(2, 4).toSorted()).toEqual(['a - b', 'b - a']);
    expect(log.slice(4)).toEqual(['a + spark']);
    expect(spark!.position.x).toBeGreaterThan(50);
  });

  it('can be added and removed while they are called', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a, b] = addTouchingBoxes(world);
    const calls: string[] = [];
    const removeFirst = a.onContact(() => {
      calls.push('first');
      removeFirst();
      removeThird();
      a.onContact(() => calls.push('late'));
    });
    a.onContact(() => calls.push('second'));
    const removeThird = a.onContact(() => calls.push('third'));
    world.step(dt);
    expect(calls).toEqual(['first', 'second']);
    b.teleport(20, 0);
    world.step(dt);
    b.teleport(1, 0);
    world.step(dt);
    expect(calls).toEqual(['first', 'second', 'second', 'late']);
  });

  it('count each time, and each remover takes only its own', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a] = addTouchingBoxes(world);
    let calls = 0;
    const listener = (): void => void calls++;
    const remove = a.onContact(listener);
    a.onContact(listener);
    remove();
    remove();
    world.step(dt);
    expect(calls).toBe(1);
  });

  it('do not keep contacts from others when they throw', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a, b] = addTouchingBoxes(world);
    const log: string[] = [];
    const removers = [a, b].map((body) =>
      body.onContact(() => {
        throw new Error(`oops from ${body.owner}`);
      }),
    );
    record(log, a, b);
    expect(() => world.step(dt)).toThrow('2 physics listeners threw an error');
    expect(log).toEqual(['a + b', 'b + a']);
    removers[1]!();
    b.teleport(20, 0);
    world.step(dt);
    b.teleport(1, 0);
    expect(() => world.step(dt)).toThrow('oops from a');
    world.step(dt);
    expect(log).toHaveLength(6);
  });

  it('can not start another step', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a] = addTouchingBoxes(world);
    a.onContact(() => world.step(dt));
    expect(() => world.step(dt)).toThrow("A contact listener can't call step()");
    world.step(dt);
  });

  it('can destroy the world', () => {
    const world = createWorld({ gravity: [0, 0] });
    const [a, b] = addTouchingBoxes(world);
    const log: string[] = [];
    a.onContact(() => world.destroy());
    record(log, a, b);
    world.step(dt);
    expect(log).toEqual([]);
    expect(a.alive || b.alive).toBe(false);
  });
});

describePhysics('triggers', (createWorld) => {
  const zone: ShapeDef = { ...box, trigger: true };

  describe('tell both sides', () => {
    const types = ['static', 'kinematic', 'dynamic'] as const;
    for (const own of types) {
      for (const visitors of types) {
        it(`when a ${visitors} body is in a ${own} trigger`, () => {
          const world = createWorld({ gravity: [0, 0] });
          const trigger = world.createBody({ type: own, shapes: [zone] }, 'trigger');
          const visitor = world.createBody({ type: visitors, shapes: [ball] }, 'visitor', { x: 5 });
          const log: string[] = [];
          record(log, trigger, visitor);
          for (const body of [trigger, visitor]) {
            body.onContact((_, { normal, isTrigger }) => {
              expect(normal).toEqual({ x: 0, y: 0 });
              expect(isTrigger).toBe(true);
            });
            body.onContactEnd((_, { isTrigger }) => expect(isTrigger).toBe(true));
          }
          run(world, 2);
          expect(log).toEqual([]);
          visitor.position.x = 0.5;
          run(world, 3);
          expect(log.toSorted()).toEqual(['trigger + visitor', 'visitor + trigger']);
          visitor.position.x = 5;
          run(world, 3);
          expect(log.slice(2).toSorted()).toEqual(['trigger - visitor', 'visitor - trigger']);
          expect(world.stats.contacts).toBe(0);
        });
      }
    }
  });

  it('let everything pass', () => {
    const world = createWorld({ gravity: [0, 0] });
    const gate = world.createBody({ type: 'static', shapes: [zone] }, 'gate', { x: 2 });
    const body = world.createBody({ shapes: [ball] }, 'ball');
    const log: string[] = [];
    record(log, gate);
    body.velocity.x = 5;
    run(world, 60);
    expect(body.position.x).toBeCloseTo(5, 3);
    expect(log).toEqual(['gate + ball', 'gate - ball']);
  });

  it('notice each other once', () => {
    const world = createWorld({ gravity: [0, 0] });
    const a = world.createBody({ shapes: [zone] }, 'a');
    const b = world.createBody({ type: 'static', shapes: [zone] }, 'b', { x: 0.5 });
    const log: string[] = [];
    record(log, a, b);
    run(world, 3);
    expect(log).toEqual(['a + b', 'b + a']);
    a.teleport(9, 9);
    run(world, 3);
    expect(log.slice(2)).toEqual(['a - b', 'b - a']);
  });

  it('notice a chain as one shape', () => {
    const world = createWorld({ gravity: [0, 0] });
    const points = Array.from({ length: 21 }, (_, i): [number, number] => [i / 4 - 2.5, 0]);
    world.createBody({ type: 'static', shapes: [{ kind: 'chain', points }] }, 'chain');
    const body = world.createBody({ shapes: [zone] }, 'sensor');
    const log: string[] = [];
    record(log, body);
    body.velocity.x = 1;
    run(world, 60);
    expect(log).toEqual(['sensor + chain']);
  });

  it('notice a fast body that crosses a thin static one', () => {
    const world = createWorld({ gravity: [0, 0] });
    const line: ShapeDef = { kind: 'box', width: 0.05, height: 4, trigger: true };
    const finish = world.createBody({ type: 'static', shapes: [line] }, 'finish', { x: 7 });
    const shot = world.createBody({ shapes: [{ kind: 'circle', radius: 0.1 }] }, 'shot');
    const log: string[] = [];
    record(log, finish);
    shot.velocity.x = 200;
    run(world, 6);
    expect(shot.position.x).toBeCloseTo(20, 2);
    expect(log).toEqual(['finish + shot', 'finish - shot']);
  });

  it('do not lose a body that falls asleep in them', () => {
    const world = createWorld();
    addGround(world);
    const area: ShapeDef = { kind: 'box', width: 4, height: 4, trigger: true };
    const water = world.createBody({ type: 'static', shapes: [area] }, 'water', { x: 3, y: -2 });
    const body = world.createBody({ shapes: [box] }, 'box', { x: 3, y: -0.6 });
    const log: string[] = [];
    record(log, water);
    run(world, 200);
    expect(body.awake).toBe(false);
    expect(log).toHaveLength(2);
    expect(log).toContain('water + box');
    body.destroy();
    world.step(dt);
    expect(log.slice(2)).toEqual(['water - box']);
  });

  it('end when either side is destroyed', () => {
    for (const victim of [0, 1]) {
      const world = createWorld({ gravity: [0, 0] });
      const bodies = [
        world.createBody({ type: 'static', shapes: [zone] }, 'trigger'),
        world.createBody({ shapes: [ball] }, 'visitor'),
      ];
      world.step(dt);
      const log: string[] = [];
      record(log, ...bodies);
      bodies[victim]!.destroy();
      // Something new that reuses the shape's place inside Box2D must not be mistaken for it.
      const stranger = world.createBody({ shapes: [ball] }, 'stranger', { x: 9 });
      record(log, stranger);
      run(world, 3);
      expect(log).toEqual([victim === 0 ? 'visitor - trigger' : 'trigger - visitor']);
    }
  });
});

describePhysics('categories', (createWorld) => {
  /** Drops a body on the ground and says whether it landed. */
  const lands = (body: Partial<ShapeDef>, ground: Partial<ShapeDef>): boolean => {
    const world = createWorld();
    addGround(world, ground);
    const shape = { ...box, ...body } as ShapeDef;
    const dropped = world.createBody({ shapes: [shape] }, 'box', { y: -1 });
    run(world, 60);
    return dropped.position.y < 0;
  };

  it('touch everything by default', () => {
    expect(lands({}, {})).toBe(true);
    expect(lands({ category: 'Player' }, { category: 'World' })).toBe(true);
    expect(lands({ collidesWith: ['Default'] }, {})).toBe(true);
  });

  it('touch only when both shapes accept each other', () => {
    expect(lands({ category: 'Player', collidesWith: ['World'] }, { category: 'World' })).toBe(true);
    expect(lands({ category: 'Player', collidesWith: ['Enemy'] }, { category: 'World' })).toBe(false);
    expect(lands({ category: 'Player' }, { collidesWith: ['Enemy'] })).toBe(false);
    expect(lands({ category: 'Player' }, { collidesWith: ['Enemy', 'Player'] })).toBe(true);
    expect(lands({ collidesWith: [] }, {})).toBe(false);
  });

  it('also decide what a trigger notices', () => {
    const world = createWorld({ gravity: [0, 0] });
    const zone = { ...box, trigger: true, collidesWith: ['Player'] };
    const trigger = world.createBody({ type: 'static', shapes: [zone] }, 'trigger');
    world.createBody({ shapes: [{ ...ball, category: 'Player' }] }, 'player');
    world.createBody({ shapes: [{ ...ball, category: 'Crate', collidesWith: [] }] }, 'crate');
    const log: string[] = [];
    record(log, trigger);
    run(world, 2);
    expect(log).toEqual(['trigger + player']);
  });

  it('can be 64, and each one works', () => {
    const world = createWorld({ gravity: [0, 0] });
    const names = Array.from({ length: 64 }, (_, i) => `category ${i}`);
    names.forEach((category, i) => {
      world.createBody({ type: 'static', shapes: [{ ...box, category }] }, category, { x: 5 * i });
    });
    names.forEach((name, i) => {
      const probe = world.createBody(
        { shapes: [{ ...ball, category: names[0]!, collidesWith: [name] }] },
        'probe',
        { x: 5 * i },
      );
      const log: string[] = [];
      record(log, probe);
      world.step(dt);
      expect(log).toEqual([`probe + ${name}`]);
      probe.destroy();
      expect(world.raycast(5 * i, -3, 5 * i, 0, { collidesWith: [name] })?.other).toBe(name);
      expect(world.raycast(5 * i, -3, 5 * i, 0, { collidesWith: [names[(i + 1) % 64]!] })).toBeNull();
    });
    expect(() => world.createBody({ shapes: [{ ...box, category: 'extra' }] }, 'extra')).toThrow(
      /collision category "extra" is one too many: a physics world can have 64/,
    );
  });
});
