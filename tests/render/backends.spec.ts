import { expect, test } from '@playwright/test';
import type { Color, Scene, SpriteDescription, TextureDescription } from './inPage.ts';
import { draw } from './page.ts';

/** The same "random" numbers from 0 to 1 on every run. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Sprites of every kind on top of each other, seen by a moved, zoomed and turned camera. */
function makeRichScene(): Scene {
  const random = makeRandom(7);
  const pick = (count: number): number => Math.floor(random() * count);

  const pixels = Array.from({ length: 16 * 16 }, (): Color => {
    const alpha = [0, 90, 200, 255, 255][pick(5)]!;
    return [pick(256), pick(256), pick(256), alpha];
  });
  const sheet: TextureDescription = { width: 16, height: 16, pixels };
  const textures: TextureDescription[] = [
    { ...sheet, filter: 'nearest' },
    { ...sheet, filter: 'linear' },
    { ...sheet, filter: 'linear', as: 'premultiplied bitmap' },
  ];

  const sprites = Array.from({ length: 150 }, (): SpriteDescription => {
    const angle = random() * Math.PI * 2;
    const scale = 0.5 + random();
    const shear = random() - 0.5;
    const isWhole = random() < 0.5;
    return {
      texture: pick(textures.length),
      ...(isWhole ? {} : { frame: { x: pick(3) * 4, y: pick(3) * 4, width: 8, height: 4 } }),
      a: Math.cos(angle) * scale,
      b: Math.sin(angle) * scale,
      c: -Math.sin(angle) * scale + shear * Math.cos(angle),
      d: Math.cos(angle) * scale + shear * Math.sin(angle),
      tx: random() * 16 - 8,
      ty: random() * 12 - 6,
      width: 0.5 + random() * 3,
      height: 0.5 + random() * 3,
      anchorX: random(),
      anchorY: random(),
      flipX: random() < 0.5,
      flipY: random() < 0.5,
      tint: random() < 0.5 ? 0xffffff : pick(0x1000000),
      alpha: random() < 0.5 ? 1 : random(),
      z: pick(4),
    };
  });

  return {
    width: 210,
    height: 150,
    textures,
    sprites,
    camera: { x: 0.7, y: -0.4, width: 14, height: 10, rotation: 0.3 },
    background: 0x335577,
  };
}

test('WebGPU and WebGL2 draw the same picture', async ({ page }) => {
  const scene = makeRichScene();
  const webgpu = await draw(page, 'webgpu', scene);
  const webgl2 = await draw(page, 'webgl2', scene);
  expect(webgpu.drawn.backend).toBe('webgpu');
  expect(webgl2.drawn.backend).toBe('webgl2');
  expect(webgpu.drawn.stats).toEqual(webgl2.drawn.stats);
  expect(webgpu.drawn.stats.sprites).toBeGreaterThan(100);
  expect(new Set(webgpu.drawn.pixels).size, 'should be colorful').toBeGreaterThan(200);

  const other = webgl2.drawn.pixels;
  const differences = webgpu.drawn.pixels.map((channel, i) => Math.abs(channel - other[i]!));
  const largest = differences.reduce((a, b) => Math.max(a, b));
  // Chrome's software renderer gives 0. Real GPUs may round the last bit differently.
  expect(largest).toBeLessThanOrEqual(1);
});
