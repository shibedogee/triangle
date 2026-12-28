import { expect, test } from 'vitest';
import { premultiply } from '../../src/render/pixels.ts';

test('premultiply scales the colors by alpha, rounds, and leaves its input alone', () => {
  const pixels = new Uint8Array([200, 100, 51, 128, 255, 1, 9, 255, 90, 80, 70, 0]);
  const before = pixels.slice();
  expect(Array.from(premultiply(pixels))).toEqual([100, 50, 26, 128, 255, 1, 9, 255, 0, 0, 0, 0]);
  expect(pixels).toEqual(before);
});
