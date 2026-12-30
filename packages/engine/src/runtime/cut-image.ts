import type { PackedFile } from './files/project-file.ts';

/** The renderer wants the pixels as they are in the file. */
export const PLAIN: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
const UPSIDE_DOWN: ImageBitmapOptions = { ...PLAIN, imageOrientation: 'flipY' };

/**
 * Cuts a rectangle out of a picture, in a browser.
 *
 * It is turned upside down and back, which changes nothing. But Firefox up to 159 lets a rectangle share the pixels of the
 * whole picture, and WebGPU then gets the first ones of those instead. Turning makes pixels of its own.
 */
export async function cutImage(picture: ImageBitmap, area: NonNullable<PackedFile['area']>): Promise<ImageBitmap> {
  const turned = await createImageBitmap(picture, ...area, UPSIDE_DOWN);
  try {
    return await createImageBitmap(turned, UPSIDE_DOWN);
  } finally {
    turned.close();
  }
}
