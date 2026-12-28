import type { Vec2 } from '../math.ts';
import type { Frame, Texture } from '../render/types.ts';

/** The image that a node shows, at the node's place. */
export class Sprite {
  texture: Texture;
  /** The part of the texture to show, in pixels, or null for all of it. */
  frame: Frame | null = null;
  /** The point of the image that sits at the node, 0 to 1. (0.5, 0.5) is the center. */
  readonly anchor: Vec2 = { x: 0.5, y: 0.5 };
  flipX = false;
  flipY = false;
  /** 0xRRGGBB, multiplied with the image. White leaves it as it is. */
  tint = 0xffffff;
  /** 0 is invisible, 1 is solid. It doesn't pass on to the nodes below. */
  alpha = 1;

  readonly #pixelsPerMeter: number;
  #width: number | null = null;
  #height: number | null = null;

  constructor(texture: Texture, pixelsPerMeter: number) {
    this.texture = texture;
    this.#pixelsPerMeter = pixelsPerMeter;
  }

  /**
   * Meters, before the scale of the node. Until it is set, it comes from the pixels of the frame
   * or texture and the project's `pixelsPerMeter`, and changes along with them.
   */
  get width(): number {
    return this.#width ?? (this.frame ?? this.texture).width / this.#pixelsPerMeter;
  }

  set width(width: number) {
    this.#width = width;
  }

  /** Like `width`. */
  get height(): number {
    return this.#height ?? (this.frame ?? this.texture).height / this.#pixelsPerMeter;
  }

  set height(height: number) {
    this.#height = height;
  }
}
