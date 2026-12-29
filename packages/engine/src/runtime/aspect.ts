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

/** The part in the middle of the resolution that is on every screen, whatever its shape. */
export function alwaysShown({ width, height, aspect, cropLimit }: AspectRules): PictureSize {
  const part = aspect === 'forced' ? 1 : 1 - 2 * cropLimit;
  return { width: width * part, height: height * part };
}

/** Where the picture is in the box of its canvas: in the middle, and as large as it fits. */
export function placeInBox(
  box: PictureSize & { readonly left: number; readonly top: number },
  { width, height }: PictureSize,
): { left: number; top: number; scale: number } {
  const scale = Math.min(box.width / width, box.height / height);
  return {
    left: box.left + (box.width - width * scale) / 2,
    top: box.top + (box.height - height * scale) / 2,
    scale,
  };
}
