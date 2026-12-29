import { expect, test } from '@playwright/test';
import { BACKENDS } from '../render/page.ts';
import { PNG } from '../render/png.ts';
import { difference, play, startScene, type TestScene } from './scene.ts';

const scene: TestScene = {
  lighting: { ambient: '#808080' },
  files: { 'white.png': PNG(1, 1, [255, 255, 255, 255]) },
  nodes: [
    // Its sides keep their length and lean to the right.
    { name: 'Leaning', position: [-6, 0], skew: Math.PI / 4, sprite: { texture: 'white.png', size: [2, 4], tint: '#ff8000' }, occluder: {}, children: [
      { name: 'Label', position: [0, -3], text: { text: 'leans', size: 1, color: '#ffffff' } },
    ] },
    { name: 'Lamp', position: [-2, -4], light: { radius: 9, shadows: true } },
    { name: 'Rail', position: [0, 3], path: { points: [{ at: [0, 0], out: [2, 0] }, { at: [6, -4], in: [0, 2] }] }, children: [
      { name: 'Cart', follower: { speed: 0, rotate: true }, sprite: { texture: 'white.png', size: [1, 0.5], tint: '#00ff00' } },
    ] },
    {
      name: 'Show',
      timeline: {
        autoplay: 'all',
        animations: {
          all: {
            duration: 1,
            tracks: [
              { node: 'Cart', property: 'follower.progress', keys: [{ time: 0, value: 0 }, { time: 1, value: 1 }] },
              { node: 'Lid', property: 'skew', keys: [{ time: 0, value: 0 }, { time: 1, value: -Math.PI / 4 }] },
              { node: 'Lid', property: 'sprite.tint', keys: [{ time: 0, value: '#0000ff' }, { time: 1, value: '#ff0000' }] },
            ],
          },
        },
      },
      children: [{ name: 'Lid', position: [4, -3], sprite: { texture: 'white.png', size: [2, 2], tint: '#0000ff' } }],
    },
  ],
};

test('skew, paths and timelines look the same on both graphics APIs', async ({ page }) => {
  const early = [];
  const late = [];
  for (const backend of BACKENDS) {
    const problems = await startScene(page, backend, scene);
    early.push(await play(page, 1 / 60, `motion-early-${backend}`));
    late.push(await play(page, 2, `motion-late-${backend}`));
    expect(problems).toEqual([]);
  }
  expect(difference(early[0]!, early[1]!)).toBeLessThanOrEqual(2);
  expect(difference(late[0]!, late[1]!)).toBeLessThanOrEqual(2);
  const [before, after] = [early[0]!, late[0]!];
  const parts = (color: string): number[] => [0, 2, 4].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
  const isRed = (color: string): boolean => { const [r, g, b] = parts(color); return r! > 90 && g! < r! * 0.7 && b! < 40; };
  // Up and to the right, down and to the left, and nothing at the corners that a box would have.
  expect(isRed(before.at(168, 140))).toBe(true);
  expect(isRed(before.at(88, 220))).toBe(true);
  expect(isRed(before.at(108, 140))).toBe(false);
  // The cart has gone from the start of the path to its end, and points up there.
  const green = (picture: typeof before, x: number, y: number): boolean => { const [r, g] = parts(picture.at(x, y)); return g! > 100 && r! < 40; };
  expect(green(before, 320, 276)).toBe(true);
  expect(green(after, 320, 276)).toBe(false);
  expect(green(after, 512, 160)).toBe(true);
  expect(green(after, 525, 148)).toBe(false);
  // The lid leans the other way, in red.
  expect(isRed(after.at(403, 66))).toBe(true);
  expect(parts(before.at(403, 66))[0]).toBeLessThan(5);
  expect(parts(before.at(448, 84))[2]).toBeGreaterThan(90);
});
