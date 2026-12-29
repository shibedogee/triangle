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
    const wrong = [...view.problems.values()].flatMap((each) => [...each.values()]);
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
