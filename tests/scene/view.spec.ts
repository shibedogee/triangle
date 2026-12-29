import { expect, test, type Page } from '@playwright/test';
import type { ProjectFile } from '../../packages/engine/src/runtime/files/project-file.ts';
import type { ViewNode } from '../../packages/engine/src/runtime/scene-view.ts';
import type { RendererBackend } from '../../packages/engine/src/render/index.ts';
import { BACKENDS, collectProblems, Picture } from '../render/page.ts';
import { difference, image } from './scene.ts';

const tiles = image('rrgg\nrrgg', { r: [220, 60, 40, 255], g: [60, 180, 80, 255] });
const project: ProjectFile = { format: 1, name: 'Test', startScene: 'test.scene', display: { width: 640, height: 360 }, files: ['tiles.png', 'tiles.tileset', 'level.tilemap'] };
const nodes: readonly ViewNode[] = [
  { id: 'map', def: { name: 'Map', tilemap: { map: 'level.tilemap' } }, children: [] },
  { id: 'tile', def: { name: 'Tile', position: [3, -2], rotation: 0.5, sprite: { texture: 'tiles.png', size: [2, 1] } }, children: [] },
  { id: 'lamp', def: { name: 'Lamp', position: [-2, 0], light: { color: '#ffe0a0', radius: 6, intensity: 1.5 } }, children: [] },
];

/** Shows a scene as the editor does, then changes a file that another one uses, and shows it again. */
async function show(page: Page, backend: RendererBackend): Promise<{ before: Picture; after: Picture; problems: unknown[] }> {
  const problems: unknown[] = collectProblems(page);
  await page.goto('/tests/blank.html');
  const { pictures, wrong } = await page.evaluate(async ({ backend, project, nodes, png }) => {
    const path: string = '/packages/engine/src/editor.ts';
    const { createSceneView } = (await import(path)) as typeof import('../../packages/engine/src/editor.ts');
    const files: Record<string, BodyInit> = {
      'tiles.png': new Uint8Array(png),
      'tiles.tileset': JSON.stringify({ format: 1, image: 'tiles.png', grid: { width: 2, height: 2 } }),
      'level.tilemap': JSON.stringify({ format: 1, tileset: 'tiles.tileset', tileSize: [1, 1], chunks: [{ column: -5, row: 1, width: 10, cells: [1, 1, 1, 1, 1, 2, 2, 2, 2, 2] }] }),
    };
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const view = await createSceneView({ canvas, project, renderer: backend, fetch: async (path) => (files[path] === undefined ? new Response(null, { status: 404 }) : new Response(files[path])) });
    view.resize(320, 180);
    const take = async (): Promise<{ width: number; height: number; pixels: number[] }> => {
      const { width, height, data } = await view.capture(1, { x: 0, y: 0, width: 20, height: 11.25 });
      return { width, height, pixels: [...data] };
    };
    await view.show(nodes, '#606080');
    const before = await take();
    files['tiles.tileset'] = JSON.stringify({ format: 1, image: 'tiles.png', grid: { width: 2, height: 2 }, tiles: { 0: { solid: true } } });
    view.forget(['tiles.tileset']);
    await view.show(nodes, '#606080');
    const after = await take();
    const wrong = [...view.problems.values()].flatMap((each) => [...each.values()].map(({ message }) => message));
    view.destroy();
    return { pictures: [before, after], wrong };
  }, { backend, project, nodes, png: [...tiles] });
  const [before, after] = pictures.map((each) => new Picture({ ...each, backend, stats: { drawCalls: 0, sprites: 0 } }));
  return { before: before!, after: after!, problems: [...problems, ...wrong] };
}

test("the editor's view looks the same on both graphics APIs, also after a file has changed", async ({ page }) => {
  const pictures: Picture[] = [];
  for (const backend of BACKENDS) {
    const { before, after, problems } = await show(page, backend);
    expect(problems).toEqual([]);
    expect(difference(before, after)).toBe(0);
    pictures.push(before);
  }
  expect(difference(pictures[0]!, pictures[1]!)).toBeLessThanOrEqual(2);
  // 32 pixels are a meter, and the middle of the picture is the middle of the world.
  const [r, g] = [pictures[0]!.at(100, 130), pictures[0]!.at(220, 130)].map((color) => [Number.parseInt(color.slice(0, 2), 16), Number.parseInt(color.slice(2, 4), 16)]);
  expect(r![0]).toBeGreaterThan(r![1]! * 2);
  expect(g![1]).toBeGreaterThan(g![0]! * 1.5);
});

