import { expect, test } from 'vitest';
import type { ProjectFile } from '../../src/runtime/files/project-file.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { SceneView, type ViewNode } from '../../src/runtime/scene-view.ts';
import { FakeRenderer, projectFile } from './fakes.ts';

const viewNode = ({ children = [], ...def }: NodeDef): ViewNode => ({ id: def.name, def, children: children.map(viewNode) });

async function open(...defs: NodeDef[]) {
  return openWith({}, ...defs);
}

async function openWith(project: Partial<ProjectFile>, ...defs: NodeDef[]) {
  const renderer = new FakeRenderer({ width: 640, height: 480 } as HTMLCanvasElement, 'auto');
  const view = new SceneView(renderer, {
    fetch: async () => new Response(''),
    decodeImage: async () => ({ width: 32, height: 32, data: new Uint8Array(0) }),
    loadFont: async () => { throw new Error('No fonts here'); },
    createCanvas: () => { throw new Error('No canvas here'); },
  } as ConstructorParameters<typeof SceneView>[1], projectFile({ files: ['a.png'], layers: [{ name: 'Icons', z: 1 }], ...project }));
  const show = async (...nodes: NodeDef[]) => {
    await view.show(nodes.map(viewNode), null);
    view.draw(1, { x: -10, y: -7, width: 20, height: 14 });
    return renderer.lastPicture!;
  };
  return { renderer, view, show, first: await show(...defs) };
}

const map = (width: number, more: NodeDef['camera'] = {}): NodeDef => ({ name: 'Map', position: [9, 0], camera: { texture: { name: 'map', width, height: 32 }, ...more } });
const picture: NodeDef = { name: 'Picture', sprite: { texture: 'camera:map' } };

test('the editor shows what cameras draw, where they are before anything runs', async () => {
  const { view, first, show } = await open(picture, map(64), { name: 'Hero', position: [3, 4] });
  expect(view.problems.size).toBe(0);
  expect(first.textures).toHaveLength(1);
  expect(first.textures![0]!.view.camera).toMatchObject({ x: 9, y: 0, width: 2, height: 1 });
  const followed = await show(picture, map(64, { follow: 'Hero', zoom: 2, limits: { x: 0, y: 0, width: 3, height: 9 } }), { name: 'Hero', position: [3, 4] });
  expect(followed.textures![0]!.view.camera).toMatchObject({ x: 2.5, y: 4, width: 1 });
});

test('another size makes the texture anew, and whatever shows it', async () => {
  const { show, renderer } = await open(picture, map(64));
  const hidden: NodeDef = { ...picture, visible: false };
  await show(hidden, map(96));
  const { textures, views } = await show(picture, map(96));
  expect(textures![0]!.target.width).toBe(96);
  expect(views[0]!.items[0]).toMatchObject({ width: 3, texture: textures![0]!.target });
  expect(renderer.targets.map(({ destroyed }) => destroyed)).toEqual([true, false]);
});

test('a name that no camera has is a problem of the node that uses it', async () => {
  const { view, show } = await open(picture);
  expect(view.problems.get('Picture')?.get('sprite')?.message).toContain('"map"');
  await show(picture, map(64));
  expect(view.problems.size).toBe(0);
});

test('a layer that is hidden in the editor is still on the textures', async () => {
  const icon: NodeDef = { name: 'Icon', position: [9, 0], layer: 'Icons', sprite: { texture: 'a.png' } };
  const { view, first, renderer } = await open(picture, map(64), icon);
  expect([first.views[0]!.items.length, first.textures![0]!.view.items.length]).toEqual([2, 2]);
  view.hiddenLayers = new Set(['Icons', 'Gone']);
  view.draw(1, { x: -10, y: -7, width: 20, height: 14 });
  const { views, textures } = renderer.lastPicture!;
  expect([views[0]!.items.length, textures![0]!.view.items.length]).toEqual([1, 2]);
});

test('elements are shown before the font of the project is there, and say so if it never comes', async () => {
  const label: NodeDef = { name: 'Words', type: 'Label', text: '' };
  const { view } = await openWith({ files: ['a.fnt'], text: { font: 'a.fnt' } }, label);
  expect(view.problems.get('Words')?.get('font')?.message).toContain('a.fnt');
});

test('an image that is to be drawn in another way is made anew, and cuts leave it as it is', async () => {
  let sheet: object = { format: 1 };
  const renderer = new FakeRenderer({ width: 640, height: 480 } as HTMLCanvasElement, 'auto');
  const view = new SceneView(renderer, {
    fetch: async (url: string) => new Response(url.endsWith('.sheet') ? JSON.stringify(sheet) : ''),
    decodeImage: async () => ({ width: 32, height: 32, data: new Uint8Array(0) }),
  } as unknown as ConstructorParameters<typeof SceneView>[1], projectFile({ files: ['a.png', 'a.sheet'] }));
  const change = async (next: object) => {
    sheet = { format: 1, ...next };
    view.forget(['a.sheet']);
    await view.show([viewNode({ name: 'A', sprite: { texture: 'a.png' } })], null);
    return renderer.textures.map(({ options, destroyed }) => [options!.filter, destroyed]);
  };
  expect(await change({})).toEqual([['nearest', false]]);
  expect(await change({ grid: { width: 16, height: 16 } })).toEqual([['nearest', false]]);
  expect(await change({ filter: 'linear' })).toEqual([['nearest', true], ['linear', false]]);
  expect(view.problems.size).toBe(0);
});
