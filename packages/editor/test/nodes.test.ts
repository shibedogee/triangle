import { expect, test } from 'vitest';
import type { NodeDef } from 'triangle/files';
import { changeNode, type EditNode, findNear, fromDef, insertNodes, keepNames, nearName, removeNodes, walk } from '../src/project/nodes.ts';

const lift = (name: string): NodeDef => ({
  name,
  children: [{ name: 'Track', path: { points: [[0, 0], [0, 2]] } }, { name: 'Cart', follower: { path: 'Track' } }],
});
const scene = (): readonly EditNode[] => [
  lift('Lift'), lift('Lift 2'), { name: 'Track', path: { points: [[0, 0]] } }, { name: 'Camera', camera: { follow: 'Lift/Cart' } },
].map((def) => fromDef(def as NodeDef));
const at = (nodes: readonly EditNode[], path: string): EditNode => {
  const node = findNear(nodes, '', path);
  if (node === null) throw new Error(path);
  return node;
};

test('a name means the nearest node that has it', () => {
  const nodes = scene();
  for (const name of ['Lift', 'Lift 2']) {
    const cart = at(nodes, `${name}/Cart`);
    expect(findNear(nodes, cart.id, 'Track')).toBe(at(nodes, `${name}/Track`));
    expect(nearName(nodes, cart.id, at(nodes, `${name}/Track`).id)).toBe('Track');
  }
  expect(nearName(nodes, at(nodes, 'Camera').id, at(nodes, 'Lift 2/Track').id)).toBe('Lift 2/Track');
});

test('names follow nodes that are renamed or moved', () => {
  const nodes = scene();
  const rename = (path: string, name: string): readonly EditNode[] =>
    keepNames(nodes, changeNode(nodes, at(nodes, path).id, (node) => ({ ...node, def: { ...node.def, name } })));
  const followers = (all: readonly EditNode[]): unknown[] => [...walk(all)].flatMap(({ node }) => node.def.follower?.path ?? node.def.camera?.follow ?? []);
  expect(followers(rename('Lift 2/Track', 'Rail'))).toEqual(['Track', 'Rail', 'Lift/Cart']);
  expect(followers(rename('Lift/Cart', 'Seat'))).toEqual(['Track', 'Track', 'Seat']);
  const chased = [{ name: 'Player' }, { name: 'Ghost', agent: { chase: 'Player' } }].map(fromDef);
  const renamed = keepNames(chased, changeNode(chased, chased[0]!.id, (node) => ({ ...node, def: { ...node.def, name: 'Hero' } })));
  expect(renamed[1]!.def.agent).toEqual({ chase: 'Hero' });
  const held = [{ name: 'Door', body: { shapes: [], joints: [{ kind: 'revolute', b: 'Frame' }, { kind: 'weld' }] } }, { name: 'Frame' }].map((def) => fromDef(def as NodeDef));
  const named = keepNames(held, changeNode(held, held[1]!.id, (node) => ({ ...node, def: { ...node.def, name: 'Post' } })));
  expect(named[0]!.def.body?.joints).toEqual([{ kind: 'revolute', b: 'Post' }, { kind: 'weld' }]);
  // What nothing names stays the same objects, so that it isn't drawn anew.
  expect(rename('Lift 2/Track', 'Rail')[0]).toBe(nodes[0]);
  const track = at(nodes, 'Lift/Track');
  const moved = keepNames(nodes, insertNodes(removeNodes(nodes, new Set([track.id])), null, 0, [{ ...track, def: { ...track.def, name: 'Track 2' } }]));
  expect(followers(moved)).toEqual(['Track 2', 'Track', 'Lift/Cart']);
});
