import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cutImage } from '../../src/runtime/cut-image.ts';

type Options = { readonly imageOrientation?: string; readonly premultiplyAlpha?: string; readonly colorSpaceConversion?: string };

/**
 * A picture as Firefox keeps it: one that was cut out shares the pixels of the whole one, and WebGPU gets those from their
 * first corner on. Only what changes pixels makes new ones.
 */
class FirefoxBitmap {
  readonly pixels: readonly (readonly number[])[];
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  closed = false;

  constructor(pixels: readonly (readonly number[])[], [left, top, width, height] = [0, 0, pixels[0]!.length, pixels.length] as [number, number, number, number]) {
    this.pixels = pixels;
    this.left = left;
    this.top = top;
    this.width = width;
    this.height = height;
  }

  get shown(): number[][] {
    return this.pixels.slice(this.top, this.top + this.height).map((row) => row.slice(this.left, this.left + this.width));
  }

  get inWebGpu(): number[][] {
    return this.pixels.slice(0, this.height).map((row) => row.slice(0, this.width));
  }

  close(): void {
    this.closed = true;
  }
}

const made: FirefoxBitmap[] = [];
const options: Options[] = [];
beforeEach(() => {
  made.length = options.length = 0;
  vi.stubGlobal('createImageBitmap', async (from: FirefoxBitmap, ...rest: unknown[]) => {
    const given = (typeof rest.at(-1) === 'object' ? rest.pop() : {}) as Options;
    const [left = 0, top = 0, width = from.width, height = from.height] = rest as number[];
    const cut = new FirefoxBitmap(from.pixels, [from.left + left, from.top + top, width, height]);
    options.push(given);
    made.push(given.imageOrientation === 'flipY' ? new FirefoxBitmap(cut.shown.reverse()) : cut);
    return made.at(-1);
  });
});
afterEach(() => vi.unstubAllGlobals());

test('a picture from an atlas is the right one in Firefox on WebGPU too, with the colors as they are in the file', async () => {
  const atlas = new FirefoxBitmap([0, 1, 2, 3].map((y) => [0, 1, 2, 3, 4].map((x) => y * 10 + x)));
  const picture = (await cutImage(atlas as unknown as ImageBitmap, [2, 1, 3, 2])) as unknown as FirefoxBitmap;
  expect(picture.shown).toEqual([[12, 13, 14], [22, 23, 24]]);
  expect(picture.inWebGpu).toEqual(picture.shown);
  for (const each of options) expect(each).toMatchObject({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  // The atlas is still needed, and nothing else.
  expect([atlas, ...made].filter(({ closed }) => !closed)).toEqual([atlas, picture]);
});
