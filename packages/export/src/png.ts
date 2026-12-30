/** Writes PNG files. Browsers can too, but they multiply the colors with the alpha first, which loses some of them. */
import { checksum, deflate } from './zip.ts';

/** RGBA with 8 bits each, not multiplied with alpha. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** What each filter guesses a byte to be, from the one to the left, the one above and the one between them. */
const GUESSES: readonly ((left: number, above: number, corner: number) => number)[] = [
  () => 0,
  (left) => left,
  (_left, above) => above,
  (left, above) => (left + above) >> 1,
  (left, above, corner) => {
    const [a, b, c] = [Math.abs(above - corner), Math.abs(left - corner), Math.abs(left + above - 2 * corner)];
    return a <= b && a <= c ? left : b <= c ? above : corner;
  },
];

/** Each row gets the filter that leaves the smallest numbers. */
function filterRows({ width, height, data }: Pixels): Uint8Array<ArrayBuffer> {
  const stride = width * 4;
  const rows = new Uint8Array((stride + 1) * height);
  const attempt = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const at = y * stride;
    let best = Infinity;
    for (const [filter, guess] of GUESSES.entries()) {
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const left = x < 4 ? 0 : data[at + x - 4]!;
        const above = y === 0 ? 0 : data[at + x - stride]!;
        const corner = x < 4 || y === 0 ? 0 : data[at + x - stride - 4]!;
        const value = (data[at + x]! - guess(left, above, corner)) & 0xff;
        attempt[x] = value;
        sum += value < 128 ? value : 256 - value;
      }
      if (sum >= best) continue;
      best = sum;
      rows[y * (stride + 1)] = filter;
      rows.set(attempt, y * (stride + 1) + 1);
    }
  }
  return rows;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(type), 4);
  bytes.set(data, 8);
  view.setUint32(data.length + 8, checksum(bytes.subarray(4, data.length + 8)));
  return bytes;
}

export async function encodePng(pixels: Pixels): Promise<Uint8Array<ArrayBuffer>> {
  const header = new DataView(new ArrayBuffer(13));
  header.setUint32(0, pixels.width);
  header.setUint32(4, pixels.height);
  // Eight bits, red, green, blue and alpha.
  header.setUint16(8, 0x0806);
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', new Uint8Array(header.buffer)),
    chunk('IDAT', await deflate(filterRows(pixels), 'deflate')),
    chunk('IEND', new Uint8Array(0)),
  ];
  return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
}
