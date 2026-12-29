import { expect, test } from '@playwright/test';
import { BACKENDS, type Picture } from '../render/page.ts';
import { PNG } from '../render/png.ts';
import { difference, play, startScene, type TestScene } from './scene.ts';

const SIZE = 32;
/** A ball that comes out of the picture. Around it, the image is empty. */
const ball = (color: (x: number, y: number, z: number) => readonly number[]): Buffer =>
  PNG(SIZE, SIZE, Array.from({ length: SIZE * SIZE }, (_, i) => {
    const x = ((i % SIZE) + 0.5) / (SIZE / 2) - 1;
    const y = (Math.floor(i / SIZE) + 0.5) / (SIZE / 2) - 1;
    const z = 1 - x * x - y * y;
    return z < 0 ? [0, 0, 0, 0] : [...color(x, y, Math.sqrt(z)), 255];
  }).flat());
const byte = (value: number): number => Math.round(value * 127 + 128);

const scene: TestScene = {
  lighting: { ambient: '#101010' },
  files: {
    'ball.png': ball(() => [255, 255, 255]),
    // Green is up.
    'ball_n.png': ball((x, y, z) => [byte(x), byte(-y), byte(z)]),
    'floor.png': PNG(1, 1, [120, 120, 120, 255]),
  },
  nodes: [
    { name: 'Floor', sprite: { texture: 'floor.png', size: [20, 11.25] } },
    { name: 'Plain', position: [-6, 0], sprite: { texture: 'ball.png', size: [4, 4] } },
    { name: 'Ball', rotation: 2, sprite: { texture: 'ball.png', normalMap: 'ball_n.png', size: [4, 4], flipX: true } },
    { name: 'Tiles', position: [6, 0], sprite: { texture: 'ball.png', normalMap: 'ball_n.png', size: [4, 4], fit: 'tile' } },
    { name: 'Lamp', script: { file: 'lamp.js' }, light: { radius: 20, height: 1 } },
  ],
  scripts: {
    'lamp.js': `import { Assets, Node2D } from 'incline';
      export default class Lamp extends Node2D {
        aim(x, y, height) { this.position.set(x, y); this.light.height = height; }
        flatten() { this.scene.find('Tiles').sprite.normalMap = null; }
      }`,
  },
};

test('balls with a normal map are bright where the lamp is, on both graphics APIs', async ({ page }) => {
  const all: Picture[][] = [];
  for (const backend of BACKENDS) {
    const problems = await startScene(page, backend, scene);
    const call = (line: string) => page.evaluate((line) => { new Function('lamp', line)(window.game.scene.find('Lamp')); }, line);
    const pictures: Picture[] = [];
    const steps = { above: 'lamp.aim(0, -4, 0.5)', left: 'lamp.aim(-3, 0, 0.5)', high: 'lamp.aim(-3, 0, 50); lamp.flatten()' };
    for (const [name, line] of Object.entries(steps)) {
      await call(line);
      pictures.push(await play(page, 0.1, `normal maps ${name}-${backend}`));
    }
    expect(problems).toEqual([]);
    all.push(pictures);
  }
  const [webgpu, webgl2] = all as [Picture[], Picture[]];
  webgpu.forEach((picture, i) => expect(difference(picture, webgl2[i]!)).toBeLessThanOrEqual(3));

  const [above, left, high] = webgpu as [Picture, Picture, Picture];
  /** 32 pixels are a meter, and the middle of the picture is the middle of the world. */
  const light = (picture: Picture, x: number, y: number): number => Number.parseInt(picture.at(Math.round(320 + x * 32), Math.round(180 + y * 32)).slice(0, 2), 16);
  // The ball is turned and mirrored, and still its bright side is where the lamp is.
  expect(light(above, 0, -1.6)).toBeGreaterThan(150);
  expect(light(above, 0, 1.6)).toBeLessThan(30);
  expect(light(left, -1.6, 0)).toBeGreaterThan(150);
  expect(light(left, 1.6, 0)).toBeLessThan(30);
  // So is that of each ball in a sprite that repeats its image.
  expect(light(left, 4.25, 0.5)).toBeGreaterThan(light(left, 5.75, 0.5) + 60);
  // A lamp far in front of the picture shines on everything from ahead.
  expect(Math.abs(light(high, -1, 0) - light(high, 1, 0))).toBeLessThan(60);
  // Without a map, light falls on a sprite evenly.
  for (const picture of [above, left, high]) expect(light(picture, -4.6, 0)).toBeGreaterThan(150);
  expect(Math.abs(light(high, 4.25, 0.5) - light(high, 4.75, 0.5))).toBeLessThan(10);
});
