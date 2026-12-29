/** Draws the pictures of the pixel-art template: a watchman, a slime, and a museum with a vault and a garden. */
import type { Bytes } from '../store.ts';
import { beside, type Grid, make, type Palette, png } from './pixels.ts';

const COLORS: Palette = {
  k: '#1B1726', b: '#3F5FC9', d: '#2A3C8F', s: '#F0B48C', y: '#FFD166', w: '#F4F1E8', r: '#E4572E',
  g: '#5FBF6A', h: '#B9F0A0', c: '#4CC9F0', i: '#C8F4FF', m: '#8A8FB0', n: '#5D6285', o: '#2B2F45',
};
const EMPTY = '................';
const empty = (rows: number): string[] => Array.from({ length: rows }, () => EMPTY);

const WATCHMAN = [
  '.....kkkkk......',
  '....kbbbbbk.....',
  '...kbbbbbbbk....',
  '...kbbbbbyykk...',
  '...kkkkkkkkkkk..',
  '...kssssksskk...',
  '...kssssksskk...',
  '...ksssssssk....',
  '....kkkkkkk.....',
  '...kddddddyk....',
  '..ksdddddddk....',
  '..kkdddddddk....',
  '...kdddddddk....',
];
const STAND = ['...kddkkkddk....', '...kkkk.kkkk....'];
const STEP = ['..kddkk.kkddk...', '..kkkk...kkkk...'];
const PASS = ['...kddddddk.....', '....kddkdk......', '....kkkkkk......'];

/** Standing, and then the four pictures of a walk. */
const watchman: Grid = beside(
  [EMPTY, ...WATCHMAN, ...STAND], [EMPTY, ...WATCHMAN, ...STEP], [...WATCHMAN, ...PASS], [EMPTY, ...WATCHMAN, ...STAND], [...WATCHMAN, ...PASS],
);

const slime: Grid = beside(
  [
    ...empty(5),
    '.....kkkkkk.....',
    '...kkggggggkk...',
    '..kghhgggggggk..',
    '..kghggggggggk..',
    '.kggggggggggggk.',
    '.kggggkgggkgggk.',
    '.kggggkgggkgggk.',
    '.kggggggggggggk.',
    '.kggggggkkggggk.',
    '..kggggggggggk..',
    '...kkkkkkkkkk...',
  ],
  [
    ...empty(8),
    '....kkkkkkkk....',
    '..kkggggggggkk..',
    '.kghhgggggggggk.',
    'kgghgggggggggggk',
    'kggggkggggkggggk',
    'kggggkggggkggggk',
    '.kggggggkkggggk.',
    '..kkkkkkkkkkkk..',
  ],
  [
    ...empty(1),
    '.....kkkkkk.....',
    '....kggggggk....',
    '...kghhgggggk...',
    '...kghggggggk...',
    '..kggggggggggk..',
    '..kgggkggkgggk..',
    '..kgggkggkgggk..',
    '..kggggggggggk..',
    '..kggggkkggggk..',
    '...kggggggggk...',
    '....kkkkkkkk....',
    ...empty(4),
  ],
);

const gem: Grid = [
  '................',
  '.....kkkkkk.....',
  '....kiicccck....',
  '...kiicccccck...',
  '...kkkkkkkkkk...',
  '....kcciccck....',
  '.....kccick.....',
  '......kcck......',
  '.......kk.......',
  '...kkkkkkkkkk...',
  '..kmmmmmmmmmmk..',
  '..kkkkkkkkkkkk..',
  '...knmmmmmmnk...',
  '...knmmmmmmnk...',
  '...knmmmmmmnk...',
  '...knmmmmmmnk...',
  '..kkkkkkkkkkkk..',
  '..kmmmmmmmmmmk..',
  '..knnnnnnnnnnk..',
  '..kkkkkkkkkkkk..',
];

const plant: Grid = [
  '......kkk.......',
  '....kkggkkkk....',
  '...kgggkgghgk...',
  '..kghggkgggggk..',
  '..kggggggkgghk..',
  '.kggkgghggkgggk.',
  '.kghggkgggggkgk.',
  '.kgggggggkgggk..',
  '..kkgkggkggkk...',
  '....kkkkkkk.....',
  '...krrrrrrrk....',
  '...kkkkkkkkk....',
  '....krrrrrk.....',
  '....krrrrrk.....',
  '....kkkkkkk.....',
];

const bush: Grid = [
  '.....kkkkkk.....',
  '...kkghggggkk...',
  '..kghggggwgggk..',
  '.kggggwggggghgk.',
  '.kghgggggggggwk.',
  'kgggggghggwggggk',
  'kgwggggggggggggk',
  'kggggwgggghgggk.',
  '.kghggggggggggk.',
  '..kkkggkkkggkk..',
  '.....kk...kk....',
];

