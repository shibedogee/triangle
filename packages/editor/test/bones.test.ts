import { describe, expect, test } from 'vitest';
import { type Affine, apply, compose, createAffine, IDENTITY } from '../../engine/src/runtime/affine.ts';
import type { NodeDef } from 'triangle/files';
import { type EditNode, findNear, fromDef } from '../src/project/nodes.ts';
import { bonesOf, chainOf, characterAt, charactersIn, reach, turnBack } from '../src/scene/bones.ts';

/** A body with a head and one arm and leg of two parts and a hand each, one part without a picture. */
const buddy: NodeDef = {
  name: 'Buddy', drawsAsOne: true,
  children: [
    { name: 'Hip', children: [
      { name: 'Chest', position: [0, -1], children: [
        { name: 'Head', position: [0, -0.5] },
        { name: 'Arm', position: [0.5, 0], children: [{ name: 'Sleeve' }, { name: 'Forearm', position: [0, 1], children: [{ name: 'Hand', position: [0, 1] }] }] },
        { name: 'Wing', position: [-0.5, 0], children: [{ name: 'Tip', position: [-1, 0] }] },
      ] },
      { name: 'Leg', children: [{ name: 'Shin', position: [0, 1] }] },
      { name: 'Name', ui: { kind: 'label' } },
    ] },
  ],
};
const nodes = [{ name: 'Wall' }, buddy].map((def) => fromDef(def as NodeDef));
const at = (name: string): EditNode => findNear(nodes, '', name)!;
const names = (list: readonly EditNode[]): string => list.map(({ def }) => def.name).join(' ');

describe('which nodes are bones', () => {
  test('those below a node that is drawn as one, whichever of them is chosen', () => {
    expect(characterAt(nodes, at('Hand').id)?.def.name).toBe('Buddy');
    expect(characterAt(nodes, at('Buddy').id)?.def.name).toBe('Buddy');
    expect(characterAt(nodes, at('Wall').id)).toBeNull();
    expect(bonesOf(at('Buddy')).map(({ node, parent }) => `${parent?.def.name ?? '-'}>${node.def.name}`).join(' ')).toBe(
      '->Hip Hip>Chest Chest>Head Chest>Arm Arm>Sleeve Arm>Forearm Forearm>Hand Chest>Wing Wing>Tip Hip>Leg Leg>Shin',
    );
  });

  test('parts that are hidden, such as another mouth, have none', () => {
    const face = fromDef({ name: 'Face', drawsAsOne: true, children: [{ name: 'Smile' }, { name: 'Gasp', visible: false, children: [{ name: 'Teeth' }] }] });
    expect(names(bonesOf(face).map(({ node }) => node))).toBe('Smile');
  });

  test('all characters of a scene, but not those that are parts of others', () => {
    const horse = { name: 'Horse', drawsAsOne: true, children: [buddy] };
    expect(names(charactersIn([{ name: 'Group', children: [buddy, { name: 'Tree' }, horse] }].map((def) => fromDef(def as NodeDef))))).toBe('Buddy Horse');
  });

  test('a hand takes the two bones above it along, and nothing goes beyond where limbs meet', () => {
    const chain = (name: string, grabbed = true): string => names(chainOf(at('Buddy'), at(name), grabbed));
    // By its picture: a hand or foot moves with the limb, and other parts turn.
    expect(chain('Hand')).toBe('Arm Forearm');
    expect(chain('Forearm')).toBe('Arm Forearm');
    expect(chain('Shin')).toBe('Leg Shin');
    expect(chain('Arm')).toBe('Arm');
    expect(chain('Head')).toBe('Head');
    expect(chain('Chest')).toBe('Chest');
    // By its joint: what is above it turns.
    expect(chain('Hand', false)).toBe('Arm Forearm');
    expect(chain('Forearm', false)).toBe('Arm');
    expect(chain('Head', false)).toBe('Chest');
    expect(chain('Hip', false)).toBe('');
  });
});

