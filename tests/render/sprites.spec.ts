import { expect, test } from '@playwright/test';
import type { Color, Scene, SpriteDescription, TextureDescription } from './inPage.ts';
import { BACKENDS, draw } from './page.ts';

const RED: Color = [255, 0, 0];
const GREEN: Color = [0, 255, 0];
const BLUE: Color = [0, 0, 255];
const YELLOW: Color = [255, 255, 0];
const WHITE: Color = [255, 255, 255];

const LETTERS = {
  '000000': '.',
  ff0000: 'R',
  '00ff00': 'G',
  '0000ff': 'B',
  ffff00: 'Y',
  ffffff: 'W',
};

/** RG over BY. */
const QUAD: TextureDescription = { width: 2, height: 2, pixels: [RED, GREEN, BLUE, YELLOW] };

const QUARTER_TURN: SpriteDescription = { a: 0, b: 1, c: -1, d: 0 };

function solid(color: Color): TextureDescription {
  return { width: 1, height: 1, pixels: [color] };
}

/** Red, green and blue of an `rrggbb` color. */
function channels(color: string): number[] {
  expect(color).toMatch(/^[0-9a-f]{6}$/);
  return [0, 2, 4].map((start) => parseInt(color.slice(start, start + 2), 16));
}

/** GPUs may round the last bit differently. */
function expectNear(actual: string, expected: readonly number[], tolerance = 1): void {
  channels(actual).forEach((channel, i) => {
    const message = `${actual} should be close to ${expected.join(', ')}`;
    expect(Math.abs(channel - expected[i]!), message).toBeLessThanOrEqual(tolerance);
  });
}

