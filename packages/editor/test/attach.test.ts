import { describe, expect, test } from 'vitest';
import { type Affine, apply, compose, createAffine, IDENTITY } from '../../engine/src/runtime/affine.ts';
import type { NodeDef } from 'triangle/files';
import { type EditNode, findNear, findParent, fromDef } from '../src/project/nodes.ts';
import { canHold, characterFor, jointFor, moveJoint, type Placed } from '../src/scene/attach.ts';

const place = (x: number, y: number, rotation = 0, parent: Readonly<Affine> = IDENTITY): Affine => {
  const result = createAffine();
  compose(result, parent, x, y, rotation, 1, 1);
  return result;
};
/** A picture whose middle is at a place. */
const picture = (x: number, y: number, width: number, height: number, rotation = 0): Placed => ({ rect: { x: -width / 2, y: -height / 2, width, height }, at: place(x, y, rotation) });

describe('where the joint of a new part goes', () => {
  const joint = (part: Placed, holder: Placed): number[] => { const { x, y } = jointFor(part, holder); return [x, y].map((each) => Number(each.toFixed(2)) + 0); };

  test('where the two pictures overlap', () => {
    expect(joint(picture(0, 2, 1, 1), picture(0, 0, 2, 3.4))).toEqual([0, 1.6]);
    // A hand below an arm that points to the right.
    expect(joint(picture(1.4, 0, 1, 1), picture(0, 0, 0.5, 2.2, -Math.PI / 2))).toEqual([1, 0]);
  });

  test('at the upper end of an arm that is beside the body or in front of it', () => {
    expect(joint(picture(1, 0, 0.5, 2), picture(0, 0, 2, 2))).toEqual([1, -0.75]);
    expect(joint(picture(0, 0.1, 0.5, 2), picture(0, 0, 4, 4))).toEqual([0, -0.65]);
    // Upside down, its upper end is another end of the picture, but still the upper one.
    expect(joint(picture(0, 0.1, 0.5, 2, Math.PI), picture(0, 0, 4, 4))).toEqual([0, -0.65]);
  });

  test('in the middle of what lies on it as a whole, such as an eye', () => {
    expect(joint(picture(0.5, -0.5, 0.4, 0.5), picture(0, 0, 4, 4))).toEqual([0.5, -0.5]);
  });

  test('on the side that is next to it if they do not touch', () => {
    expect(joint(picture(3, 0, 1, 1), picture(0, 0, 2, 2))).toEqual([2.5, 0]);
  });

  test('also for pictures that are mirrored', () => {
    const mirrored: Placed = { rect: { x: -1, y: -1.7, width: 2, height: 3.4 }, at: { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } };
    expect(joint(picture(0, 2, 1, 1), mirrored)).toEqual([0, 1.6]);
  });
});