describe('reaching for a point', () => {
  const place = (parent: Readonly<Affine>, x: number, y: number, rotation: number, sx = 1, sy = 1): Affine => {
    const result = createAffine();
    compose(result, parent, x, y, rotation, sx, sy);
    return result;
  };
  /** Where the end of a limb is after both bones have turned. */
  const end = (parent: Affine, upper: number, lower: number, scale = 1): { x: number; y: number } => {
    const first = place(parent, 1, 1, upper, scale, scale);
    return apply(place(first, 0, 2, lower), 0, 1.5);
  };
  const solve = (parent: Affine, upper: number, lower: number, target: { x: number; y: number }, scale = 1, other = false) => {
    const first = place(parent, 1, 1, upper, scale, scale);
    const turns = reach([first, place(first, 0, 2, lower)], parent, { x: 0, y: 1.5 }, target, other);
    return end(parent, upper + turns[0]!, lower + turns[1]!, scale);
  };

  test.each([
    ['as it is', place(IDENTITY, 0, 0, 0), 1],
    ['in a turned and larger parent', place(IDENTITY, 3, -2, 0.7, 2, 2), 1],
    ['in a mirrored parent', place(IDENTITY, 0, 0, 0.3, -1, 1), 1],
    ['with a smaller limb', place(IDENTITY, 0, 0, 0), 0.5],
  ])('the end gets there, %s', (_name, parent, scale) => {
    const target = apply(parent, 1 + 1.6 * scale, 1 + 1.2 * scale);
    for (const [upper, lower] of [[0, 0.5], [2, -1], [-1, 0]] as const) {
      const { x, y } = solve(parent, upper, lower, target, scale);
      expect(x).toBeCloseTo(target.x);
      expect(y).toBeCloseTo(target.y);
    }
  });

  test('it bends the same way as before, or the other way if that is wanted', () => {
    const target = { x: 2.6, y: 2.2 };
    const first = place(IDENTITY, 1, 1, 0);
    const bend = (lower: number, other: boolean): number => {
      const turns = reach([first, place(first, 0, 2, lower)], IDENTITY, { x: 0, y: 1.5 }, target, other);
      return Math.sign(lower + turns[1]!);
    };
    expect([bend(0.4, false), bend(-0.4, false), bend(0.4, true), bend(-0.4, true)]).toEqual([1, -1, -1, 1]);
  });

  test('too far away it points there, and too near it folds up', () => {
    const far = solve(IDENTITY as Affine, 0.3, 0.5, { x: 11, y: 1 });
    expect(far.x).toBeCloseTo(4.5);
    expect(far.y).toBeCloseTo(1);
    const near = solve(IDENTITY as Affine, 0.3, 0.5, { x: 1.1, y: 1 });
    expect(Math.hypot(near.x - 1, near.y - 1)).toBeCloseTo(0.5);
  });

  test.each([[1, 1], [-1, 1], [1, -1], [-1, -1]])('a foot can keep its direction, with sides %i and %i', (outer, inner) => {
    const angles = (upper: number, lower: number, foot: number): number => {
      const parent = place(IDENTITY, 0, 0, 0.3, outer, 1);
      const first = place(parent, 1, 1, upper, inner, 1);
      const { a, b } = place(place(first, 0, 2, lower), 0, 1.5, foot);
      return Math.atan2(b, a);
    };
    const parent = place(IDENTITY, 0, 0, 0.3, outer, 1);
    const first = place(parent, 1, 1, 0.2, inner, 1);
    const back = turnBack([first, place(first, 0, 2, 0.4)], parent, [0.5, -0.3]);
    expect(angles(0.7, 0.1, 0.1 + back)).toBeCloseTo(angles(0.2, 0.4, 0.1));
  });

  test('one bone points there, and nothing happens on top of its joint', () => {
    const only = place(IDENTITY, 1, 1, 0.2);
    expect(0.2 + reach([only], IDENTITY, { x: 0, y: 2 }, { x: 1, y: 9 }, false)[0]!).toBeCloseTo(0);
    expect(0.2 + reach([only], IDENTITY, { x: 0, y: 2 }, { x: 9, y: 1 }, false)[0]!).toBeCloseTo(-Math.PI / 2);
    expect(reach([only], IDENTITY, { x: 0, y: 2 }, { x: 1, y: 1 }, false)).toEqual([0]);
  });
});
