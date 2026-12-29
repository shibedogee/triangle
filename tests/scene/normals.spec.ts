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

/** Each tile is a ball. They are turned and mirrored in each way that there is, and the last one moves. */
const tiles: TestScene = {
  lighting: { ambient: '#000000' },
  files: {
    // Two tiles with a gap. Only the second one is a ball, so a wrong place in the normal map shows.
    'tiles.png': PNG(2 * SIZE + 2, SIZE, Array.from({ length: SIZE * (2 * SIZE + 2) }, () => [255, 255, 255, 255]).flat()),
    // The normal map has half the size.
    'tiles_n.png': PNG(SIZE + 1, SIZE / 2, Array.from({ length: (SIZE / 2) * (SIZE + 1) }, (_, i) => {
      const x = ((i % (SIZE + 1)) - SIZE / 2 - 1 + 0.5) / (SIZE / 4) - 1;
      const y = (Math.floor(i / (SIZE + 1)) + 0.5) / (SIZE / 4) - 1;
      const [dx, dy] = x < -1 ? [0, 0] : [x * 0.7, y * 0.7];
      return [byte(dx), byte(-dy), byte(Math.sqrt(1 - dx * dx - dy * dy)), 255];
    }).flat()),
    'balls.tileset': { format: 1, image: 'tiles.png', normalMap: 'tiles_n.png', grid: { width: SIZE, height: SIZE, spacing: 2 }, tiles: { 0: { animation: { frames: [0, 1], fps: 4 } } } },
  },
  nodes: [
    { name: 'Lamp', light: { radius: 40, height: 0.5 } },
    { name: 'Map', tilemap: { tileset: 'balls.tileset', tileSize: [1, 1] }, script: { file: 'map.js' } },
  ],
  scripts: {
    'map.js': `import { Node2D } from 'incline';
      export default class Balls extends Node2D {
        onReady() {
          for (let turns = 0; turns < 4; turns++) {
            this.tilemap.set(turns, 0, 1, { turns });
            this.tilemap.set(turns, 1, 1, { turns, flipX: true });
          }
          this.tilemap.set(4, 0, 0);
        }
        aim(x, y, rotation, mirror) {
          this.scene.find('Lamp').position.set(x, y);
          this.rotation = rotation;
          this.scale.set(mirror, 1);
        }
      }`,
  },
};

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

test('tiles use the normal map of their tileset, however they are turned', async ({ page }) => {
  const all: Picture[][] = [];
  const wrong: string[] = [];
  const views = [{ x: 0, y: -9, rotation: 0, mirror: 1 }, { x: 9, y: 0, rotation: Math.PI / 2, mirror: 1 }, { x: 0, y: 9, rotation: 0, mirror: -1 }];
  for (const backend of BACKENDS) {
    const problems = await startScene(page, backend, tiles);
    const pictures: Picture[] = [];
    for (const [index, { x, y, rotation, mirror }] of views.entries()) {
      await page.evaluate((line) => { new Function('map', line)(window.game.scene.find('Map')); }, `map.aim(${x}, ${y}, ${rotation}, ${mirror})`);
      const picture = await play(page, 0.05, `normal maps of tiles ${index}-${backend}`);
      pictures.push(picture);
      const length = Math.hypot(x, y);
      for (let column = 0; column < 4; column++) {
        for (const row of [0, 1]) {
          // The middle of the tile, and from there a little to the lamp and away from it.
          const [cx, cy] = [(column + 0.5) * mirror, row + 0.5];
          const [mx, my] = [cx * Math.cos(rotation) - cy * Math.sin(rotation), cx * Math.sin(rotation) + cy * Math.cos(rotation)];
          const light = (part: number): number => Number.parseInt(picture.at(Math.round(320 + (mx + (x / length) * part) * 32), Math.round(180 + (my + (y / length) * part) * 32)).slice(0, 2), 16);
          if (light(0.3) < light(-0.3) + 40) wrong.push(`${backend}, view ${index}, column ${column}, row ${row}: ${light(0.3)} and ${light(-0.3)}`);
        }
      }
    }
    // The tile with an animation is flat at first, and then a ball.
    const sides = (picture: Picture): number[] => [0.3, -0.3].map((part) => Number.parseInt(picture.at(320 - 4.5 * 32, Math.round(180 + (0.5 + part) * 32)).slice(0, 2), 16));
    const [flat, ball] = [sides(pictures[2]!), sides(await play(page, 0.15))];
    expect(Math.abs(flat[0]! - flat[1]!)).toBeLessThan(15);
    expect(ball[0]!).toBeGreaterThan(ball[1]! + 40);
    expect(problems).toEqual([]);
    all.push(pictures);
  }
  expect(wrong).toEqual([]);
  const [webgpu, webgl2] = all as [Picture[], Picture[]];
  webgpu.forEach((picture, i) => expect(difference(picture, webgl2[i]!)).toBeLessThanOrEqual(3));
});