describe('moving a joint', () => {
  const arm: NodeDef = {
    name: 'Arm', position: [2, 1], rotation: Math.PI / 2, sprite: { texture: 'arm.png' },
    body: { shapes: [{ kind: 'box', width: 1, height: 2 }, { kind: 'circle', radius: 1, offset: [0, 1] }] },
    children: [{ name: 'Hand', position: [0, 1.5] }, { name: 'Watch' }],
  };
  const nodes = [{
    name: 'Buddy', drawsAsOne: true,
    timeline: { animations: { idle: { tracks: [
      { node: 'Arm', property: 'position', keys: [{ time: 0, value: [2, 1] }, { time: 1, value: [2, 1.5] }] },
      { node: 'Arm/Hand', property: 'position.y', keys: [{ time: 0, value: 1.5 }] },
      { node: 'Arm', property: 'rotation', keys: [{ time: 0, value: 1 }] },
      { node: 'Leg', property: 'position', keys: [{ time: 0, value: [0, 0] }] },
    ] } } },
    children: [arm, { name: 'Leg' }],
  } satisfies NodeDef].map((def) => fromDef(def as NodeDef));
  const at = (all: readonly EditNode[], name: string): EditNode => findNear(all, '', name)!;
  const box = { x: -0.5, y: -1, width: 1, height: 2 };
  // To the upper end of the picture. The arm is turned, so that is to the right of it.
  const moved = moveJoint(nodes, at(nodes, 'Arm').id, box, { x: 0, y: -0.8 }, [2.8, 1]);
  const world = (all: readonly EditNode[], name: string): Affine => {
    const { id, def } = at(all, name);
    const parent = findParent(all, id);
    return place(...(def.position as [number, number] | undefined ?? [0, 0]), def.rotation ?? 0, parent === null ? IDENTITY : world(all, parent.def.name));
  };

  test('leaves its picture, its shapes and what hangs on it where they were', () => {
    const { def } = at(moved, 'Arm');
    expect(def.position).toEqual([2.8, 1]);
    expect(def.sprite!.anchor).toEqual([0.5, 0.1]);
    expect(def.body!.shapes.map(({ offset }) => offset)).toEqual([[0, 0.8], [0, 1.8]]);
    for (const name of ['Hand', 'Watch']) {
      const [before, after] = [world(nodes, name), world(moved, name)];
      expect([after.tx, after.ty].map((each) => each.toFixed(4))).toEqual([before.tx, before.ty].map((each) => each.toFixed(4)));
    }
    // The picture hangs on the anchor.
    const [old, now] = [apply(world(nodes, 'Arm'), -0.5, -1), apply(world(moved, 'Arm'), -def.sprite!.anchor![0], -2 * def.sprite!.anchor![1])];
    expect([now.x, now.y].map((each) => each.toFixed(4))).toEqual([old.x, old.y].map((each) => each.toFixed(4)));
  });

  test('takes the keys along that say where it is, and no others', () => {
    const { tracks } = at(moved, 'Buddy').def.timeline!.animations!['idle']!;
    expect(tracks.map(({ keys }) => keys.map(({ value }) => value))).toEqual([[[2.8, 1], [2.8, 1.5]], [2.3], [1], [[0, 0]]]);
  });

  test('stays inside of the picture', () => {
    const out = moveJoint(nodes, at(nodes, 'Arm').id, box, { x: 3, y: -1 }, [0, 0]);
    expect(at(out, 'Arm').def.sprite!.anchor).toEqual([1, 0]);
  });

  test('works without a picture', () => {
    const def = at(moveJoint(nodes, at(nodes, 'Hand').id, null, { x: 1, y: 0 }, [1, 1.5]), 'Hand').def;
    expect(def).toEqual({ name: 'Hand', position: [1, 1.5] });
  });
});

describe('what can hang on what', () => {
  const nodes = ([
    { name: 'Sky', layer: 'Background', sprite: { texture: 'sky.png' } },
    { name: 'Wall', sprite: { texture: 'wall.png' }, body: { type: 'static', shapes: [] } },
    { name: 'Map', tilemap: { map: 'a.tilemap' } },
    { name: 'Eye', camera: {} },
    { name: 'Label', type: 'Label' },
    { name: 'Body', sprite: { texture: 'body.png' } },
    { name: 'Hero', layer: 'Entities', drawsAsOne: true, children: [{ name: 'Torso', sprite: { texture: 'torso.png' }, children: [{ name: 'Arm', sprite: { texture: 'arm.png' } }] }] },
    { name: 'Player', body: { shapes: [] }, children: [{ name: 'Skin', sprite: { texture: 'skin.png' } }] },
  ] satisfies NodeDef[]).map((def) => fromDef(def as NodeDef));
  const id = (name: string): string => findNear(nodes, '', name)!.id;
  const can = (part: string, holder: string): boolean => canHold(nodes, id(holder), id(part));

  test('pictures of the same layer, and parts of characters from anywhere', () => {
    expect(can('Skin', 'Body')).toBe(true);
    expect(can('Body', 'Torso')).toBe(true);
    expect(can('Arm', 'Hero')).toBe(true);
    // Its own layer is that of the character.
    expect(can('Arm', 'Body')).toBe(false);
  });

  test('not what is behind the scene, stands still or is no picture', () => {
    for (const holder of ['Sky', 'Wall', 'Map', 'Eye', 'Label']) expect(can('Body', holder)).toBe(false);
  });

  test('nothing hangs on itself, or on what hangs on it', () => {
    expect(can('Torso', 'Torso')).toBe(false);
    expect(can('Torso', 'Arm')).toBe(false);
  });

  test('the character is the one that is there, or what moves with a body, or the first part', () => {
    const character = (name: string, kind: 'scene' | 'prefab' = 'scene'): string => characterFor(nodes, kind, id(name)).def.name;
    expect(character('Arm')).toBe('Hero');
    expect(character('Skin')).toBe('Player');
    expect(character('Body')).toBe('Body');
    // A prefab is one thing.
    expect(characterFor([fromDef({ name: 'Top', children: [{ name: 'In' }] })], 'prefab', 'none').def.name).toBe('Top');
  });
});
