import type { PixelSource, TextureSource } from './types.ts';

export function isPixelSource(source: TextureSource): source is PixelSource {
  return 'data' in source;
}

/**
 * Multiplies red, green and blue with alpha. Textures are stored this way, because filtering
 * between the straight colors of a visible and an invisible pixel gives a fringe.
 */
export function premultiply(pixels: PixelSource['data']): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3]!;
    result[i] = Math.round((pixels[i]! * alpha) / 255);
    result[i + 1] = Math.round((pixels[i + 1]! * alpha) / 255);
    result[i + 2] = Math.round((pixels[i + 2]! * alpha) / 255);
    result[i + 3] = alpha;
  }
  return result;
}

/** The opposite, in place. */
export function unpremultiply(pixels: Uint8Array): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3]!;
    if (alpha === 0 || alpha === 255) continue;
    for (let channel = i; channel < i + 3; channel++) {
      pixels[channel] = Math.min(Math.round((pixels[channel]! * 255) / alpha), 255);
    }
  }
}
