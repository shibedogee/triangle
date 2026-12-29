import { expect, test } from '@playwright/test';
import { BACKENDS } from '../render/page.ts';
import { difference, image, play, startScene, type TestScene } from './scene.ts';

const colors = { r: [220, 60, 40, 255], g: [60, 180, 80, 255], b: [40, 90, 200, 255], w: [255, 255, 255, 255], d: [90, 80, 70, 255], '.': [0, 0, 0, 0] };
/** Four tiles of 4 x 4 pixels, each with an edge in another color: ground, grass, water 1, water 2. */
const tiles = image(
  `ddddggggbbbbbbbb
   ddddddddbwbbbbwb
   ddddddddbbbbbbbb
   ddddddddbbwbbwbb`,
  colors,
);

const scene: TestScene = {
  lighting: { ambient: '#303040' },
  files: {
    'tiles.png': tiles,
    'tiles.tileset': {
      format: 1,
      image: 'tiles.png',
      grid: { width: 4, height: 4 },
      tiles: { 0: { solid: true }, 1: { solid: true }, 2: { animation: { frames: [2, 3], fps: 4 } } },
    },
    'level.tilemap': {
      format: 1,
      tileset: 'tiles.tileset',
      tileSize: [1, 1],
      chunks: [
        { column: -10, row: 2, width: 20, cells: [...Array(20).fill(2), ...Array(6).fill(1), ...Array(4).fill(3), ...Array(10).fill(1)] },
        { column: 4, row: -1, width: 1, cells: [1, 1, 1] },
      ],
    },
  },
  nodes: [
    { name: 'Map', tilemap: { map: 'level.tilemap' }, occluder: {} },
    { name: 'Title', position: [0, -4.5], text: { text: 'Triangle\nlights & tiles', size: 0.8, color: '#ffcc00', outline: { color: '#802000', width: 0.06 } } },
    { name: 'Lamp', position: [-2, -1], light: { color: '#ffe0a0', radius: 8, intensity: 1.5, shadows: true } },
    { name: 'Torch', position: [9.5, -4], rotation: 2.6, light: { kind: 'cone', color: '#80a0ff', radius: 9, angle: 0.7, shadows: true } },
    { name: 'Box', position: [-5, 1.2], drawing: {}, script: { file: 'box.js' }, body: { type: 'static', shapes: [{ kind: 'box', width: 1, height: 1 }] }, occluder: {} },
  ],
  scripts: {
    'box.js': `import { Node2D } from 'incline';
      export default class Box extends Node2D {
        onReady() { this.drawing.rect(-0.5, -0.5, 1, 1, { fill: 0xff8060 }); }
      }`,
  },
};

test('text, tiles, lights and shadows look the same on both graphics APIs', async ({ page }) => {
  const pictures = [];
  for (const backend of BACKENDS) {
    const problems = await startScene(page, backend, scene);
    pictures.push(await play(page, 0.1, `parts-${backend}`));
    expect(problems).toEqual([]);
  }
  const [webgpu, webgl2] = pictures;
  expect(difference(webgpu!, webgl2!)).toBeLessThanOrEqual(2);
  const green = (x: number, y: number): number => Number.parseInt(webgpu!.at(x, y).slice(2, 4), 16);
  // The grass is bright under the lamp and dark where the box and the pillar are in its way.
  expect(green(250, 247)).toBeGreaterThan(150);
  expect(green(110, 247)).toBeLessThan(60);
  expect(green(500, 247)).toBeLessThan(60);
  // The box is lit itself, and light doesn't go far into the ground.
  expect(green(160, 218)).toBeGreaterThan(100);
  expect(green(250, 270)).toBeLessThan(40);
});
