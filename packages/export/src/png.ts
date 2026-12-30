/** Writes and reads PNG files. Browsers can too, but they multiply the colors with the alpha first, which loses some of them. */
import { checksum, deflate, inflate } from './zip.ts';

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

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** How many numbers a pixel has, by the kind of colors: gray, colors, places in a list of colors, and the first two with alpha. */
const NUMBERS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Null for what isn't a PNG, or one of the rare kinds: with 16 bits, or in several passes. */
export async function decodePng(file: Uint8Array): Promise<Pixels | null> {
  if (!SIGNATURE.every((byte, index) => file[index] === byte)) return null;
  const view = new DataView(file.buffer, file.byteOffset, file.length);
  const chunks = new Map<string, Uint8Array[]>();
  for (let at = 8; at + 12 <= file.length; at += view.getUint32(at) + 12) {
    const type = String.fromCharCode(...file.subarray(at + 4, at + 8));
    chunks.set(type, [...(chunks.get(type) ?? []), file.subarray(at + 8, at + 8 + view.getUint32(at))]);
  }
  const [header] = chunks.get('IHDR') ?? [];
  if (header === undefined || header.length < 13) return null;
  const read = new DataView(header.buffer, header.byteOffset, header.length);
  const [width, height, bits, kind, passes] = [read.getUint32(0), read.getUint32(4), header[8]!, header[9]!, header[12]!];
  const numbers = NUMBERS[kind];
  if (numbers === undefined || bits > 8 || passes !== 0 || width === 0 || height === 0) return null;
  const stride = Math.ceil((width * numbers * bits) / 8);
  const step = Math.max((numbers * bits) >> 3, 1);
  const rows = await inflate(new Uint8Array(await new Blob((chunks.get('IDAT') ?? []) as BlobPart[]).arrayBuffer()), 'deflate').catch(() => null);
  if (rows === null || rows.length < (stride + 1) * height) return null;

  const plain = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const [from, to] = [y * (stride + 1) + 1, y * stride];
    const guess = GUESSES[rows[from - 1]!];
    if (guess === undefined) return null;
    for (let x = 0; x < stride; x++) {
      const left = x < step ? 0 : plain[to + x - step]!;
      const above = y === 0 ? 0 : plain[to + x - stride]!;
      const corner = x < step || y === 0 ? 0 : plain[to + x - stride - step]!;
      plain[to + x] = rows[from + x]! + guess(left, above, corner);
    }
  }

  const [colors, alphas] = [chunks.get('PLTE')?.[0], chunks.get('tRNS')?.[0]];
  const most = 2 ** bits - 1;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    /** The number at a place of the row, however many bits it has. */
    const at = (index: number): number => (bits === 8 ? plain[y * stride + index]! : (plain[y * stride + ((index * bits) >> 3)]! >> (8 - bits - ((index * bits) & 7))) & most);
    for (let x = 0; x < width; x++) {
      const value = Array.from({ length: numbers }, (_, index) => at(x * numbers + index));
      const to = (y * width + x) * 4;
      if (kind === 3) {
        const [color] = value as [number];
        data.set([...(colors?.subarray(color * 3, color * 3 + 3) ?? []), alphas?.[color] ?? 255], to);
        continue;
      }
      const isGray = kind === 0 || kind === 4;
      const [red, green, blue] = isGray ? [value[0]!, value[0]!, value[0]!] : (value as [number, number, number]);
      // One color can stand for what is empty.
      const isEmpty = alphas !== undefined && (isGray ? [red] : [red, green, blue]).every((color, index) => color === alphas[index * 2 + 1]);
      const alpha = kind === 4 ? value[1]! : kind === 6 ? value[3]! : isEmpty ? 0 : 255;
      data.set([red, green, blue].map((color) => Math.round((color / most) * 255)), to);
      data[to + 3] = alpha;
    }
  }
  return { width, height, data };
}
