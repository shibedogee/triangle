import { expect, test } from 'vitest';
import { frameUvs } from '../../src/render/frameUvs.ts';

const SHEET = { width: 8, height: 4 };

test('a missing frame is the whole texture, sampled between the centers of its outer pixels', () => {
  expect(frameUvs(SHEET, null)).toEqual({
    ...{ left: 0, top: 0, right: 1, bottom: 1 },
    ...{ minU: 0.5 / 8, minV: 0.5 / 4, maxU: 7.5 / 8, maxV: 3.5 / 4 },
  });
});

test('a frame is a part of the texture', () => {
  expect(frameUvs(SHEET, { x: 2, y: 1, width: 4, height: 2 })).toEqual({
    ...{ left: 2 / 8, top: 1 / 4, right: 6 / 8, bottom: 3 / 4 },
    ...{ minU: 2.5 / 8, minV: 1.5 / 4, maxU: 5.5 / 8, maxV: 2.5 / 4 },
  });
});

test('a texture that repeats goes on with its other side, where the frame is as large as it', () => {
  const sheet = { ...SHEET, wrap: 'repeat' } as const;
  expect(frameUvs(sheet, null)).toMatchObject({ minU: 0, minV: 0, maxU: 1, maxV: 1 });
  expect(frameUvs(sheet, { x: 0, y: 1, width: 8, height: 2 })).toMatchObject({ minU: 0, maxU: 1, minV: 1.5 / 4, maxV: 2.5 / 4 });
});

test('a frame narrower than a pixel is sampled in its middle', () => {
  const { minU, maxU, minV, maxV } = frameUvs(SHEET, {
    x: 3,
    y: 0,
    width: 0.5,
    height: 4,
  });
  expect([minU, maxU]).toEqual([3.25 / 8, 3.25 / 8]);
  expect([minV, maxV]).toEqual([0.5 / 4, 3.5 / 4]);
});
