/** Makes images from letters, one for each pixel. */
import type { Bytes } from '../store.ts';

/** The rows of a picture. Each letter is a pixel, whose color is in a palette. Others are empty. */
export type Grid = readonly string[];
export type Palette = Readonly<Record<string, string>>;

export async function png(rows: Grid, palette: Palette): Promise<Bytes> {
  const width = Math.max(...rows.map((row) => row.length));
  const image = new ImageData(width, rows.length);
  rows.forEach((row, y) => [...row].forEach((letter, x) => {
    const color = palette[letter];
    if (color === undefined) return;
    const value = Number.parseInt(color.slice(1, 7), 16);
    const alpha = color.length > 7 ? Number.parseInt(color.slice(7), 16) : 255;
    image.data.set([value >> 16, (value >> 8) & 255, value & 255, alpha], 4 * (y * width + x));
  }));
  const canvas = new OffscreenCanvas(width, rows.length);
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

/** A picture from what each of its places is. */
export const make = (width: number, height: number, letterAt: (x: number, y: number) => string): Grid =>
  Array.from({ length: height }, (_row, y) => Array.from({ length: width }, (_letter, x) => letterAt(x, y)).join(''));

/** Pictures of the same height next to each other. */
export const beside = (...pictures: readonly Grid[]): Grid => pictures[0]!.map((_row, y) => pictures.map((each) => each[y]!).join(''));
