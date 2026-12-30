import { signal } from '@preact/signals';
import { expect, test } from 'vitest';
import type { ProjectFile } from 'triangle/files';
import { Draft, type Settings } from '../src/project/draft.ts';

const FILE: ProjectFile = { format: 1, name: 'Game', startScene: 'a.scene', rendering: { renderer: 'webgl2' }, layers: [{ name: 'World', z: 0 }, { name: 'Front', z: 10 }] };
const start = (project: ProjectFile = FILE) => {
  const saved = signal<Settings>({ project, editor: { formats: true, builds: true, reloads: true, opensGame: true, showsFolder: false } });
  return { saved, draft: new Draft(saved) };
};
const changed = (draft: Draft): string[] => draft.changed.value.map(({ label }) => label);

test('changes lie over what the project has, and end when they are taken back', () => {
  const { saved, draft } = start();
  draft.set('project.display.width', 640);
  draft.set('project.display.height', 360);
  expect(changed(draft)).toEqual(['Game resolution']);
  expect(draft.now.value.project.display).toEqual({ width: 640, height: 360 });
  // Something else changes in the project meanwhile.
  saved.value = { ...saved.value, project: { ...FILE, version: '2.0' } };
  expect(draft.now.value.project).toMatchObject({ version: '2.0', display: { width: 640 } });
  // What a setting is by itself is no change, also where the file didn't say it.
  draft.set('project.display.width', 1280);
  draft.set('project.display.height', undefined);
  expect(changed(draft)).toEqual([]);
  draft.history.undo();
  expect(changed(draft)).toEqual(['Game resolution']);
  draft.drop();
  expect(changed(draft)).toEqual([]);
  expect(draft.history.canUndo).toBe(false);
});

test('what holds nothing any more is taken out of the file', () => {
  const { draft } = start();
  draft.set('project.rendering.renderer', undefined);
  expect(draft.now.value.project).not.toHaveProperty('rendering');
  draft.set('project.audio.buses.Master.volume', 0.5);
  expect(draft.now.value.project.audio).toEqual({ buses: { Master: { volume: 0.5 } } });
  draft.set('project.audio.buses.Master.volume', undefined);
  expect(draft.now.value.project).not.toHaveProperty('audio');
});

test('a section goes back to how a new project has it, but the names of things stay', () => {
  const { draft } = start({ ...FILE, version: '3', id: 'mine' });
  expect(draft.canReset('Rendering')).toBe(true);
  draft.reset('Rendering');
  expect(draft.canReset('Rendering')).toBe(false);
  expect(changed(draft)).toEqual(['Renderer target']);
  draft.set('editor.formats', false);
  draft.reset('Scripting');
  expect(changed(draft)).toEqual(['Renderer target']);
  draft.reset('General');
  expect(draft.now.value.project).toMatchObject({ name: 'Game', id: 'mine' });
  expect(draft.now.value.project).not.toHaveProperty('version');
  expect(draft.canReset('Layers and tags')).toBe(false);
});

test('nodes follow layers through several new names, and lose those that are taken out', () => {
  const { draft } = start();
  draft.renameLayer(0, 'Middle');
  draft.renameLayer(0, 'Things');
  expect([...draft.layerNames()]).toEqual([['World', 'Things']]);
  // Another layer gets the name that is free now.
  draft.renameLayer(1, 'World');
  expect([...draft.layerNames()]).toEqual([['World', 'Things'], ['Front', 'World']]);
  draft.setLayers('Remove layer', draft.now.value.project.layers!.toSpliced(0, 1));
  expect([...draft.layerNames()]).toEqual([['World', undefined], ['Front', 'World']]);
  draft.setLayers('Add layer', [...draft.now.value.project.layers!, { name: 'New', z: 20 }]);
  expect([...draft.layerNames()]).toEqual([['World', undefined], ['Front', 'World']]);
  draft.renameLayer(0, 'Front');
  expect([...draft.layerNames()]).toEqual([['World', undefined]]);
});
