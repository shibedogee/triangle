import { afterEach, expect, test } from 'vitest';
import type { NodeDef } from 'triangle/files';
import { cleanName, liveTexturesOf, newTextureName, showsTexture, withTextureName } from '../src/project/live-textures.ts';
import { withLayers } from '../src/project/nodes.ts';
import { encode, OpenProject, PROJECT_FILE } from '../src/project/project.ts';
import { firstFrame } from '../src/scene/frame.ts';
import { editEverywhere, project } from '../src/state.ts';

const PROJECT = { format: 1, name: 'Test', startScene: 'a.scene', display: { width: 640, height: 360 } };
const map = { name: 'Map', width: 160, height: 90 };
const FILES = {
  [PROJECT_FILE]: PROJECT,
  'a.scene': { format: 1, name: 'A', nodes: [{ name: 'Guard', camera: { texture: { name: 'Guard', width: 64, height: 48, fps: 10 } } }, { name: 'MainCamera', camera: {} }, { name: 'Screen', sprite: { texture: 'camera:Map' } }] },
  'b.scene': { format: 1, name: 'B', nodes: [{ name: 'Above', children: [{ name: 'MapCamera', camera: { texture: map } }] }] },
  'monitor.prefab': { format: 1, node: { name: 'camera:Map', sprite: { texture: 'camera:Map' }, text: { text: 'camera:Map' }, script: { file: 'a.js', props: { picture: 'camera:Map', other: 'camera:Map 2' } } } },
  'broken.scene': 'not a scene',
};

async function open(): Promise<OpenProject> {
  const files = new Map(Object.entries(FILES).map(([path, value]) => [path, encode(typeof value === 'string' ? value : JSON.stringify(value))]));
  const store = { readAll: async () => files, read: async () => null, writeAll: async () => {}, remove: async () => {} };
  return (project.value = await OpenProject.open({ id: 'x', name: 'Test', kind: 'browser', opened: 0, renderer: 'auto' }, store));
}
afterEach(() => { project.value = null; });

test('the textures of all cameras are found, those of the open scene first', async () => {
  const own = await open();
  const found = (first: string): unknown => liveTexturesOf(own, first).map(({ name, path, node, width }) => [name, path, node.def.name, width]);
  expect(found('a.scene')).toEqual([['Guard', 'a.scene', 'Guard', 64], ['Map', 'b.scene', 'MapCamera', 160]]);
  expect(found('b.scene')).toEqual([['Map', 'b.scene', 'MapCamera', 160], ['Guard', 'a.scene', 'Guard', 64]]);
  expect(newTextureName('Map', liveTexturesOf(own))).toBe('Map 2');
  expect(newTextureName('Player/Camera: 1.5', liveTexturesOf(own))).toBe('Player Camera  1 5');
  expect(newTextureName('...', [])).toBe('Camera');
  expect(cleanName(' small.map ')).toBe('small map');
});

test('a texture with another name is shown everywhere as before, in one step of undo', async () => {
  const own = await open();
  expect(editEverywhere('Rename Map', (def) => withTextureName(def, 'Map', 'Radar'))).toEqual(['a.scene', 'b.scene', 'monitor.prefab']);
  const nodes = (path: string) => own.scene(path).value.value.nodes;
  expect(nodes('a.scene')[2]!.def.sprite).toEqual({ texture: 'camera:Radar' });
  expect(nodes('b.scene')[0]!.children[0]!.def.camera).toEqual({ texture: { ...map, name: 'Radar' } });
  // Words and names of nodes only look like it.
  expect(nodes('monitor.prefab')[0]!.def).toMatchObject({ name: 'camera:Map', sprite: { texture: 'camera:Radar' }, text: { text: 'camera:Map' }, script: { props: { picture: 'camera:Radar', other: 'camera:Map 2' } } });
  expect([showsTexture(nodes('a.scene'), 'Radar'), showsTexture(nodes('a.scene'), 'Map'), showsTexture(nodes('b.scene'), 'Radar')]).toEqual([true, false, false]);
  own.history.undo();
  expect(nodes('a.scene')[2]!.def.sprite).toEqual({ texture: 'camera:Map' });
  const untouched: NodeDef = { name: 'Hero', sprite: { texture: 'camera:Map 2' } };
  expect(withTextureName(untouched, 'Map', 'Radar')).toBe(untouched);
});

test('cameras that show only some layers follow the names of these', () => {
  const def: NodeDef = { name: 'Map', layer: 'Icons', camera: { zoom: 2, layers: ['Ground', 'Icons'] } };
  expect(withLayers(def, new Map([['Icons', 'Signs']]))).toEqual({ name: 'Map', layer: 'Signs', camera: { zoom: 2, layers: ['Ground', 'Signs'] } });
  expect(withLayers(def, new Map([['Icons', undefined]]))).toEqual({ name: 'Map', camera: { zoom: 2, layers: ['Ground'] } });
  expect(withLayers(def, new Map([['Sky', 'Air']]))).toBe(def);
});

test('the frame of the game is that of the first camera for the screen', async () => {
  const own = await open();
  const at = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  const { nodes } = own.scene('a.scene').value.value;
  const display = { width: 640, height: 360, perMeter: 32 };
  expect(firstFrame(nodes, display, (id) => ({ ...at, tx: id === nodes[1]!.id ? 5 : 0 }))).toEqual({ x: -5, y: -5.625, width: 20, height: 11.25 });
});
