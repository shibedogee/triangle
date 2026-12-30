import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { compressBrotli, encodeVorbis, encodeWebp } from '../src/index.ts';

const text = (data: Uint8Array, from: number, length: number) => String.fromCharCode(...data.subarray(from, from + length));

test('Brotli gives back the same bytes', async () => {
  const data = new Uint8Array(readFileSync(new URL('../src/index.ts', import.meta.url)));
  const small = await compressBrotli(data, 11, true);
  expect(small.length).toBeLessThan(data.length / 2);
  expect(new Uint8Array(brotliDecompressSync(small))).toEqual(data);
});

test('a picture becomes a lossless WebP file of the same size', async () => {
  const pixels = Uint8Array.from({ length: 64 * 32 * 4 }, (_, at) => (at % 4 === 3 ? 255 : (at >> 5) & 0xff));
  const file = await encodeWebp(pixels, 64, 32);
  expect([text(file, 0, 4), text(file, 8, 8)]).toEqual(['RIFF', 'WEBPVP8L']);
  const bits = new DataView(file.buffer).getUint32(21, true);
  expect([(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]).toEqual([64, 32]);
});

test('a sound becomes an Ogg Vorbis file of the same length', async () => {
  const rate = 44_100;
  const tone = Float32Array.from({ length: rate }, (_, at) => Math.sin((at / rate) * 440 * 2 * Math.PI) / 2);
  const file = await encodeVorbis([tone, tone], rate, 5);
  expect(text(file, 0, 4)).toBe('OggS');
  expect(text(file, 29, 6)).toBe('vorbis');
  // The last page says how many samples there are.
  const last = Buffer.from(file).lastIndexOf('OggS');
  expect(new DataView(file.buffer).getUint32(last + 6, true)).toBe(rate);
  expect(file.length).toBeLessThan(rate / 2);
});

test('several files at once don’t get in each other’s way', async () => {
  const one = new Uint8Array(4 * 4 * 4).fill(200);
  const other = new Uint8Array(8 * 8 * 4).fill(90);
  const alone = [await encodeWebp(one, 4, 4), await encodeWebp(other, 8, 8)];
  expect(await Promise.all([encodeWebp(one, 4, 4), encodeWebp(other, 8, 8)])).toEqual(alone);
});
