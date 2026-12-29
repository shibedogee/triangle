import type { Frame } from '../../render/types.ts';
import { relativePath } from './paths.ts';
import { Place } from './check.ts';

export interface Glyph {
  readonly frame: Frame;
  /** Pixels from the pen and from the top of the line. */
  readonly offsetX: number;
  readonly offsetY: number;
  /** Pixels to the next letter. */
  readonly advance: number;
}

/** A font whose letters are pictures in an image. */
export interface BitmapFont {
  /** Path of the image. */
  readonly page: string;
  readonly lineHeight: number;
  readonly glyphs: ReadonlyMap<string, Glyph>;
  /** Changes to the space between two letters, by both of them. */
  readonly kerning: ReadonlyMap<string, number>;
}

/** Reads the text form of the BMFont format, which most tools can write. One page is allowed. */
export function readFont(source: string, file: string): BitmapFont {
  const at = new Place(file);
  let page: string | null = null;
  let lineHeight = 0;
  const glyphs = new Map<string, Glyph>();
  const kerning = new Map<string, number>();
  for (const line of source.split(/\r?\n/)) {
    const [tag = ''] = line.split(' ', 1);
    const values: Record<string, string> = {};
    for (const [, key, quoted, plain] of line.matchAll(/(\w+)=(?:"([^"]*)"|(\S+))/g)) {
      values[key!] = quoted ?? plain ?? '';
    }
    const number = (key: string): number => Number(values[key] ?? 0);
    if (tag === 'common') lineHeight = number('lineHeight');
    else if (tag === 'page') {
      if (page !== null) at.fail('has several pages. Triangle reads fonts with one image');
      page = relativePath(file, values.file ?? '');
    } else if (tag === 'char') {
      glyphs.set(String.fromCodePoint(number('id')), {
        frame: { x: number('x'), y: number('y'), width: number('width'), height: number('height') },
        offsetX: number('xoffset'),
        offsetY: number('yoffset'),
        advance: number('xadvance'),
      });
    } else if (tag === 'kerning') {
      const pair = String.fromCodePoint(number('first')) + String.fromCodePoint(number('second'));
      kerning.set(pair, number('amount'));
    }
  }
  if (page === null || lineHeight <= 0 || glyphs.size === 0) {
    return at.fail('is not a bitmap font in the text form of BMFont');
  }
  return { page, lineHeight, glyphs, kerning };
}
