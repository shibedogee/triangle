/** Paints the icon of a program for Windows, which has pictures of several sizes in it. */
import type { Pixels } from './png.ts';

const ICONS = 3;
/** Of a picture in an icon: a head, colors from the lowest row up as BGRA, and a bit for each pixel that is empty. */
const HEAD = 40;

/** Where the pictures of the icons are in a program, or none if it isn't one for Windows. */
function picturesIn(view: DataView): { readonly at: number; readonly size: number }[] {
  const pe = view.byteLength < 64 ? view.byteLength : view.getUint32(0x3c, true);
  if (pe + 24 > view.byteLength || view.getUint16(0) !== 0x4d5a || view.getUint32(pe) !== 0x50450000) return [];
  const sections = Array.from({ length: view.getUint16(pe + 6, true) }, (_, index) => pe + 24 + view.getUint16(pe + 20, true) + index * 40);
  const section = sections.find((at) => view.getUint32(at) === 0x2e727372 && view.getUint32(at + 4) === 0x63000000);
  if (section === undefined) return [];
  const [address, start] = [view.getUint32(section + 12, true), view.getUint32(section + 20, true)];
  /** The entries of a directory: numbers or places of names, and the places of what is in them. */
  const read = (directory: number): (readonly [name: number, place: number])[] =>
    Array.from({ length: view.getUint16(directory + 12, true) + view.getUint16(directory + 14, true) }, (_, index) => {
      const at = directory + 16 + index * 8;
      return [view.getUint32(at, true), start + (view.getUint32(at + 4, true) & 0x7fffffff)] as const;
    });
  return read(start).filter(([type]) => type === ICONS)
    .flatMap(([, icons]) => read(icons)).flatMap(([, languages]) => read(languages))
    .map(([, entry]) => ({ at: view.getUint32(entry, true) - address + start, size: view.getUint32(entry + 4, true) }));
}

/** A square with the whole picture in it, whose colors are premultiplied. Each pixel is the average of what it covers. */
function scaled({ width, height, data }: Pixels, size: number): Float64Array {
  const result = new Float64Array(size * size * 4);
  const step = Math.max(width, height) / size;
  const [left, top] = [(width - size * step) / 2, (height - size * step) / 2];
  for (let y = 0; y < size; y++) {
    const [y0, y1] = [top + y * step, top + (y + 1) * step];
    for (let x = 0; x < size; x++) {
      const [x0, x1] = [left + x * step, left + (x + 1) * step];
      for (let row = Math.max(Math.floor(y0), 0); row < Math.min(y1, height); row++) {
        for (let column = Math.max(Math.floor(x0), 0); column < Math.min(x1, width); column++) {
          const part = ((Math.min(x1, column + 1) - Math.max(x0, column)) * (Math.min(y1, row + 1) - Math.max(y0, row))) / step ** 2;
          const [from, to] = [(row * width + column) * 4, (y * size + x) * 4];
          const alpha = data[from + 3]! * part;
          for (let color = 0; color < 3; color++) result[to + color]! += (data[from + color]! * alpha) / 255;
          result[to + 3]! += alpha;
        }
      }
    }
  }
  return result;
}

/** Paints a picture over each size of the icon in place. Gives how many there are. */
export function paintIcon(program: Uint8Array<ArrayBuffer>, picture: Pixels): number {
  const view = new DataView(program.buffer, program.byteOffset, program.length);
  let painted = 0;
  for (const { at, size: length } of picturesIn(view)) {
    if (at + length > program.length || length < HEAD || view.getUint32(at, true) !== HEAD) continue;
    const size = view.getInt32(at + 4, true);
    const line = Math.ceil(size / 32) * 4;
    if (view.getUint16(at + 14, true) !== 32 || view.getInt32(at + 8, true) !== size * 2 || length < HEAD + size * size * 4 + size * line) continue;
    const pixels = scaled(picture, size);
    const [colors, empty] = [at + HEAD, at + HEAD + size * size * 4];
    program.fill(0, empty, empty + size * line);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const from = (y * size + x) * 4;
        const to = colors + ((size - 1 - y) * size + x) * 4;
        const alpha = pixels[from + 3]!;
        for (let color = 0; color < 3; color++) program[to + 2 - color] = alpha === 0 ? 0 : Math.round((pixels[from + color]! / alpha) * 255);
        program[to + 3] = Math.round(alpha);
        if (Math.round(alpha) === 0) program[empty + (size - 1 - y) * line + (x >> 3)]! |= 0x80 >> (x & 7);
      }
    }
    painted += 1;
  }
  return painted;
}
