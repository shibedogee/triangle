import { expect, test, type Page } from '@playwright/test';
import type { NodeDef } from '../../packages/engine/src/runtime/files/scene-file.ts';
import type { RendererBackend } from '../../packages/engine/src/render/index.ts';
import { difference, image, play, startScene } from './scene.ts';

const HERO = image(`
  rrrrr
  rwwwr
  rwbwr
  rwwwr
  rrrrr`, { r: [255, 0, 0, 255], w: [255, 255, 255, 255], b: [0, 0, 255, 255] });
const FLOOR = image(`
  gG
  Gg`, { g: [0, 128, 0, 255], G: [0, 255, 0, 255] });

const nodes: NodeDef[] = [
  { name: 'Floor', position: [0.03, 1.02], z: -1, sprite: { texture: 'floor.png', fit: 'tile', size: [30, 4] } },
  { name: 'Hero', position: [0.77, 0.41], sprite: { texture: 'hero.png' } },
  { name: 'Screen', position: [4, -3], sprite: { texture: 'camera:security' } },
  { name: 'Security', position: [0.8, 0.4], camera: { zoom: 2, texture: { name: 'security', width: 32, height: 24, fps: 10 } } },
  { name: 'Main', position: [0.31, 0.07], camera: {} },
];

/** 160 x 90 pixels of art, 10 of which are a meter, on a canvas of 500 x 300. */
const start = (page: Page, backend: RendererBackend): Promise<string[]> =>
  startScene(page, backend, {
    nodes,
    files: { 'hero.png': HERO, 'floor.png': FLOOR },
    project: { display: { width: 160, height: 90, background: '#101010' }, world: { pixelsPerMeter: 10, gravity: [0, 0] }, rendering: { pixelArt: true } },
  });

const resize = (page: Page, width: number, height: number): Promise<void> =>
  page.evaluate(async ([width, height]) => {
    Object.assign(document.querySelector('canvas')!.style, { width: `${width}px`, height: `${height}px` });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, [width, height] as const);

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`pixel art is drawn in squares of whole pixels that never blur, on ${backend}`, async ({ page }) => {
    const problems = await start(page, backend);
    await resize(page, 500, 300);
    const drawn = await play(page, 0.1, `pixel-art-${backend}`);
    // Three pixels of the canvas for each of the art, though 3.125 would fit.
    expect([drawn.drawn.width, drawn.drawn.height]).toEqual([480, 270]);
    for (let y = 0; y < 270; y += 3) {
      for (let x = 0; x < 480; x += 3) {
        const colors = new Set([0, 1, 2].flatMap((dy) => [0, 1, 2].map((dx) => drawn.at(x + dx, y + dy))));
        if (colors.size !== 1) throw new Error(`Several colors at ${x / 3}, ${y / 3}: ${[...colors].join(' ')}`);
      }
    }
    // The hero in the scene has 5 x 5 pixels, and on the screen of the camera, which is zoomed, 10 x 10.
    const count = (color: string, from: number, to: number) => {
      let found = 0;
      for (let y = 1; y < 270; y += 3) for (let x = from * 3 + 1; x < to * 3; x += 3) if (drawn.at(x, y) === color) found += 1;
      return found;
    };
    expect(count('0000ff', 0, 100)).toBe(1);
    expect(count('ffffff', 0, 100)).toBe(8);
    expect(count('0000ff', 100, 160)).toBe(4);
    expect(count('ffffff', 100, 160)).toBe(32);
    expect(problems).toEqual([]);
  });

  test(`the screen of a security camera is drawn ten times a second, on ${backend}`, async ({ page }) => {
    const problems = await start(page, backend);
    await play(page, 0.1);
    /** Where the blue eye of the hero is on the screen of the camera, in each frame. */
    const seen = await page.evaluate(async () => {
      const seen: string[] = [];
      const hero = window.game.scene.find('Hero') as import('../../packages/engine/src/incline.ts').Node2D;
      for (let frame = 0; frame < 24; frame++) {
        hero.position.x -= 0.02;
        window.game.advance(1 / 60);
        const { width, data } = await window.game.capture();
        const scale = width / 160;
        for (let x = 100; x < 160; x++) {
          const at = 4 * (Math.floor((x + 0.5) * scale) + width * Math.floor(14.5 * scale));
          if (data[at] === 0 && data[at + 1] === 0 && data[at + 2] === 255) { seen.push(String(x)); break; }
        }
      }
      return seen;
    });
    const changes = seen.filter((place, frame) => frame > 0 && place !== seen[frame - 1]).length;
    expect(seen.length).toBe(24);
    expect(changes).toBeGreaterThanOrEqual(3);
    expect(changes).toBeLessThanOrEqual(4);
    expect(problems).toEqual([]);
  });
}

test('pixel art is the same on both renderers', async ({ page, context }) => {
  const pictures = [];
  for (const [each, backend] of [[page, 'webgpu'], [await context.newPage(), 'webgl2']] as const) {
    await start(each, backend);
    pictures.push(await play(each, 0.1));
  }
  expect(difference(pictures[0]!, pictures[1]!)).toBe(0);
});
