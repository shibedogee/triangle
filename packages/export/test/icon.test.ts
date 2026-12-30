import { expect, test } from 'vitest';
import { decodePng, encodePng, type Pixels } from '../src/png.ts';
import { paintIcon } from '../src/program-icon.ts';
import { checksum, deflate } from '../src/zip.ts';

/** A PNG of any kind, with rows as they are given. */
async function png(width: number, height: number, bits: number, kind: number, rows: readonly number[], others: Readonly<Record<string, readonly number[]>> = {}): Promise<Uint8Array> {
  const chunk = (type: string, data: Uint8Array): number[] => {
    const inside = [...new TextEncoder().encode(type), ...data];
    const number = (value: number): number[] => [value >>> 24, (value >> 16) & 255, (value >> 8) & 255, value & 255];
    return [...number(data.length), ...inside, ...number(checksum(Uint8Array.from(inside)))];
  };
  return Uint8Array.from([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...chunk('IHDR', Uint8Array.from([0, 0, 0, width, 0, 0, 0, height, bits, kind, 0, 0, 0])),
    ...Object.entries(others).flatMap(([type, data]) => chunk(type, Uint8Array.from(data))),
    ...chunk('IDAT', await deflate(Uint8Array.from(rows), 'deflate')),
    ...chunk('IEND', new Uint8Array(0)),
  ]);
}

test('PNGs of all common kinds are read exactly', async () => {
  const noise: Pixels = { width: 37, height: 23, data: Uint8Array.from({ length: 37 * 23 * 4 }, (_, index) => (index * 7919 + (index >> 5) * 31) & 255) };
  expect(await decodePng(await encodePng(noise))).toEqual(noise);
  const pixels = async (...args: Parameters<typeof png>): Promise<number[] | undefined> => {
    const read = await decodePng(await png(...args));
    return read === null ? undefined : [...read.data];
  };
  // Red, and red with the filter for "as to the left".
  expect(await pixels(2, 1, 8, 2, [1, 255, 0, 9, 0, 0, 0])).toEqual([255, 0, 9, 255, 255, 0, 9, 255]);
  expect(await pixels(2, 1, 8, 2, [0, 255, 0, 9, 1, 2, 3], { tRNS: [0, 1, 0, 2, 0, 3] })).toEqual([255, 0, 9, 255, 1, 2, 3, 0]);
  expect(await pixels(3, 1, 2, 3, [0, 0b00011000], { PLTE: [1, 2, 3, 4, 5, 6, 7, 8, 9], tRNS: [10, 20] })).toEqual([1, 2, 3, 10, 4, 5, 6, 20, 7, 8, 9, 255]);
  expect(await pixels(9, 2, 1, 0, [0, 0b10000000, 128, 2, 0, 0])).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 1].flatMap((value) => [value * 255, value * 255, value * 255, 255]));
  expect(await pixels(1, 1, 8, 4, [0, 100, 50])).toEqual([100, 100, 100, 50]);
  // What it doesn't know, or what is broken.
  expect(await pixels(1, 1, 16, 0, [0, 1, 1])).toBeUndefined();
  expect(await pixels(1, 2, 8, 0, [0, 1])).toBeUndefined();
  expect(await decodePng(new TextEncoder().encode('RIFF'))).toBeNull();
});

/** The least of a program for Windows that has an icon in one size. */
function programWith(size: number): { readonly program: Uint8Array<ArrayBuffer>; readonly picture: number } {
  const [start, address, picture] = [0x200, 0x3000, 0x200 + 0x60];
  const length = 40 + size * size * 4 + Math.ceil(size / 32) * 4 * size;
  const program = new Uint8Array(picture + length);
  const view = new DataView(program.buffer);
  program.set(new TextEncoder().encode('MZ'));
  view.setUint32(0x3c, 0x80, true);
  program.set(new TextEncoder().encode('PE'), 0x80);
  view.setUint16(0x86, 1, true);
  view.setUint16(0x94, 0xf0, true);
  const section = 0x80 + 24 + 0xf0;
  program.set(new TextEncoder().encode('.rsrc'), section);
  view.setUint32(section + 12, address, true);
  view.setUint32(section + 20, start, true);
  /** A directory with one entry. */
  const directory = (at: number, name: number, place: number, isLast = false): void => {
    view.setUint16(start + at + 14, 1, true);
    view.setUint32(start + at + 16, name, true);
    view.setUint32(start + at + 20, place + (isLast ? 0 : 0x80000000), true);
  };
  directory(0, 3, 0x18);
  directory(0x18, 1, 0x30);
  directory(0x30, 1033, 0x48, true);
  view.setUint32(start + 0x48, address + picture - start, true);
  view.setUint32(start + 0x4c, length, true);
  for (const [at, value] of [[0, 40], [4, size], [8, size * 2]] as const) view.setUint32(picture + at, value, true);
  view.setUint16(picture + 14, 32, true);
  return { program, picture };
}

test('an icon is painted over the one of a program, in the middle and with even colors', () => {
  const { program, picture } = programWith(4);
  // Twice as wide as high: the upper and lower quarter of the icon stay empty. The left half is red, the right half clear.
  const data = Uint8Array.from(Array.from({ length: 32 }, (_, index) => (index % 8 < 4 ? [200, 100, 50, 255] : [0, 0, 0, 0])).flat());
  const icon = { width: 8, height: 4, data };
  expect(paintIcon(program, icon)).toBe(1);
  const row = (from: number): number[] => [...program.subarray(picture + 40 + from * 16, picture + 40 + from * 16 + 16)];
  expect(row(0)).toEqual(Array(16).fill(0));
  expect(row(1)).toEqual([50, 100, 200, 255, 50, 100, 200, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
  expect(row(2)).toEqual(row(1));
  expect(row(3)).toEqual(row(0));
  // Which pixels are empty, a bit for each.
  expect([0, 1, 2, 3].map((line) => program[picture + 40 + 64 + line * 4]! >> 4)).toEqual([0b1111, 0b0011, 0b0011, 0b1111]);
  expect(paintIcon(new TextEncoder().encode('\x7fELF, a program for Linux') as Uint8Array<ArrayBuffer>, icon)).toBe(0);
});
