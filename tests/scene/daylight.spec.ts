import { expect, test } from '@playwright/test';
import { BACKENDS } from '../render/page.ts';
import { difference, image, play, startScene, type TestScene } from './scene.ts';

/** Normal maps that face to the left, up and to the right, each half to the viewer. */
const facing = image('lur', { l: [38, 128, 218, 255], u: [128, 218, 218, 255], r: [218, 128, 218, 255] });
const white = image('www', { w: [255, 255, 255, 255] });

const scene: TestScene = {
  lighting: { ambient: '#000000' },
  files: { 'white.png': white, 'facing.png': facing },
  nodes: [
    { name: 'Floor', sprite: { texture: 'white.png', size: [20, 11.25] } },
    { name: 'Tiles', position: [-6, 0], sprite: { texture: 'white.png', normalMap: 'facing.png', size: [3, 1] } },
    { name: 'Wall', occluder: { points: [[0, -1], [1, -1], [1, 1], [0, 1]] } },
    // Far away, since that makes no difference.
    { name: 'Sun', position: [300, 80], light: { kind: 'directional', shadows: true } },
  ],
};

test('directional light shines everywhere, with normal maps and shadows, on both graphics APIs', async ({ page }) => {
  const pictures = [];
  for (const backend of BACKENDS) {
    const problems = await startScene(page, backend, scene);
    pictures.push(await play(page, 0.02, `daylight-${backend}`));
    expect(problems).toEqual([]);
  }
  const [webgpu, webgl2] = pictures;
  expect(difference(webgpu!, webgl2!)).toBeLessThanOrEqual(1);
  const bright = (x: number, y: number): number => Number.parseInt(webgpu!.at(Math.floor(320 + 32 * x), Math.floor(180 + 32 * y)).slice(0, 2), 16);
  expect([bright(-9.9, -5), bright(9.9, 5), bright(-3, 0)]).toEqual([255, 255, 255]);
  // It comes from the left at 45 degrees: straight on the first tile, halfway on the second, past the third.
  expect(bright(-7, 0)).toBeGreaterThan(252);
  expect(Math.abs(bright(-6, 0) - 127.5)).toBeLessThan(3);
  expect(bright(-5, 0)).toBeLessThan(3);
  // The wall itself is lit, and its shadow goes to the end of the picture.
  expect([bright(0.5, 0), bright(1.5, 0), bright(9.9, 0), bright(5, 0.9), bright(5, 1.1), bright(5, -1.1)]).toEqual([255, 0, 0, 0, 255, 255]);
});
