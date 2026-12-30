import { expect, test, type Page } from '@playwright/test';
import type { NodeDef } from '../../packages/engine/src/runtime/files/scene-file.ts';
import type { RendererBackend } from '../../packages/engine/src/render/index.ts';
import { difference, image, play, startScene } from './scene.ts';
import type { Picture } from '../render/page.ts';

const WIDTH = 320;
const HEIGHT = 240;
/** Where the lines are that are one pixel thick, in pixels of the game. */
const ROWS = [20, 41, 63, 86, 110];
const COLUMNS = [200, 221, 243, 266, 290];

const line = (name: string, position: [number, number], size: [number, number], rest: Partial<NodeDef> = {}): NodeDef =>
  ({ name, position, sprite: { texture: 'white.png', size, anchor: [0, 0] }, ...rest });

/** A meter is a pixel. The lines lie across each other's free half, so each can be looked at alone. */
const nodes: NodeDef[] = [
  { name: 'Camera', position: [WIDTH / 2, HEIGHT / 2], camera: {} },
  ...ROWS.map((y) => line(`Row ${y}`, [0, y], [150, 1])),
  ...COLUMNS.map((x) => line(`Column ${x}`, [x, 130], [1, 110])),
  { name: 'Bar', type: 'Panel', background: '#00ff00', x: 0, y: 200, width: 150, height: 1 },
];

const start = (page: Page, backend: RendererBackend, filter: 'nearest' | 'linear' = 'nearest'): Promise<string[]> =>
  startScene(page, backend, {
    nodes,
    files: { 'white.png': image('W', { W: [255, 255, 255, 255] }) },
    project: {
      display: { width: WIDTH, height: HEIGHT, background: '#000000' },
      world: { pixelsPerMeter: 1, gravity: [0, 0] },
      rendering: { textureFilter: filter },
    },
  });

const resize = (page: Page, width: number, height: number): Promise<void> =>
  page.evaluate(async ([width, height]) => {
    Object.assign(document.querySelector('canvas')!.style, { width: `${width}px`, height: `${height}px` });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, [width, height] as const);

/** How much light there is around a place, in lines of full brightness: of the red from the scene, or of the green. */
function light({ drawn }: Picture, at: number, along: number, isRow: boolean, channel: number): number {
  let sum = 0;
  for (let i = Math.max(Math.floor(at) - 2, 0); i <= Math.floor(at) + 3; i++) {
    const [x, y] = isRow ? [along, i] : [i, along];
    sum += drawn.pixels[4 * (y * drawn.width + x) + channel]!;
  }
  return sum / 255;
}

for (const backend of ['webgpu', 'webgl2'] as const) {
  for (const filter of ['nearest', 'linear'] as const) {
    test(`no thin line is lost in a small view, with the ${filter} filter on ${backend}`, async ({ page }) => {
      const problems = await start(page, backend, filter);
      for (const width of [300, 240, 200, 160, 120, 96]) {
        const scale = width / WIDTH;
        await resize(page, width, HEIGHT * scale);
        const drawn = await play(page, 0.02, `small-${width}-${filter}-${backend}`);
        expect([drawn.drawn.width, drawn.drawn.height]).toEqual([width, HEIGHT * scale]);
        const seen = [
          ...ROWS.map((y) => light(drawn, y * scale, Math.floor(70 * scale), true, 0)),
          ...COLUMNS.map((x) => light(drawn, x * scale, Math.floor(190 * scale), false, 0)),
          light(drawn, 200 * scale, Math.floor(70 * scale), true, 1),
        ];
        // Each has the share of the light that it has of the picture, wherever it lies.
        for (const each of seen) expect(Math.abs(each - scale), `${width}: ${seen.map((one) => one.toFixed(2)).join(' ')}`).toBeLessThan(0.02);
      }
      expect(problems).toEqual([]);
    });
  }
}

test('a small view is the same on both renderers', async ({ page, context }) => {
  const pictures = [];
  for (const [each, backend] of [[page, 'webgpu'], [await context.newPage(), 'webgl2']] as const) {
    await start(each, backend);
    await resize(each, 213, 160);
    pictures.push(await play(each, 0.02));
  }
  expect(difference(pictures[0]!, pictures[1]!)).toBeLessThanOrEqual(1);
});