for (const backend of BACKENDS) {
  test.describe(backend, () => {
    test('puts a sprite at its position and size, with y pointing down', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 8,
        height: 6,
        textures: [QUAD],
        sprites: [
          { tx: 1, ty: 1, width: 4, height: 2 },
          { tx: 6, ty: 2, a: 1, d: 2 },
        ],
      });
      expect(picture.asLetters(LETTERS)).toEqual([
        '........',
        '.RRGG...',
        '.BBYY.RG',
        '......RG',
        '......BY',
        '......BY',
      ]);
    });

    test('turns clockwise', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 6,
        height: 6,
        textures: [QUAD],
        sprites: [
          { ...QUARTER_TURN, tx: 3, ty: 3, anchorX: 0.5, anchorY: 0.5, width: 4, height: 2 },
        ],
      });
      expect(picture.asLetters(LETTERS)).toEqual([
        '......',
        '..BR..',
        '..BR..',
        '..YG..',
        '..YG..',
        '......',
      ]);
    });

    test('shears', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 6,
        height: 3,
        textures: [solid(RED)],
        // Each row is moved right by its y. Row centers are at a half, so the edges are too.
        sprites: [{ c: 1, tx: 0.25, width: 2, height: 3 }],
      });
      expect(picture.asLetters(LETTERS)).toEqual(['.RR...', '..RR..', '...RR.']);
    });

    test('follows the position and zoom of the camera', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 8,
        height: 8,
        textures: [QUAD],
        sprites: [{ tx: 103, ty: -5 }],
        camera: { x: 105, y: -4, width: 4, height: 4 },
      });
      expect(picture.asLetters(LETTERS)).toEqual([
        '........',
        '........',
        'RRGG....',
        'RRGG....',
        'BBYY....',
        'BBYY....',
        '........',
        '........',
      ]);
    });

    test('turns the world the other way when the camera turns clockwise', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 8,
        height: 6,
        textures: [QUAD],
        // Two meters to the right of the camera, which is up on a camera turned to the right.
        sprites: [{ tx: 5, ty: 2 }],
        camera: { x: 4, y: 3, rotation: Math.PI / 2 },
      });
      expect(picture.asLetters(LETTERS)).toEqual([
        '...GY...',
        '...RB...',
        '........',
        '........',
        '........',
        '........',
      ]);
    });

    test('flips the image inside its rectangle', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 11,
        height: 2,
        textures: [QUAD],
        sprites: [
          { tx: 0 },
          { tx: 3, flipX: true },
          { tx: 6, flipY: true },
          { tx: 9, flipX: true, flipY: true },
        ],
      });
      expect(picture.asLetters(LETTERS)).toEqual(['RG.GR.BY.YB', 'BY.YB.RG.GR']);
    });

    test('shows only the frame', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 8,
        height: 2,
        textures: [
          {
            width: 4,
            height: 3,
            pixels: [
              [WHITE, WHITE, WHITE, WHITE],
              [WHITE, RED, GREEN, BLUE],
              [WHITE, BLUE, YELLOW, RED],
            ].flat(),
          },
        ],
        sprites: [
          { frame: { x: 1, y: 1, width: 3, height: 2 }, width: 3, height: 2 },
          { tx: 4, frame: { x: 1, y: 1, width: 2, height: 2 }, flipX: true, width: 4, height: 2 },
        ],
      });
      expect(picture.asLetters(LETTERS)).toEqual(['RGB.GGRR', 'BYR.YYBB']);
    });

    test('puts the anchor at the origin of the sprite', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 12,
        height: 4,
        textures: [QUAD],
        sprites: [
          { tx: 2, ty: 2, anchorX: 0.5, anchorY: 0.5 },
          { tx: 6, ty: 2, anchorX: 1, anchorY: 1 },
          // Turned by half around its bottom right corner.
          { tx: 9, ty: 2, a: -1, d: -1, anchorX: 1, anchorY: 1 },
        ],
      });
      expect(picture.asLetters(LETTERS)).toEqual([
        '....RG......',
        '.RG.BY......',
        '.BY......YB.',
        '.........GR.',
      ]);
    });

    test('multiplies with the tint', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 1,
        height: 1,
        textures: [solid([200, 100, 50])],
        sprites: [{ tint: 0x80ff40 }],
        background: 0xffffff,
      });
      // 200 * 128 / 255, 100, 50 * 64 / 255
      expectNear(picture.at(0, 0), [100, 100, 13]);
    });

    test('blends straight alpha over the background like a 2D canvas', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 4,
        height: 1,
        textures: [solid([200, 100, 50, 128]), solid(RED)],
        sprites: [{ tx: 1 }, { tx: 2, alpha: 0.5 }, { tx: 3, texture: 1, alpha: 0.25 }],
        background: 0x0040e0,
      });
      expect(picture.at(0, 0)).toBe('0040e0');
      // color * 128 / 255 + background * 127 / 255
      expectNear(picture.at(1, 0), [100, 82, 137]);
      // color * 64 / 255 + background * 191 / 255
      expectNear(picture.at(2, 0), [50, 73, 180]);
      // color / 4 + background * 3 / 4
      expectNear(picture.at(3, 0), [64, 48, 168]);
    });

    for (const as of ['pixels', 'premultiplied bitmap', 'straight bitmap'] as const) {
      test(`takes ${as} with alpha`, async ({ page }) => {
        const picture = await draw(page, backend, {
          width: 3,
          height: 2,
          textures: [{ ...QUAD, pixels: [RED, [200, 100, 50, 128], [0, 255, 0, 0], BLUE], as }],
          sprites: [{}],
          background: 0xffffff,
        });
        expect(picture.at(0, 0)).toBe('ff0000');
        expectNear(picture.at(1, 0), [227, 177, 152]);
        expect(picture.at(0, 1)).toBe('ffffff');
        expect(picture.at(1, 1)).toBe('0000ff');
        expect(picture.at(2, 1)).toBe('ffffff');
      });
    }

    test('draws lower z first, and equal z in the order given', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 5,
        height: 1,
        textures: [solid(RED), solid(GREEN), solid(BLUE)],
        sprites: [
          { texture: 2, z: 5, tx: 2, width: 1 },
          { texture: 0, z: -1.5, width: 5 },
          { texture: 1, z: 0, tx: 1, width: 3 },
          { texture: 0, z: 0, tx: 3, width: 1 },
        ],
      });
      expect(picture.asLetters(LETTERS)).toEqual(['RGBRR']);
    });

    test('draws sprites that follow each other with one texture in one call', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 7,
        height: 1,
        textures: [solid(RED), QUAD],
        sprites: [
          { tx: 0 },
          { tx: 1 },
          { tx: 2, texture: 1, frame: { x: 1, y: 0, width: 1, height: 1 }, width: 1 },
          { tx: 3, texture: 1, frame: { x: 0, y: 1, width: 1, height: 1 }, width: 1 },
          { tx: 4, texture: 1, frame: { x: 1, y: 1, width: 1, height: 1 }, width: 1 },
          { tx: 5 },
          { tx: 50 },
        ],
      });
      expect(picture.asLetters(LETTERS)).toEqual(['RRGBYR.']);
      expect(picture.drawn.stats).toEqual({ drawCalls: 3, sprites: 6 });
    });

    test('keeps the edges between nearest pixels sharp', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 10,
        height: 2,
        textures: [QUAD],
        sprites: [{ width: 10, height: 2 }],
      });
      expect(picture.asLetters(LETTERS)).toEqual(['RRRRRGGGGG', 'BBBBBYYYYY']);
    });

    test('shows each pixel once when its edges fall on the centers of screen pixels', async ({
      page,
    }) => {
      const size = 7;
      const pixels = Array.from({ length: size * size }, (_, i): Color => [
        (i % size) + 1,
        Math.floor(i / size) + 1,
        0,
      ]);
      // An odd size in the middle of an even canvas: the edges are at 1.5 and 8.5.
      const middle = { tx: 5, ty: 5, anchorX: 0.5, anchorY: 0.5 };
      for (const flip of [false, true]) {
        const picture = await draw(page, backend, {
          width: 10,
          height: 10,
          textures: [{ width: size, height: size, pixels }],
          sprites: [{ ...middle, flipX: flip, flipY: flip }],
        });
        const order = flip ? [7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7];
        const expected = [0, ...order, 0, 0];
        expect(picture.row(4).map((color) => channels(color)[0])).toEqual(expected);
        expect(picture.column(4).map((color) => channels(color)[1])).toEqual(expected);
      }
    });

    test('draws a linear image 1:1 without a change', async ({ page }) => {
      const pixels = Array.from({ length: 64 }, (_, i): Color => [
        (i * 97) % 256,
        (i * 57) % 256,
        (i * 173) % 256,
      ]);
      const picture = await draw(page, backend, {
        width: 8,
        height: 8,
        textures: [{ width: 8, height: 8, pixels, filter: 'linear' }],
        sprites: [{}],
      });
      const expected = pixels.flatMap(([r, g, b]) => [r, g, b, 255]);
      expect(picture.drawn.pixels).toEqual(expected);
    });

    for (const as of ['pixels', 'premultiplied bitmap', 'straight bitmap'] as const) {
      test(`filters the edge of ${as} without a fringe`, async ({ page }) => {
        // The invisible half is green, and none of that may show.
        const scene = (background: number): Scene => ({
          width: 8,
          height: 1,
          textures: [
            { width: 2, height: 1, pixels: [RED, [0, 255, 0, 0]], filter: 'linear', as },
          ],
          sprites: [{ width: 8 }],
          background,
        });
        const visible = [1, 1, 0.875, 0.625, 0.375, 0.125, 0, 0];

        const onWhite = await draw(page, backend, scene(0xffffff));
        const onBlack = await draw(page, backend, scene(0x000000));
        visible.forEach((alpha, x) => {
          expectNear(onWhite.at(x, 0), [255, 255 * (1 - alpha), 255 * (1 - alpha)]);
          expectNear(onBlack.at(x, 0), [255 * alpha, 0, 0]);
        });
      });
    }

    test('filters a frame without its neighbours', async ({ page }) => {
      const G = GREEN;
      const R = RED;
      const pixels = [G, G, G, G, G, R, R, G, G, R, R, G, G, G, G, G];
      const frame = { x: 1, y: 1, width: 2, height: 2 };
      const picture = await draw(page, backend, {
        width: 24,
        height: 12,
        textures: [{ width: 4, height: 4, pixels, filter: 'linear' }],
        sprites: [
          { frame, width: 12, height: 12 },
          { tx: 12, frame, flipX: true, flipY: true, width: 11, height: 11 },
          { tx: 23, frame, width: 1, height: 1 },
        ],
      });
      const colors = new Set(picture.asLetters(LETTERS).join(''));
      expect(colors).toEqual(new Set(['R', '.']));
      expect(picture.at(0, 0)).toBe('ff0000');
      expect(picture.at(23, 0)).toBe('ff0000');
    });

    test('draws more sprites than its first buffer holds', async ({ page }) => {
      const width = 100;
      const height = 60;
      // One sprite per pixel, each with its own color, so a wrong or missing record shows.
      const sprites = Array.from({ length: width * height }, (_, i) => ({
        tx: i % width,
        ty: Math.floor(i / width),
        tint: i + 1,
      }));
      const picture = await draw(page, backend, {
        width,
        height,
        textures: [solid(WHITE)],
        sprites,
      });
      const expected = sprites.flatMap(({ tint }) => [0, tint >> 8, tint & 0xff, 255]);
      expect(picture.drawn.pixels).toEqual(expected);
      expect(picture.drawn.stats).toEqual({ drawCalls: 1, sprites: 6000 });
    });

    test('draws only the background when there is nothing to draw', async ({ page }) => {
      const picture = await draw(page, backend, {
        width: 3,
        height: 1,
        textures: [],
        sprites: [],
        background: 0x123456,
      });
      expect(picture.row(0)).toEqual(['123456', '123456', '123456']);
      expect(picture.drawn.stats).toEqual({ drawCalls: 0, sprites: 0 });
    });
  });
}