const speckled = (at: readonly string[]) => (x: number, y: number): boolean => at.includes(`${x} ${y}`);

/** The top of a wall. Its specks are where the small map doesn't take a pixel from. */
const specks = speckled(['1 2', '2 2', '9 1', '6 7', '7 7', '14 9', '2 13', '3 13', '11 14', '10 6']);
const wall = make(16, 16, (x, y) => (specks(x, y) ? 'e' : 'f'));
const WALLS: Palette = { f: '#6A70A6', e: '#5D639A', a: '#3A3F6B', v: '#2B2F54', l: '#4A5085' };
/** The side of a wall that faces the player, with two bricks in each row. */
const face = make(16, 16, (x, y) => {
  if (y === 0) return 'l';
  const [row, inRow] = [Math.floor(y / 4), y % 4];
  return inRow === 3 || (x + (row % 2) * 4) % 8 === 7 ? 'v' : inRow === 0 ? 'l' : 'a';
});

const FLOORS: Palette = { a: '#3A2F45', b: '#40354C', c: '#352B40', e: '#2E3848', f: '#344052', j: '#465469', p: '#2C5743', q: '#326250', t: '#3F7A5C' };
const hall = make(32, 32, (x, y) => {
  const isLight = (x < 16) === (y < 16);
  return x % 16 === 15 || y % 16 === 15 ? 'c' : isLight ? 'b' : 'a';
});
const plates = make(16, 16, (x, y) => (x === 0 || y === 0 ? 'e' : (x === 2 || x === 13) && (y === 2 || y === 13) ? 'j' : 'f'));
const tufts = speckled(['4 5', '6 5', '5 6', '20 11', '22 11', '21 12', '11 24', '13 24', '12 25', '27 28', '29 28', '28 29']);
const grass = make(32, 32, (x, y) => (tufts(x, y) ? 't' : (x * 7 + y * 13) % 29 === 0 ? 'q' : 'p'));

/** Red, with a border. */
const rug = make(112, 64, (x, y) => {
  const rim = Math.min(x, 111 - x, y, 63 - y);
  return rim === 0 || rim === 4 ? 'k' : rim < 4 ? 'y' : rim === 6 || (x + y) % 16 === 0 || (x - y + 64) % 16 === 0 ? 'u' : 'r';
});
const RUG: Palette = { k: '#1B1726', y: '#C99A3B', r: '#9C2F3B', u: '#872633' };

/** The place for the picture is 80 x 48 pixels, 4 from the left and the top. */
const monitor = make(88, 64, (x, y) => {
  if (y >= 58) return (x >= 12 && x < 20) || (x >= 68 && x < 76) ? (x % 8 === 4 || x % 8 === 3 || y === 63 ? 'k' : 'n') : '.';
  const rim = Math.min(x, 87 - x, y, 57 - y);
  if ((x === 0 || x === 87) && (y === 0 || y === 57)) return '.';
  if (rim === 0) return 'k';
  if (x >= 3 && x < 85 && y >= 3 && y < 53) return 'k';
  if (rim === 1) return 'm';
  return 'n';
});
/** One row in two is a little darker. */
const lines = make(1, 2, (_x, y) => (y === 0 ? 'k' : '.'));

const pond = make(56, 36, (x, y) => {
  const far = ((x - 27.5) / 28) ** 2 + ((y - 17.5) / 18) ** 2;
  if (far > 1) return '.';
  if (far > 0.88) return 'k';
  if (far > 0.66) return (x + y) % 7 === 0 ? 'n' : 'm';
  if (far > 0.6) return 'k';
  return (y % 6 === 2 && (x + y * 3) % 15 < 5) ? 'c' : 'u';
});
const spout: Grid = ['.kkkk.', 'kmmmmk', '.knnk.', '.knnk.', '.knnk.', '.knnk.', 'kmmmmk', '.kkkk.'];

const picture = (rows: Grid, more: Palette = {}): Promise<Bytes> => png(rows, { ...COLORS, ...more });

export async function pictures(): Promise<Record<string, Bytes>> {
  const all: Record<string, Promise<Bytes>> = {
    watchman: picture(watchman), slime: picture(slime), gem: picture(gem), plant: picture(plant), bush: picture(bush),
    wall: picture(wall, WALLS), face: picture(face, WALLS), hall: picture(hall, FLOORS), plates: picture(plates, FLOORS), grass: picture(grass, FLOORS),
    rug: picture(rug, RUG), monitor: picture(monitor), lines: picture(lines), pond: picture(pond, { u: '#2A7DA8' }), spout: picture(spout),
    dot: picture(make(2, 2, () => 'w'), { w: '#FFFFFF' }),
  };
  return Object.fromEntries(await Promise.all(Object.entries(all).map(async ([name, bytes]) => [`sprites/${name}.png`, await bytes] as const)));
}
