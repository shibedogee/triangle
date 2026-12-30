/** Bitmap fonts made of an image whose letters stand in cells of the same size. */
import type { Rect } from './sheet.ts';

/** What most of such images have, in this order: all that is on an English keyboard. */
export const LETTERS = String.fromCharCode(...Array.from({ length: 95 }, (_, index) => 32 + index));

/** The text form of the BMFont format. Each letter is as wide as its cell. */
export function lettersFile(image: string, name: string, letters: string, cells: readonly Rect[]): string {
  const all = [...new Map([...letters].slice(0, cells.length).map((letter, index) => [letter, cells[index]!]))];
  const [{ width = 0, height = 0 } = {}] = cells;
  return [
    `info face="${name}" size=${height}`, `common lineHeight=${height} base=${height} pages=1`, `page id=0 file="${image}"`, `chars count=${all.length}`,
    ...all.map(([letter, { x, y }]) => `char id=${letter.codePointAt(0)} x=${x} y=${y} width=${width} height=${height} xoffset=0 yoffset=0 xadvance=${width} page=0`), '',
  ].join('\n');
}
