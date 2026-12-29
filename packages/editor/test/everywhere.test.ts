import { afterEach, expect, test } from 'vitest';
import { withKey } from '../src/project/nodes.ts';
import { encode, OpenProject, PROJECT_FILE } from '../src/project/project.ts';
import { editEverywhere, project } from '../src/state.ts';

const PROJECT = { format: 1, name: 'Test', startScene: 'a.scene', display: { width: 640, height: 360 }, layers: [{ name: 'World', z: 0 }, { name: 'Sky', z: -10 }] };
const FILES = {
  [PROJECT_FILE]: PROJECT,
  'a.scene': { format: 1, name: 'A', nodes: [{ name: 'Player', layer: 'World', children: [{ name: 'Hat', layer: 'World' }, { name: 'Cloud', layer: 'Sky' }] }] },
  'b.scene': { format: 1, name: 'B', nodes: [{ name: 'Moon', layer: 'Sky' }] },
  'crate.prefab': { format: 1, node: { name: 'Crate', layer: 'World' } },
  'broken.scene': 'not a scene',
};

async function open(): Promise<OpenProject> {
  const files = new Map(Object.entries(FILES).map(([path, value]) => [path, encode(typeof value === 'string' ? value : JSON.stringify(value))]));
  const store = { read: async () => null, readAll: async () => files, writeAll: async () => {}, remove: async () => {} };
  return (project.value = await OpenProject.open({ id: 'x', name: 'Test', kind: 'browser', opened: 0, renderer: 'auto' }, store));
}
afterEach(() => { project.value = null; });

const layersIn = (own: OpenProject, path: string): string[] => [...JSON.stringify(own.scene(path).value.value).matchAll(/"layer":"(\w+)"/g)].map(([, name]) => name!);

test('a change of all scenes and prefabs, with the settings, is one step of undo', async () => {
  const own = await open();
  const { settings, history } = own;
  history.change(settings, 'Change version', { ...settings.value.peek(), version: '2' });
  const setLayers = (names: readonly string[]) => (): void => history.change(settings, 'Layers', { ...settings.value.peek(), layers: names.map((name, z) => ({ name, z })) });

  expect(editEverywhere('Rename layer', (def) => (def.layer === 'World' ? { ...def, layer: 'Things' } : def), setLayers(['Things', 'Sky']))).toEqual(['a.scene', 'crate.prefab']);
  expect([layersIn(own, 'a.scene'), layersIn(own, 'b.scene'), layersIn(own, 'crate.prefab')]).toEqual([['Things', 'Things', 'Sky'], ['Sky'], ['Things']]);

  expect(editEverywhere('Remove layer', (def) => (def.layer === 'Sky' ? withKey(def, 'layer', undefined) : def), setLayers(['Things']))).toEqual(['a.scene', 'b.scene']);
  expect([layersIn(own, 'a.scene'), layersIn(own, 'b.scene')]).toEqual([['Things', 'Things'], []]);

  expect(history.undo()).toBe('Remove layer');
  expect([layersIn(own, 'a.scene'), layersIn(own, 'b.scene'), settings.value.value.layers?.length]).toEqual([['Things', 'Things', 'Sky'], ['Sky'], 2]);
  expect(history.undo()).toBe('Rename layer');
  expect([layersIn(own, 'a.scene'), layersIn(own, 'crate.prefab')]).toEqual([['World', 'World', 'Sky'], ['World']]);
  expect(settings.value.value).toEqual({ ...PROJECT, version: '2' });
  expect(own.dirty.value.map(({ path }) => path)).toEqual([PROJECT_FILE]);

  history.redo();
  history.redo();
  expect([layersIn(own, 'a.scene'), layersIn(own, 'b.scene'), layersIn(own, 'crate.prefab')]).toEqual([['Things', 'Things'], [], ['Things']]);
  expect(history.canRedo).toBe(false);
});

test('undo shows the file of a step only if it is the only one', async () => {
  const own = await open();
  const shown: string[] = [];
  own.history.onJump = ({ path }) => void shown.push(path);
  editEverywhere('Hide', (def) => ({ ...def, visible: false }));
  own.history.undo();
  expect(shown).toEqual([]);
  editEverywhere('Hide the moon', (def) => (def.name === 'Moon' ? { ...def, visible: false } : def));
  own.history.undo();
  expect(shown).toEqual(['b.scene']);
});
