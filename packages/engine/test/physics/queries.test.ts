import { expect, it } from 'vitest';
import { addGround, ball, box, describePhysics, run } from './helpers.ts';

describePhysics('a query', (createWorld) => {
  const scene = () => {
    const world = createWorld({ gravity: [0, 0] });
    const add = (name: string, x: number, more = {}) =>
      world.createBody({ type: 'static', shapes: [{ ...box, ...more }] }, name, { x });
    return { world, one: add('one', 2), zone: add('zone', 4, { trigger: true }), two: add('two', 6, { category: 'Two' }) };
  };

  it('finds everything on a line', () => {
    const { world, one } = scene();
    const names = (filter = {}) => world.raycastAll(0, 0, 9, 0, filter).map(({ other }) => other);
    expect(names()).toEqual(['one', 'two']);
    expect(names({ triggers: true })).toEqual(['one', 'zone', 'two']);
    expect(names({ ignore: one })).toEqual(['two']);
    expect(names({ collidesWith: ['Two'] })).toEqual(['two']);
    expect(world.raycastAll(9, 0, 0, 0).map(({ distance }) => Math.round(distance * 10) / 10)).toEqual([2.5, 6.5]);
    expect(world.raycast(0, 0, 9, 0, { ignore: one })?.other).toBe('two');
  });

  it('moves a shape', () => {
    const { world, one } = scene();
    const hit = world.castShape({ kind: 'circle', radius: 0.5 }, 0, 0, 9, 0)!;
    expect(hit.other).toBe('one');
    expect(hit.distance).toBeCloseTo(1, 1);
    expect(hit.normal.x).toBeCloseTo(-1);
    expect(world.castShape(box, 0, 1.1, 9, 1.1)).toBeNull();
    expect(world.castShape({ kind: 'capsule', radius: 0.2, height: 2 }, 0, 1.1, 9, 1.1, { ignore: one })?.other).toBe('two');
    const inside = world.castShape({ kind: 'polygon', points: [[0, 0], [1, 0], [0, 1]] }, 2, 0, 9, 0)!;
    expect(inside).toMatchObject({ other: 'one', distance: 0 });
    const chain = { kind: 'chain', points: [[0, 0], [1, 0], [2, 0], [3, 0]] } as const;
    expect(() => world.castShape(chain, 0, 0, 1, 0)).toThrow(/no inside/);
  });

  it('finds what is at a place', () => {
    const { world, one } = scene();
    expect(world.nodesAt(2.4, 0.4)).toEqual(['one']);
    expect(world.nodesAt(2.6, 0)).toEqual([]);
    expect(world.nodesAt(4, 0)).toEqual([]);
    expect(world.nodesAt(4, 0, { triggers: true })).toEqual(['zone']);
    expect(world.nodesInCircle(4, 0, 1.6).sort()).toEqual(['one', 'two']);
    expect(world.nodesInBox(4, 0, 2.9, 1)).toEqual([]);
    expect(world.nodesInBox(4, 0, 3.1, 1, { ignore: one })).toEqual(['two']);
    expect(() => world.nodesInCircle(0, 0, -1)).toThrow(/radius/);
  });

  it('is nothing in a world that is gone', () => {
    const { world } = scene();
    world.destroy();
    expect(world.raycastAll(0, 0, 9, 0)).toEqual([]);
    expect(world.nodesAt(2, 0)).toEqual([]);
    expect(world.castShape(box, 0, 0, 9, 0)).toBeNull();
    world.explode({ position: [0, 0], radius: 1, impulse: 1 });
  });
});

describePhysics('an explosion', (createWorld) => {
  it('pushes what is near', () => {
    const world = createWorld({ gravity: [0, 0] });
    const near = world.createBody({ shapes: [box] }, 'near', { x: 2 });
    const left = world.createBody({ shapes: [{ ...ball, category: 'Other' }] }, 'left', { x: -2 });
    const far = world.createBody({ shapes: [box] }, 'far', { x: 9 });
    world.explode({ position: [0, 0], radius: 3, falloff: 1, impulse: 5, collidesWith: ['Default'] });
    expect(near.velocity.x).toBeGreaterThan(1);
    expect(left.velocity.x).toBe(0);
    expect(far.velocity.x).toBe(0);
    run(world, 10);
    expect(near.position.x).toBeGreaterThan(2.2);
    addGround(world);
  });
});
