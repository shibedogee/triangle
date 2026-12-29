/** Writes PNG files with what browsers and Node have built in. A canvas would change colors that are partly clear. */

/** Red, green, blue and alpha of each pixel, row by row. Colors are not multiplied with alpha. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export const emptyPicture = (width: number, height: number): Picture => ({ width, height, data: new Uint8Array(width * height * 4) });

/** Copies all of a picture into a larger one. */
export function copyInto(target: Picture, { width, height, data }: Picture, x: number, y: number): void {
  for (let row = 0; row < height; row++) {
    target.data.set(data.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * target.width + x) * 4);
  }
}

const TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc;
});

function chunk(name: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) bytes[4 + index] = name.charCodeAt(index);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let index = 4; index < bytes.length - 4; index++) crc = (crc >>> 8) ^ TABLE[(crc ^ bytes[index]!) & 0xff]!;
  view.setUint32(bytes.length - 4, (crc ^ 0xffffffff) >>> 0);
  return bytes;
}

async function deflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The number of each color, or null if there are more than a palette can hold. */
function paletteOf(pixels: Uint32Array): Map<number, number> | null {
  const colors = new Map<number, number>();
  for (const pixel of pixels) {
    if (colors.has(pixel)) continue;
    if (colors.size === 256) return null;
    colors.set(pixel, colors.size);
  }
  return colors;
}

/** Each row is written as the difference to its neighbors that has the smallest numbers, which packs best. */
function filterRows({ width, height, data }: Picture): Uint8Array<ArrayBuffer> {
  const length = width * 4;
  const rows = new Uint8Array((length + 1) * height);
  const tries = Array.from({ length: 5 }, () => new Uint8Array(length));
  for (let y = 0; y < height; y++) {
    const start = y * length;
    const sums = [0, 0, 0, 0, 0];
    for (let index = 0; index < length; index++) {
      const value = data[start + index]!;
      const left = index < 4 ? 0 : data[start + index - 4]!;
      const up = y === 0 ? 0 : data[start + index - length]!;
      const corner = index < 4 || y === 0 ? 0 : data[start + index - length - 4]!;
      const guess = left + up - corner;
      const [toLeft, toUp, toCorner] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
      const near = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      const differences = [value, value - left, value - up, value - ((left + up) >> 1), value - near];
      for (let kind = 0; kind < 5; kind++) {
        const byte = differences[kind]! & 0xff;
        tries[kind]![index] = byte;
        sums[kind]! += byte < 128 ? byte : 256 - byte;
      }
    }
    const best = sums.indexOf(Math.min(...sums));
    rows[y * (length + 1)] = best;
    rows.set(tries[best]!, y * (length + 1) + 1);
  }
  return rows;
}

export async function encodePng(picture: Picture): Promise<Uint8Array<ArrayBuffer>> {
  const { width, height, data } = picture;
  const pixels = new Uint32Array(data.slice().buffer);
  const palette = paletteOf(pixels);
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = palette === null ? 6 : 3;
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', header)];
  if (palette === null) parts.push(chunk('IDAT', await deflate(filterRows(picture))));
  else {
    const colors = new Uint8Array(Uint32Array.from(palette.keys()).buffer);
    const alphas = Uint8Array.from({ length: palette.size }, (_, index) => colors[index * 4 + 3]!);
    parts.push(chunk('PLTE', Uint8Array.from({ length: palette.size * 3 }, (_, index) => colors[Math.floor(index / 3) * 4 + (index % 3)]!)));
    if (alphas.some((alpha) => alpha < 255)) parts.push(chunk('tRNS', alphas));
    const rows = new Uint8Array((width + 1) * height);
    pixels.forEach((pixel, index) => { rows[index + Math.floor(index / width) + 1] = palette.get(pixel)!; });
    parts.push(chunk('IDAT', await deflate(rows)));
  }
  parts.push(chunk('IEND', new Uint8Array(0)));
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/** The size of an image, if the file is a PNG. */
export function sizeOfPng(data: Uint8Array): { readonly width: number; readonly height: number } | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 24 || view.getUint32(0) !== 0x89504e47 || view.getUint32(12) !== 0x49484452) return null;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
