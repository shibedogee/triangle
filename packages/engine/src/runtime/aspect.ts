/** The size of a game's picture, in pixels of the game's resolution. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** How a game fills screens of another shape. The size is that of the resolution. */
export interface AspectRules extends PictureSize {
  /**
   * `forced` keeps the shape of the resolution on every screen, with black edges beside it.
   * `adaptive` takes the shape of the screen and shows about the same amount of the world.
   */
  readonly aspect: 'forced' | 'adaptive';
  /** With `adaptive`, the part of the resolution that each edge may lose, 0 to 0.25. */
  readonly cropLimit: number;
  /** With `adaptive`, what a screen shows that would need more than that. */
  readonly beyondLimit: 'black' | 'extend';
  /**
   * Makes each pixel of the game 1, 2, 3 or more whole pixels of the screen, for pixel art. What is
   * left over is black, or with `adaptive`, shows more of the world as far as it may.
   */
  readonly wholeScale?: boolean;
}

/** The picture of a game on one screen. */
export interface FittedPicture extends PictureSize {
  /** How large it is, as a part of the largest that would fit. Left out, it is as large as it fits. */
  readonly fill?: number;
}

/** Enough for 4:3 and 21:9 in a game that is made for 16:9. */
export const CROP_LIMIT = 0.07;
/** A quarter at each edge leaves half of the picture. */
export const MOST_CROP = 0.25;

/** The picture on a screen that is `screen` times as wide as it is high. */
export function pictureOn(screen: number, { width, height, aspect, cropLimit, beyondLimit }: AspectRules): PictureSize {
  if (aspect === 'forced') return { width, height };
  // One side grows by what the other one shrinks, so the area stays the same.
  const wanted = Math.sqrt((screen * height) / width);
  const least = 1 - 2 * cropLimit;
  const change = Math.min(Math.max(wanted, least), 1 / least);
  const picture = { width: width * change, height: height / change };
  if (beyondLimit === 'black' || change === wanted) return picture;
  return change < wanted
    ? { width: picture.height * screen, height: picture.height }
    : { width: picture.width, height: picture.width / screen };
}

/** The picture on a screen of this many physical pixels, which matters for `wholeScale`. */
export function fitPicture(screen: PictureSize, rules: AspectRules): FittedPicture {
  const ideal = pictureOn(screen.width / screen.height, rules);
  if (!rules.wholeScale) return ideal;
  const scaleFor = ({ width, height }: PictureSize): number => Math.min(screen.width / width, screen.height / height);
  const most = Math.floor(scaleFor(alwaysShown(rules)) + ROUNDING);
  // A screen with fewer pixels than the game can only show it smaller.
  if (most < 1) return ideal;
  const scale = Math.min(Math.max(Math.round(scaleFor(ideal)), 1), most);
  const size = (side: 'width' | 'height'): number => {
    if (rules.aspect === 'forced') return rules[side];
    const room = Math.floor(screen[side] / scale + ROUNDING);
    const widest = rules.beyondLimit === 'extend' ? Infinity : rules[side] / (1 - 2 * rules.cropLimit);
    return Math.min(room, Math.floor(widest + ROUNDING));
  };
  const picture = { width: size('width'), height: size('height') };
  return { ...picture, fill: scale / scaleFor(picture) };
}

/** For whole numbers that come out a bit too small, such as 4.999999999. */
const ROUNDING = 1e-9;

/**
 * The whole pixels of a canvas that the picture fills, if it leaves some of them black. Null is all of
 * it: then the canvas has the shape of the picture.
 */
export function placeOnCanvas(
  canvas: PictureSize,
  { width, height, fill }: FittedPicture,
): (PictureSize & { readonly x: number; readonly y: number }) | null {
  if (fill === undefined) return null;
  const scale = Math.max(Math.round(Math.min(canvas.width / width, canvas.height / height) * fill), 1);
  const size = { width: Math.min(width * scale, canvas.width), height: Math.min(height * scale, canvas.height) };
  if (size.width === canvas.width && size.height === canvas.height) return null;
  return { ...size, x: Math.floor((canvas.width - size.width) / 2), y: Math.floor((canvas.height - size.height) / 2) };
}

/** How many pixels a picture can lose by rounding: half of one, and one for an even rest. See `fitInside`. */
const ROUNDED_OFF = 1.5;

/**
 * The size to draw the picture in before it is made as small as it is `shown`, or null if it can be drawn
 * in that size at once. On fewer pixels than the game has, whole rows of the game would be left out, and
 * lines that are one pixel thick with them.
 */
export function sizeToShrink(shown: PictureSize, { width, height }: PictureSize): PictureSize | null {
  if (width - shown.width <= ROUNDED_OFF && height - shown.height <= ROUNDED_OFF) return null;
  return { width: Math.ceil(width - ROUNDING), height: Math.ceil(height - ROUNDING) };
}

/** The part in the middle of the resolution that is on every screen, whatever its shape. */
export function alwaysShown({ width, height, aspect, cropLimit }: AspectRules): PictureSize {
  const part = aspect === 'forced' ? 1 : 1 - 2 * cropLimit;
  return { width: width * part, height: height * part };
}

/** Where the picture is in the box of its canvas: in the middle, and as large as it fits or as its `fill` says. */
export function placeInBox(
  box: PictureSize & { readonly left: number; readonly top: number },
  { width, height, fill = 1 }: FittedPicture,
): { left: number; top: number; scale: number } {
  const scale = Math.min(box.width / width, box.height / height) * fill;
  return {
    left: box.left + (box.width - width * scale) / 2,
    top: box.top + (box.height - height * scale) / 2,
    scale,
  };
}
