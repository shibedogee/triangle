/** A font of tiny letters, each five pixels high. Small letters look like large ones. */
import { type Grid, png } from './pixels.ts';
import type { Bytes } from '../store.ts';

/** The rows of each letter from the top. */
const LETTERS: Readonly<Record<string, string>> = {
  A: '.##. #..# #### #..# #..#', B: '###. #..# ###. #..# ###.', C: '.### #... #... #... .###', D: '###. #..# #..# #..# ###.',
  E: '### #.. ##. #.. ###', F: '### #.. ##. #.. #..', G: '.### #... #.## #..# .###', H: '#..# #..# #### #..# #..#',
  I: '# # # # #', J: '..# ..# ..# #.# .#.', K: '#..# #.#. ##.. #.#. #..#', L: '#.. #.. #.. #.. ###',
  M: '#...# ##.## #.#.# #...# #...#', N: '#..# ##.# #.## #..# #..#', O: '.##. #..# #..# #..# .##.', P: '###. #..# ###. #... #...',
  Q: '.##. #..# #..# #.#. .#.#', R: '###. #..# ###. #.#. #..#', S: '.### #... .##. ...# ###.', T: '### .#. .#. .#. .#.',
  U: '#..# #..# #..# #..# .##.', V: '#.# #.# #.# #.# .#.', W: '#...# #...# #.#.# ##.## #...#', X: '#.# #.# .#. #.# #.#',
  Y: '#.# #.# .#. .#. .#.', Z: '#### ...# .##. #... ####',
  0: '### #.# #.# #.# ###', 1: '.# ## .# .# .#', 2: '##. ..# .#. #.. ###', 3: '##. ..# .#. ..# ##.', 4: '#.# #.# ### ..# ..#',
  5: '### #.. ##. ..# ##.', 6: '.## #.. ### #.# ###', 7: '### ..# .#. .#. .#.', 8: '### #.# ### #.# ###', 9: '### #.# ### ..# ##.',
  '.': '. . . . #', ',': '.. .. .. .# #.', ':': '. # . # .', '!': '# # # . #', '?': '##. ..# .#. ... .#.', '-': '... ... ### ... ...',
  "'": '# # . . .', '/': '..# ..# .#. #.. #..', '+': '... .#. ### .#. ...', '(': '.# #. #. #. .#', ')': '#. .# .# .# #.',
};
const HIGH = 5;
/** From one line to the next. A text of this size has the pixels of the font as they are. */
export const LINE_HEIGHT = 8;

/** The image of the letters, side by side, and the file that says where each of them is. */
export async function font(name: string): Promise<{ readonly image: Bytes; readonly about: string }> {
  const chars: string[] = [];
  const rows = Array.from({ length: HIGH }, () => '');
  for (const [letter, picture] of Object.entries(LETTERS)) {
    const own = picture.split(' ');
    const width = own[0]!.length;
    for (const each of new Set([letter, letter.toLowerCase()])) {
      chars.push(`char id=${each.charCodeAt(0)} x=${rows[0]!.length} y=0 width=${width} height=${HIGH} xoffset=0 yoffset=1 xadvance=${width + 1}`);
    }
    own.forEach((row, index) => { rows[index] += `${row}.`; });
  }
  const image: Grid = rows;
  return {
    image: await png(image, { '#': '#FFFFFF' }),
    about: [`info face="Tiny" size=${HIGH}`, `common lineHeight=${LINE_HEIGHT} base=6`, `page id=0 file="${name}"`, 'char id=32 x=0 y=0 width=0 height=0 xoffset=0 yoffset=0 xadvance=3', ...chars, ''].join('\n'),
  };
}
