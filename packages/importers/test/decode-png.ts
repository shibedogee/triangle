/** Reads the PNG files that the importers write, to look at their pixels. */
export interface Image {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export async function decodePng(file: Uint8Array<ArrayBuffer>): Promise<Image> {
  const view = new DataView(file.buffer, file.byteOffset, file.length);
  const chunks = new Map<string, Uint8Array<ArrayBuffer>>();
  for (let at = 8; at < file.length; at += view.getUint32(at) + 12) {
    chunks.set(String.fromCharCode(...file.subarray(at + 4, at + 8)), file.slice(at + 8, at + 8 + view.getUint32(at)));
  }
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  const hasPalette = file[25] === 3;
  const size = hasPalette ? 1 : 4;
  const stream = new Blob([chunks.get('IDAT')!]).stream().pipeThrough(new DecompressionStream('deflate'));
  const rows = new Uint8Array(await new Response(stream).arrayBuffer());
  const bytes = new Uint8Array(width * height * size);
  const length = width * size;
  for (let y = 0; y < height; y++) {
    const kind = rows[y * (length + 1)]!;
    for (let x = 0; x < length; x++) {
      const left = x < size ? 0 : bytes[y * length + x - size]!;
      const up = y === 0 ? 0 : bytes[(y - 1) * length + x]!;
      const corner = x < size || y === 0 ? 0 : bytes[(y - 1) * length + x - size]!;
      const guess = left + up - corner;
      const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
      const near = a <= b && a <= c ? left : b <= c ? up : corner;
      bytes[y * length + x] = rows[y * (length + 1) + 1 + x]! + [0, left, up, (left + up) >> 1, near][kind]!;
    }
  }
  if (!hasPalette) return { width, height, data: bytes };
  const [colors, alphas] = [chunks.get('PLTE')!, chunks.get('tRNS')];
  return { width, height, data: Uint8Array.from([...bytes].flatMap((index) => [...colors.subarray(index * 3, index * 3 + 3), alphas?.[index] ?? 255])) };
}

export const pixelAt = ({ width, data }: Image, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x + 1) * 4)];
