import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PNG } from './png.ts';
import { BACKENDS, collectProblems, openPage } from './page.ts';

type Vector = readonly [x: number, y: number, z: number];
/** What the maps say, in the world: x to the right, y down, z to the viewer. */
const LEFT: Vector = [-1, 0, 1];
const RIGHT: Vector = [1, 0, 1];
const UP: Vector = [0, -1, 1];
const DOWN: Vector = [0, 1, 1];
const AHEAD: Vector = [0, 0, 1];

/** How bright a surface is, from 0 to 255, if the lamp is there as seen from it, in meters. */
function brightness(normal: Vector, lamp: Vector): number {
  const dot = normal.reduce((sum, value, i) => sum + value * lamp[i]!, 0);
  return Math.max(dot / Math.hypot(...normal) / Math.hypot(...lamp), 0) * 255;
}

for (const backend of BACKENDS) {
  test(`lights use normal maps with ${backend}`, async ({ page }) => {
    const problems = collectProblems(page);
    await openPage(page);
    const all = await page.evaluate((backend) => window.renderTest.drawNormals(backend), backend);
    mkdirSync('test-results/pictures', { recursive: true });
    for (const [name, pixels] of Object.entries(all)) writeFileSync(`test-results/pictures/normals ${name}-${backend}.png`, PNG(96, 64, pixels));
    expect(problems).toEqual([]);

    const wrong: string[] = [];
    /** Looks at the pixel to the right of and below a place in the world. */
    const check = (name: string, [x, y]: readonly [number, number], expected: number | readonly number[]): void => {
      const start = ((32 + y * 16) * 96 + 48 + x * 16) * 4;
      const found = all[name]!.slice(start, start + 3);
      const wanted = typeof expected === 'number' ? [expected, expected, expected] : expected;
      if (found.some((value, i) => Math.abs(value - wanted[i]!) > 3)) wrong.push(`${name} at ${x}, ${y}: ${found} instead of ${wanted.map(Math.round)}`);
    };
    // The middle of a pixel is 1/32 m further.
    const middle = 1 / 32;
    const fromLeft = (x = 0): Vector => [-2 - x - middle, -middle, 1];

    check('no map', [0, 0], 255);
    check('ahead', [0, 0], brightness(AHEAD, fromLeft()));
    check('ahead', [-0.75, 0], brightness(AHEAD, fromLeft(-0.75)));
    // The background has no map.
    check('ahead', [2, 0], 255);
    check('left', [0, 0], brightness(LEFT, fromLeft()));
    check('right', [0, 0], 0);
    check('up', [0, 0], brightness(UP, [0, -2 - middle, 1]));
    check('up, lamp below', [0, 0], 0);
    check('turned a quarter', [0, 0], brightness(DOWN, [0, 2 - middle, 1]));
    check('flipped x', [0, 0], brightness(LEFT, fromLeft()));
    check('flipped y', [0, 0], brightness(DOWN, [0, 2 - middle, 1]));
    check('turned and flipped', [0, 0], brightness(RIGHT, [2 - middle, 0, 1]));
    check('turned camera', [0, 0], brightness(LEFT, [-2 - middle, middle, 1]));
    check('far away', [0, 0], brightness(LEFT, fromLeft()));
    check('lamp close to the picture', [0, 0], 0);
    check('lamp without a height', [0, 0], 255);
    check('an image that is its own map', [0, 0], 0);
    check('two lamps', [0, 0], [brightness(LEFT, fromLeft()) * (128 / 255), 128, 0]);
    check('parts', [-0.5, 0], brightness(LEFT, fromLeft(-0.5)));
    // Where the image is empty, the background shows as it is.
    check('parts', [0.5, 0], 255);
    check('behind', [0, 0], 255);
    check('behind', [0.75, 0], 0);
    check('behind glass', [0, 0], 128);
    check('behind light', [0, 0], 0);
    check('in front', [0, 0], 0);
    check('in front', [0.75, 0], 255);
    check('erased', [0.75, 0], 0);
    for (const x of [-0.5, 0.5]) {
      check('mesh', [x, 0], brightness(LEFT, fromLeft(x)));
      check('flipped mesh', [x, 0], brightness(RIGHT, [2 - x - middle, 0, 1]));
    }
    check('group', [0, 0], 255);
    check('group', [0.75, 0], 128);
    check('group and turned camera', [0, 0], brightness(LEFT, [-2 - middle, middle, 1]));
    check('mask', [0, 0], 255);
    check('mask', [0.75, 0], 0);
    check('outline', [0, 0], 0);
    check('outline', [1.125, 0], 255);
    check('pixelate', [0.25, 0.25], 0);
    check('view with an effect', [0, 0], brightness(LEFT, fromLeft()));
    check('change 0', [0, 0], 0);
    check('change 1', [0, 0], brightness(LEFT, fromLeft()));
    check('change 2', [0, 0], brightness(LEFT, [-1, 0, 0]));
    check('change 3', [0, 0], 255);
    check('change 4', [0, 0], brightness(LEFT, fromLeft()));
    for (const i of [0, 1, 20, 21, 38, 39]) check('many maps', [-2.5 + i * 0.125, 0], i % 2 ? brightness(LEFT, [-1, 0, 0]) : 0);
    check('destroyed map', [0, 0], 255);
    expect(wrong).toEqual([]);
  });
}
