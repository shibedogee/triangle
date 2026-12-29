import { expect, test, type Page } from '@playwright/test';
import type { ProjectFile } from '../../packages/engine/src/runtime/files/project-file.ts';
import type { NodeDef } from '../../packages/engine/src/runtime/files/scene-file.ts';
import type { RendererBackend } from '../../packages/engine/src/render/index.ts';
import { difference, image, play, startScene } from './scene.ts';

const WHITE = image('W', { W: [255, 255, 255, 255] });
/** A square of 2 x 2 m in the middle of the world, and one of 40 x 40 pixels in a corner of the picture. */
const nodes: NodeDef[] = [
  { name: 'Square', sprite: { texture: 'white.png', size: [2, 2], tint: '#ff0000' } },
  { name: 'Corner', type: 'Panel', background: '#00ff00', anchor: 'bottomRight', width: 40, height: 40 },
];

async function start(page: Page, backend: RendererBackend, display: ProjectFile['display'], box: readonly [number, number]) {
  const problems = await startScene(page, backend, {
    nodes,
    files: { 'white.png': WHITE },
    project: { display: { width: 640, height: 360, background: '#0000ff', ...display }, world: { pixelsPerMeter: 20 } },
  });
  const resize = (width: number, height: number) =>
    page.evaluate(async ([width, height]) => {
      Object.assign(document.querySelector('canvas')!.style, { width: `${width}px`, height: `${height}px` });
      // The browser tells of the new size after the next layout.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, [width, height] as const);
  await resize(...box);
  return { problems, resize };
}

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`an adaptive picture fills a wider screen, and nothing in it is stretched, on ${backend}`, async ({ page }) => {
    const { problems, resize } = await start(page, backend, { aspect: 'adaptive', cropLimit: 0.1, beyondLimit: 'extend' }, [640, 360]);
    await play(page, 0.1);
    await resize(800, 200);
    // It is paused, and shows the new shape all the same.
    const picture = await page.evaluate(() => window.game.capture().then(({ width, height }) => [width, height]));
    expect(picture).toEqual([800, 200]);
    const drawn = await play(page, 0.1, `aspect-extend-${backend}`);
    // 200 pixels are 288 of the game, so a meter has 20 / 1.44 of them.
    const half = 20 / 1.44;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      expect(drawn.at(Math.round(400 + dx * (half - 2)), Math.round(100 + dy * (half - 2)))).toMatch(/^ff0000/);
      expect(drawn.at(Math.round(400 + dx * (half + 2)), Math.round(100 + dy * (half + 2)))).toMatch(/^0000ff/);
    }
    expect(drawn.at(798, 198)).toMatch(/^00ff00/);
    expect(drawn.at(800 - 26, 198)).toMatch(/^00ff00/);
    expect(drawn.at(800 - 30, 198)).toMatch(/^0000ff/);
    expect(problems).toEqual([]);
  });

  test(`beyond the crop limit the page shows black edges, on ${backend}`, async ({ page }) => {
    const { problems } = await start(page, backend, { aspect: 'adaptive', cropLimit: 0.1 }, [800, 200]);
    const drawn = await play(page, 0.1);
    // 800 x 288 pixels of the game.
    expect([drawn.drawn.width, drawn.drawn.height]).toEqual([556, 200]);
    expect(drawn.at(554, 198)).toMatch(/^00ff00/);
    const look = await page.evaluate(() => {
      const { objectFit, backgroundColor } = getComputedStyle(document.querySelector('canvas')!);
      return { objectFit, backgroundColor };
    });
    expect(look).toEqual({ objectFit: 'contain', backgroundColor: 'rgb(0, 0, 0)' });
    expect(problems).toEqual([]);
  });
}

test('an adaptive picture is the same on both renderers', async ({ page, context }) => {
  const pictures = [];
  for (const [each, backend] of [[page, 'webgpu'], [await context.newPage(), 'webgl2']] as const) {
    await start(each, backend, { aspect: 'adaptive' }, [500, 400]);
    pictures.push(await play(each, 0.1));
  }
  expect(difference(pictures[0]!, pictures[1]!)).toBeLessThanOrEqual(2);
});
