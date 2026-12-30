import type { Frame, TextureWrap } from './types.ts';

/** Where a frame is in its texture, from 0 to 1. */
export interface FrameUvs {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  /** The centers of the outermost pixels. Filtering anywhere between them stays in the frame. */
  readonly minU: number;
  readonly minV: number;
  readonly maxU: number;
  readonly maxV: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/** Textures that repeat go on with their other side, so a smooth one that fills a wall has no seams. */
export function frameUvs(texture: Size & { readonly wrap?: TextureWrap }, frame: Frame | null): FrameUvs {
  const { x, y, width, height } = frame ?? { x: 0, y: 0, ...sizeOf(texture) };
  // A frame narrower than a pixel has its only sample point in its middle.
  const repeats = texture.wrap === 'repeat';
  const insetX = repeats && width === texture.width ? 0 : Math.min(0.5, width / 2);
  const insetY = repeats && height === texture.height ? 0 : Math.min(0.5, height / 2);
  return {
    left: x / texture.width,
    top: y / texture.height,
    right: (x + width) / texture.width,
    bottom: (y + height) / texture.height,
    minU: (x + insetX) / texture.width,
    minV: (y + insetY) / texture.height,
    maxU: (x + width - insetX) / texture.width,
    maxV: (y + height - insetY) / texture.height,
  };
}

function sizeOf({ width, height }: Size): Size {
  return { width, height };
}
