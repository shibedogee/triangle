/** Which part of an image is shown on the card of a project. */

/** The shape of the pictures on the cards. */
export const RATIO = 16 / 9;
/** How much closer than filling the frame one can look. */
const CLOSEST = 8;

export interface Crop {
  readonly image: { readonly width: number; readonly height: number };
  /** The left upper corner of the part, and its width, in pixels of the image. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

/** From one side of the part to the other. Where the image is smaller than the part, it is in the middle of it. */
const inside = (start: number, part: number, whole: number): number => (part >= whole ? (whole - part) / 2 : Math.min(Math.max(start, 0), whole - part));

function limited({ image, x, y, width }: Crop): Crop {
  return { image, width, x: inside(x, width, image.width), y: inside(y, width / RATIO, image.height) };
}

/** Fills the frame with the middle of the image. */
export function cropOf(width: number, height: number): Crop {
  const part = Math.min(width, height * RATIO);
  return limited({ image: { width, height }, x: (width - part) / 2, y: (height - part / RATIO) / 2, width: part });
}

export const partOf = ({ x, y, width }: Crop): { x: number; y: number; width: number; height: number } => ({ x, y, width, height: width / RATIO });

export const moved = (crop: Crop, dx: number, dy: number): Crop => limited({ ...crop, x: crop.x + dx, y: crop.y + dy });

/** `atX` and `atY` say which place of the frame stays where it is, from 0 to 1. */
export function zoomed(crop: Crop, factor: number, atX = 0.5, atY = 0.5): Crop {
  const { image } = crop;
  const { width: full } = cropOf(image.width, image.height);
  const width = Math.min(Math.max(crop.width / factor, full / CLOSEST), Math.max(image.width, image.height * RATIO));
  const less = crop.width - width;
  return limited({ image, width, x: crop.x + less * atX, y: crop.y + (less / RATIO) * atY });
}

/** How much closer the part is than what fills the frame. */
export const zoomOf = ({ image, width }: Crop): number => cropOf(image.width, image.height).width / width;
/** The zoom at which all of the image is there, and the closest one. */
export const zoomsOf = ({ image }: Crop): readonly [least: number, most: number] => [cropOf(image.width, image.height).width / Math.max(image.width, image.height * RATIO), CLOSEST];
