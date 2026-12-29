import { expect, test } from 'vitest';
import type { NodeDef } from 'triangle/files';
import type { incline, TimelineAnimation, TimelineTrack } from 'triangle/editor';
import { STEP, startTestGame } from '../../engine/test/runtime/fakes.ts';
import { ELEMENT_ORDER, ELEMENTS, PARTS, type PartName } from '../src/parts.ts';
import { changeNode, type EditNode, findNear, fromDef, keepNames, removeNodes, withKey } from '../src/project/nodes.ts';
import { animatable, animatables, readValue, restoreValue, writeValue } from '../src/scene/animatable.ts';
import { editPosed, EVENTS, posed, withCopiedKeys, withMovedKeys, withoutKeys } from '../src/scene/timeline.ts';

const open: TimelineAnimation = {
  tracks: [
    { node: 'Handle', property: 'position', keys: [{ time: 0, value: [0, 0] }, { time: 1, value: [2, 0], ease: 'quadIn' }] },
    { property: 'light.color', keys: [{ time: 0, value: '#000000' }, { time: 1, value: '#FF0000' }] },
  ],
};
const scene = (): readonly EditNode[] => [
  { name: 'Door', light: { radius: 3 }, timeline: { animations: { open } }, children: [{ name: 'Handle', position: [5, 5] }, { name: 'Sign', text: { text: 'Hi' } }] },
  { name: 'Handle' },
].map((def) => fromDef(def as NodeDef));
const at = (nodes: readonly EditNode[], path: string): EditNode => findNear(nodes, '', path)!;
const tracks = (nodes: readonly EditNode[]): readonly TimelineTrack[] => at(nodes, 'Door').def.timeline!.animations!.open!.tracks;
/** Sets something as the inspector does, while the scene is shown at a time. */
const change = (nodes: readonly EditNode[], path: string, edit: (def: NodeDef) => NodeDef, seconds: number, record = false): readonly EditNode[] =>
  editPosed(nodes, at(nodes, 'Door').id, 'open', seconds, record, (all) => changeNode(all, at(all, path).id, (node) => ({ ...node, def: edit(node.def) })));

test('the scene is shown as it is at a time, and other nodes stay the same objects', () => {
  const nodes = scene();
  const shown = posed(nodes, at(nodes, 'Door').id, open, 0.5);
  expect(at(shown, 'Door/Handle').def.position).toEqual([1, 0]);
  expect(at(shown, 'Door').def.light).toEqual({ radius: 3, color: '#800000' });
  expect(at(shown, 'Door/Sign')).toBe(at(nodes, 'Door/Sign'));
  expect(shown[1]).toBe(nodes[1]);
});

test('a change to what is animated becomes a key, and the scene stays as it was', () => {
  const nodes = scene();
  const next = change(nodes, 'Door/Handle', (def) => ({ ...def, position: [1, 4] }), 0.5);
  expect(at(next, 'Door/Handle').def).toBe(at(nodes, 'Door/Handle').def);
  expect(at(next, 'Door').def.light).toEqual({ radius: 3 });
  expect(tracks(next)[0]!.keys).toEqual([{ time: 0, value: [0, 0] }, { time: 0.5, value: [1, 4] }, { time: 1, value: [2, 0], ease: 'quadIn' }]);
  // At the time of a key, that one changes, and keeps how it goes on.
  expect(tracks(change(next, 'Door/Handle', (def) => ({ ...def, position: [3, 3] }), 1))[0]!.keys.at(-1)).toEqual({ time: 1, value: [3, 3], ease: 'quadIn' });
});

test('a change to anything else goes into the scene', () => {
  const nodes = scene();
  const next = change(nodes, 'Door', (def) => ({ ...def, light: { ...def.light, radius: 4 } }), 0.5);
  expect(at(next, 'Door').def.light).toEqual({ radius: 4 });
  expect(tracks(next)).toBe(tracks(nodes));
  expect(change(nodes, 'Door', (def) => def, 0.5)).toBe(nodes);
});

test('while recording, everything gets a track that starts with how it was', () => {
  const nodes = scene();
  const next = change(nodes, 'Door/Sign', (def) => ({ ...def, opacity: 0.5, text: { text: 'Ho' } }), 0.5, true);
  expect(at(next, 'Door/Sign')).toBe(at(nodes, 'Door/Sign'));
  expect(tracks(next).slice(2)).toEqual([
    { node: 'Sign', property: 'opacity', keys: [{ time: 0, value: 1 }, { time: 0.5, value: 0.5 }] },
    { node: 'Sign', property: 'text.text', keys: [{ time: 0, value: 'Hi' }, { time: 0.5, value: 'Ho' }] },
  ]);
  expect(tracks(change(nodes, 'Door/Sign', (def) => ({ ...def, z: 3 }), 0, true)).at(-1)!.keys).toEqual([{ time: 0, value: 3 }]);
});

test('nodes can be renamed, taken out, and lose parts, while they are animated', () => {
  const nodes = scene();
  const id = at(nodes, 'Door').id;
  const renamed = editPosed(nodes, id, 'open', 0.5, false, (all) => keepNames(all, changeNode(all, at(all, 'Door/Handle').id, (node) => ({ ...node, def: { ...node.def, name: 'Knob' } }))));
  expect(tracks(renamed)[0]!.node).toBe('Knob');
  expect(at(renamed, 'Door/Knob').def.position).toEqual([5, 5]);
  const without = editPosed(nodes, id, 'open', 0.5, false, (all) => removeNodes(all, new Set([at(all, 'Door/Handle').id])));
  expect(at(without, 'Door').children).toHaveLength(1);
  const dark = change(nodes, 'Door', (def) => withKey(def, 'light', undefined), 0.5, true);
  expect(at(dark, 'Door').def.light).toBeUndefined();
});