test('a sprite with an animator shows the first frame of what it starts with', async ({ page }) => {
  const problems: unknown[] = collectProblems(page);
  await page.goto('/tests/blank.html');
  const answers = await page.evaluate(async ({ project, png }) => {
    const path: string = '/packages/engine/src/editor.ts';
    const { createSceneView } = (await import(path)) as typeof import('../../packages/engine/src/editor.ts');
    const files: Record<string, BodyInit> = {
      'hero.png': new Uint8Array(png),
      'hero.sheet': JSON.stringify({ format: 1, grid: { width: 2, height: 2 }, slices: { all: { x: 0, y: 0, width: 4, height: 1 } }, animations: { walk: { frames: [1, 0] }, lie: { frames: ['all'] } } }),
    };
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const view = await createSceneView({ canvas, project: { ...project, files: Object.keys(files) }, renderer: 'webgl2', fetch: async (path) => new Response(files[path]) });
    const node = (id: string, animator?: object): ViewNode => ({ id, def: { name: id, sprite: { texture: 'hero.png' }, ...(animator && { animator }) }, children: [] });
    await view.show([node('plain'), node('walks', { autoplay: 'walk' }), node('lies', { autoplay: 'lie' }), node('waits', {}), node('wrong', { autoplay: 'run' })], null);
    const size = (id: string): number[] => { const { width, height } = view.boxOf(id, { x: 0, y: 0, width: 20, height: 11.25 })!.rect; return [width * 32, height * 32]; };
    const result = { sizes: ['plain', 'walks', 'lies', 'waits', 'wrong'].map(size), wrong: [...view.problems].map(([id, each]) => [id, ...[...each.values()].map(({ message }) => message)]) };
    view.destroy();
    return result;
  }, { project, png: [...tiles] });
  expect(answers.sizes).toEqual([[4, 2], [2, 2], [4, 1], [4, 2], [4, 2]]);
  expect(answers.wrong).toEqual([['wrong', 'There is no animation "run" to start with']]);
  expect(problems).toEqual([]);
});

test('the view knows which of two nodes is in front', async ({ page }) => {
  const problems: unknown[] = collectProblems(page);
  await page.goto('/tests/blank.html');
  const answers = await page.evaluate(async (project) => {
    const path: string = '/packages/engine/src/editor.ts';
    const { createSceneView } = (await import(path)) as typeof import('../../packages/engine/src/editor.ts');
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const view = await createSceneView({ canvas, project, renderer: 'webgl2', fetch: async () => new Response(null, { status: 404 }) });
    view.resize(320, 180);
    const node = (id: string, z = 0, children: ViewNode[] = [], more: object = {}): ViewNode => ({ id, def: { name: id, z, ...more }, children });
    const [body, arm] = [node('body'), node('arm')];
    const seen: boolean[] = [];
    const ask = async (nodes: ViewNode[], id: string, other: string): Promise<void> => {
      await view.show(nodes, '#000000');
      seen.push(view.isInFront(id, other), view.isInFront(other, id));
    };
    await ask([body, arm], 'arm', 'body');
    // The order in the tree counts as it is now, and not as it was at first.
    await ask([arm, body], 'arm', 'body');
    await ask([node('arm', 1), body], 'arm', 'body');
    await ask([node('body', 0, [node('arm', -1)], { drawsAsOne: true })], 'arm', 'body');
    // What is inside of a character is as far in front as the character.
    await ask([node('hero', 0, [node('sword', 9)], { drawsAsOne: true }), node('tree', 1)], 'sword', 'tree');
    view.destroy();
    return seen;
  }, project);
  expect(answers).toEqual([true, false, false, true, true, false, false, true, false, true]);
  expect(problems).toEqual([]);
});

test('the view knows where a picture is see-through', async ({ page }) => {
  const problems: unknown[] = collectProblems(page);
  await page.goto('/tests/blank.html');
  // Only the left half of the second part has a color.
  const png = image('....\n....\nc...\nc...', { c: [220, 60, 40, 255] });
  const answers = await page.evaluate(async ({ project, png }) => {
    const path: string = '/packages/engine/src/editor.ts';
    const { createSceneView } = (await import(path)) as typeof import('../../packages/engine/src/editor.ts');
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const view = await createSceneView({ canvas, project, renderer: 'webgl2', fetch: async (path) => (path === 'half.png' ? new Response(new Uint8Array(png)) : new Response(null, { status: 404 })) });
    view.resize(320, 180);
    const sprite = { texture: 'half.png', frame: { x: 0, y: 2, width: 2, height: 2 }, size: [2, 2] as const };
    await view.show([
      { id: 'plain', def: { name: 'plain', sprite }, children: [] },
      { id: 'turned', def: { name: 'turned', position: [10, 0], rotation: Math.PI / 2, sprite: { ...sprite, flipX: true } }, children: [] },
      { id: 'none', def: { name: 'none' }, children: [] },
    ], '#000000');
    const ask = (id: string, x: number, y: number, margin = 0): boolean => view.isClear(id, x, y, margin);
    const seen = [
      ask('plain', -0.5, 0.5), ask('plain', 0.5, 0.5), ask('plain', 0.5, 0.5, 0.6),
      // Mirrored, the color is on the right, which is below after a quarter turn.
      ask('turned', 10, 0.5), ask('turned', 10, -0.5), ask('none', 0, 0),
    ];
    view.destroy();
    return seen;
  }, { project: { ...project, files: ['half.png'] }, png: [...png] });
  expect(answers).toEqual([false, true, false, false, true, false]);
  expect(problems).toEqual([]);
});
