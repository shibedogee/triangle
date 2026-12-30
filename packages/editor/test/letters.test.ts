import { expect, it } from 'vitest';
import { LETTERS, lettersFile } from '../src/project/letters.ts';

const cell = (x: number, y: number) => ({ x, y, width: 8, height: 10 });

it('writes a bitmap font whose letters are the cells of an image, in their order', () => {
  const text = lettersFile('ui.png', 'ui', 'A€A', [cell(0, 0), cell(8, 0), cell(0, 10)]);
  expect(text.split('\n')).toEqual([
    'info face="ui" size=10', 'common lineHeight=10 base=10 pages=1', 'page id=0 file="ui.png"', 'chars count=2',
    // The last cell for a letter counts, as there is one of each.
    'char id=65 x=0 y=10 width=8 height=10 xoffset=0 yoffset=0 xadvance=8 page=0', 'char id=8364 x=8 y=0 width=8 height=10 xoffset=0 yoffset=0 xadvance=8 page=0', '',
  ]);
  expect(LETTERS).toHaveLength(95);
  expect(LETTERS.startsWith(' !"#')).toBe(true);
  expect(LETTERS.endsWith('}~')).toBe(true);
});