test('keys are moved, copied and taken out', () => {
  const both = [{ track: 0, time: 0 }, { track: 1, time: 0 }];
  const times = ({ tracks: all, events = [] }: TimelineAnimation): number[][] => [...all.map(({ keys }) => keys.map((key) => key.time)), events.map((event) => event.time)];
  expect(times(withMovedKeys(open, both, 0.25))).toEqual([[0.25, 1], [0.25, 1], []]);
  // One that comes to lie on another takes its place.
  expect(withMovedKeys(open, [{ track: 0, time: 0 }], 1).tracks[0]!.keys).toEqual([{ time: 1, value: [0, 0] }]);
  expect(times(withCopiedKeys(open, both, 2))).toEqual([[0, 1, 2], [0, 1, 2], []]);
  expect(withCopiedKeys(open, [{ track: 0, time: 1 }], 2).tracks[0]!.keys.at(-1)).toEqual({ time: 2, value: [2, 0], ease: 'quadIn' });
  expect(times(withoutKeys(open, [{ track: 0, time: 0 }, { track: 0, time: 1 }]))).toEqual([[0, 1], []]);
  const events = { ...open, events: [{ time: 0.5, call: 'a' }, { time: 0.5, event: 'b' }] };
  expect(times(withMovedKeys(events, [{ track: EVENTS, time: 0.5 }], 0.1))[2]).toEqual([0.6, 0.6]);
  expect(withoutKeys(events, [{ track: EVENTS, time: 0.5 }]).events).toBeUndefined();
});

test('halves of pairs leave the other half alone', () => {
  const y = animatable({ name: 'A', position: [1, 2] }, 'position.y')!;
  expect(writeValue(y, { name: 'A' }, 7).position).toEqual([0, 7]);
  expect(restoreValue(y, { name: 'A', position: [9, 7] }, { name: 'A', position: [1, 2] }).position).toEqual([9, 2]);
  expect(restoreValue(y, { name: 'A', position: [0, 7] }, { name: 'A' }).position).toBeUndefined();
});

test('an element has its own settings, and those of its kind', () => {
  const def: NodeDef = { name: 'A', type: 'Slider', x: 3 };
  const names = animatables(def).map(({ property }) => property);
  expect(names).toEqual(expect.arrayContaining(['x', 'y', 'value', 'enabled', 'rotation', 'opacity']));
  // It has no words, and without a width there is nothing to go on from.
  for (const name of ['position', 'text', 'checked', 'width']) expect(names).not.toContain(name);
  const x = animatable(def, 'x')!;
  expect(readValue(x, def)).toBe(3);
  expect(writeValue(x, def, 8)).toEqual({ name: 'A', type: 'Slider', x: 8 });
});

/** Nodes that have the part and what it needs. */
const NEEDS: Partial<Record<PartName, readonly Partial<NodeDef>[]>> = {
  sprite: [{ sprite: { texture: 'a.png' } }],
  tilemap: [{ tilemap: { tileset: 'a.tileset' } }],
  animator: [{ sprite: { texture: 'a.png' }, animator: {} }],
  audio: [{ audio: { clip: 'a.wav' } }],
  follower: [{ path: { points: [[0, 0], [1, 0]] }, children: [{ name: 'B', follower: {} }] }],
};
const holders: { readonly about: string; readonly holder: NodeDef }[] = [
  ...(Object.keys(PARTS) as PartName[]).flatMap((part) => (NEEDS[part] ?? [{ [part]: PARTS[part].create() }]).map((def) => ({ about: part, holder: { name: 'A', ...def } as NodeDef }))),
  ...ELEMENT_ORDER.map((type) => ({ about: type, holder: { name: 'A', type, ...ELEMENTS[type].create, width: 10, height: 10 } })),
];

test.each(holders)('the engine can animate all that the editor offers for $about', async ({ holder }) => {
  const target = holder.children?.[0] ?? holder;
  const animation: TimelineAnimation = {
    // The test has no picture that is cut into frames.
    tracks: animatables(target).filter(({ property }) => property !== 'sprite.frame').map((what) => {
      const value = readValue(what, target) ?? 1;
      expect(writeValue(what, target, value)).toBeDefined();
      return { ...(target !== holder && { node: 'B' }), property: what.property, keys: [{ time: 0, value }, { time: 1, value }] };
    }),
  };
  expect(animation.tracks.length).toBeGreaterThan(2);
  const { game, errors } = await startTestGame({
    nodes: [{ ...holder, timeline: { autoplay: 'all', animations: { all: animation } } }],
    images: { 'a.png': [32, 32] },
    files: { 'a.tileset': JSON.stringify({ format: 1, image: 'a.png', grid: { width: 16, height: 16 } }) },
  });
  for (let i = 0; i < 5; i++) game.advance(STEP);
  expect(errors.map(({ message }) => message)).toEqual([]);
  expect(game.scene.find<incline.SceneNode>('A')!.timeline.playing).toBe(true);
});

test('the draw order between two keys is whole in the scene view too, as in the game', () => {
  const z = animatable({ name: 'A' }, 'z')!;
  expect(z.field.label).toBe('Draw order');
  expect([0.4, 1.5, 40_000].map((value) => writeValue(z, { name: 'A' }, value).z ?? 0)).toEqual([0, 2, 32_767]);
});
