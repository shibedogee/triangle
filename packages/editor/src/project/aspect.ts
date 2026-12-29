/** Shapes of pictures and screens, and what a game shows on each. */
import { type AspectRules, CROP_LIMIT, pictureOn, type PictureSize, type ProjectFile } from 'triangle/files';

export interface Shape {
  readonly name: string;
  /** How many times as wide as high. */
  readonly ratio: number;
}

/** What a project can choose for its picture, beside a ratio of its own. */
export const SHAPES: readonly Shape[] = [
  { name: '16:9', ratio: 16 / 9 }, { name: '4:3', ratio: 4 / 3 }, { name: '16:10', ratio: 16 / 10 },
  { name: '21:9', ratio: 21 / 9 }, { name: '1:1', ratio: 1 }, { name: '9:16', ratio: 9 / 16 },
];

/** Screens that players have. */
export const SCREENS: readonly (Shape & { readonly id: string })[] = [
  { id: 'wide', name: 'Monitor 16:9', ratio: 16 / 9 },
  { id: 'laptop', name: 'Laptop 16:10', ratio: 16 / 10 },
  { id: 'old', name: 'Tablet 4:3', ratio: 4 / 3 },
  // Those that are sold as 21:9 have 3440 x 1440 pixels.
  { id: 'ultrawide', name: 'Ultrawide 21:9', ratio: 3440 / 1440 },
  { id: 'superwide', name: 'Super ultrawide 32:9', ratio: 32 / 9 },
  { id: 'phone', name: 'Phone on its side', ratio: 19.5 / 9 },
  { id: 'phone-upright', name: 'Phone upright', ratio: 9 / 19.5 },
];

/** Sizes that the settings allow. */
export const SMALLEST = 16;
export const LARGEST = 8192;

/** The resolution with another shape. The shorter side stays, so 1280 x 720 and 720 x 1280 lead to each other. */
export function resolutionFor(ratio: number, { width, height }: PictureSize): PictureSize {
  const short = Math.min(width, height);
  const long = Math.min(short * Math.max(ratio, 1 / ratio), LARGEST);
  const other = Math.max(Math.round(long / Math.max(ratio, 1 / ratio)), 1);
  return ratio >= 1 ? { width: Math.round(long), height: other } : { width: other, height: Math.round(long) };
}

/** The resolution with one side changed and the same shape. */
export function resized(side: 'width' | 'height', value: number, ratio: number): PictureSize {
  const width = Math.min(side === 'width' ? value : value * ratio, LARGEST, LARGEST * ratio);
  const size = { width: Math.round(width), height: Math.max(Math.round(width / ratio), 1) };
  return width === value * (side === 'width' ? 1 : ratio) ? { ...size, [side]: Math.round(value) } : size;
}

/** Whether a resolution has this shape, as well as whole pixels can. */
export const isShape = ({ width, height }: PictureSize, ratio: number): boolean =>
  Math.round(height * ratio) === width || Math.round(width / ratio) === height;

/** The shape of a resolution as two numbers that are easy to read. */
export function customRatio({ width, height }: PictureSize): readonly [number, number] {
  let [divisor, rest] = [width, height];
  while (rest > 0) [divisor, rest] = [rest, divisor % rest];
  const [across, down] = [width / divisor, height / divisor];
  if (Math.max(across, down) <= 40) return [across, down];
  const round = (value: number): number => Number(value.toFixed(2));
  return width >= height ? [round(width / height), 1] : [1, round(height / width)];
}

export function rulesOf(file: ProjectFile | undefined): AspectRules {
  const { width = 1280, height = 720, aspect = 'forced', cropLimit = CROP_LIMIT, beyondLimit = 'black' } = file?.display ?? {};
  return { width, height, aspect, cropLimit, beyondLimit };
}

/** The picture of the game on one of `SCREENS`. Any other name stands for a screen of the project's own shape. */
export function displayOf(file: ProjectFile | undefined, screen: string): PictureSize & { readonly perMeter: number } {
  const rules = rulesOf(file);
  const known = SCREENS.find(({ id }) => id === screen);
  const { width, height } = known === undefined ? rules : pictureOn(known.ratio, rules);
  return { width, height, perMeter: file?.world?.pixelsPerMeter ?? 32 };
}

/** The whole screen, with the black edges, in pixels of the game. */
export function screenBox(file: ProjectFile | undefined, screen: string): PictureSize {
  const { width, height } = displayOf(file, screen);
  const ratio = SCREENS.find(({ id }) => id === screen)?.ratio ?? width / height;
  const whole = Math.max(width, height * ratio);
  return { width: whole, height: whole / ratio };
}

/** What is different on a screen of this shape. */
export function aboutScreen(file: ProjectFile | undefined, ratio: number): string {
  const rules = rulesOf(file);
  const picture = pictureOn(ratio, rules);
  const across = picture.width / rules.width - 1;
  const down = picture.height / rules.height - 1;
  const percent = (part: number): string => `${Math.round(Math.abs(part) * 100)} %`;
  // Less than half a percent is nothing that anyone sees.
  const [wider, taller] = [across > 0.005, down > 0.005];
  const [narrower, lower] = [across < -0.005, down < -0.005];
  const edges = picture.width / picture.height / ratio;
  const parts = [
    ...(wider ? [`${percent(across)} wider`] : []), ...(taller ? [`${percent(down)} taller`] : []),
    ...(lower ? [`${percent(down / 2)} less above and below`] : []), ...(narrower ? [`${percent(across / 2)} less at the sides`] : []),
    ...(edges < 0.995 ? ['black at the sides'] : edges > 1.005 ? ['black above and below'] : []),
  ];
  return parts.join(', ') || 'all of it';
}
