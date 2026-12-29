import { expect, test } from '@playwright/test';
import { BACKENDS, type Picture } from '../render/page.ts';
import { difference, image, play, startScene, type TestScene } from './scene.ts';

const DISC = 64;
const disc = image(
  Array.from({ length: DISC }, (_, y) => Array.from({ length: DISC }, (_, x) => (Math.hypot(x + 0.5 - DISC / 2, y + 0.5 - DISC / 2) < DISC / 2 - 1 ? 'w' : '.')).join('')).join('\n'),
  { w: [255, 255, 255, 255] },
);
const files = { 'white.png': image('w', { w: [255, 255, 255, 255] }), 'disc.png': disc };
const floor = { name: 'Floor', sprite: { texture: 'white.png', size: [20, 11.25] } } as const;

/** What of red there is at each pixel, with its place in the world. */
function* reds({ drawn: { pixels } }: Picture): Generator<{ readonly x: number; readonly y: number; readonly red: number }> {
  for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) yield { x: (x + 0.5 - 320) / 32, y: (y + 0.5 - 180) / 32, red: pixels[(y * 640 + x) * 4]! };
}

test('a lamp in something round lights all of it and nothing beside it, on both graphics APIs', async ({ page }) => {
  const scene: TestScene = {
    lighting: { ambient: '#000000' },
    files,
    nodes: [
      floor,
      { name: 'Ball', position: [-5, 0], body: { type: 'static', shapes: [{ kind: 'circle', radius: 1.5 }] }, occluder: {} },
      { name: 'Below its middle', position: [-5, 0.05], light: { radius: 4, shadows: true } },
      { name: 'Picture', position: [5, 0], sprite: { texture: 'disc.png', size: [3.1, 3.1] }, occluder: {} },
      { name: 'Off its middle', position: [5.4, -0.3], light: { radius: 4, shadows: true } },
    ],
  };
  const pictures = [];
  for (const backend of BACKENDS) {
    const problems = await startScene(page, backend, scene);
    const picture = await play(page, 0.02, `lamp-inside-${backend}`);
    pictures.push(picture);
    expect(problems).toEqual([]);
    const wrong = [...reds(picture)].filter(({ x, y, red }) => {
      const far = Math.hypot(Math.abs(x) - 5, y);
      return far > 1.5 ? red > 0 : far < 1.4 && red < 20;
    });
    expect(wrong).toEqual([]);
  }
  expect(difference(pictures[0]!, pictures[1]!)).toBeLessThanOrEqual(1);
});

test('no single pixel gets the same light twice', async ({ page }) => {
  const scene: TestScene = {
    lighting: { ambient: '#000000' },
    files,
    nodes: [
      floor,
      ...Array.from({ length: 9 }, (_, index) => ({
        name: `Disc ${index}`, position: [(index % 5) * 3.7 - 7.3, Math.floor(index / 5) * 4.1 - 2.2] as const, sprite: { texture: 'disc.png', size: [1 + index / 10, 1 + index / 10] as const }, occluder: {},
      })),
      { name: 'Sun', rotation: 1, light: { kind: 'directional', color: '#404040', shadows: true } },
    ],
  };
  for (const backend of BACKENDS) {
    const problems = await startScene(page, backend, scene);
    for (let turn = 0; turn < 3; turn++) {
      await page.evaluate((rotation) => { window.game.scene.find('Sun')!.rotation = rotation; }, 0.37 + turn * 2.1);
      const shades = new Map<number, number>();
      for (const { red } of reds(await play(page, 0.02, `one-sun-${backend}`))) shades.set(red, (shades.get(red) ?? 0) + 1);
      expect([...shades.keys()].filter((red) => red > 65)).toEqual([]);
      expect(shades.get(64)).toBeGreaterThan(100_000);
      expect(shades.get(0)).toBeGreaterThan(10_000);
    }
    expect(problems).toEqual([]);
  }
});
