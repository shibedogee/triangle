import type { Frame, Texture, TextureSource } from '../render/types.ts';
import { type Area, findAreas, type Mask, readMask } from './silhouette.ts';
import type { TextCanvas } from './text-block.ts';

/** A shadow doesn't need more of an image than this, and it is looked at while the game runs. */
export const MOST_PIXELS = 2 ** 18;

/**
 * What can be seen of the images that need it. An image can't be read any more once it is on the graphics
 * card, so one that nobody asked for while it was loading is loaded again.
 */
export class Silhouettes {
  readonly #load: (texture: Texture) => Promise<TextureSource> | null;
  readonly #createCanvas: () => TextCanvas;
  /** Null for images that are solid everywhere. */
  readonly #masks = new WeakMap<Texture, Mask | null>();
  readonly #waiting = new WeakMap<Texture, Promise<void>>();
  /** By the part of the image. */
  readonly #areas = new WeakMap<Texture, Map<string, readonly Area[]>>();

  /** `load` returns null for a texture that comes from no file. */
  constructor(load: (texture: Texture) => Promise<TextureSource> | null, createCanvas: () => TextCanvas) {
    this.#load = load;
    this.#createCanvas = createCanvas;
  }

  /** Looks at an image that is there. */
  read(texture: Texture, image: TextureSource): void {
    this.#masks.set(texture, readMask(image, this.#createCanvas()));
  }

  /** Done once `maskOf` knows the texture. */
  find(texture: Texture): Promise<void> {
    if (this.#masks.has(texture)) return Promise.resolve();
    let promise = this.#waiting.get(texture);
    if (promise === undefined) {
      const image = this.#load(texture);
      const forget = (): void => void this.#masks.set(texture, null);
      promise = image === null ? Promise.resolve(forget()) : image.then((source) => {
        this.read(texture, source);
        if ('close' in source) source.close();
        // Its picture was there before, so this is no reason to stop the game.
      }).catch(forget);
      this.#waiting.set(texture, promise);
    }
    return promise;
  }

  /** Null for a texture that is solid everywhere or that a script made, and undefined until that is known. */
  maskOf(texture: Texture): Mask | null | undefined {
    if (!this.#masks.has(texture)) void this.find(texture);
    return this.#masks.get(texture);
  }

  /** Where there is something to see in a part of an image, whose width and height are 1. */
  areasOf(texture: Texture, frame: Frame | null): readonly Area[] {
    const mask = this.maskOf(texture);
    if (mask === undefined) return [];
    let known = this.#areas.get(texture);
    if (known === undefined) this.#areas.set(texture, (known = new Map()));
    const key = frame === null ? '' : `${frame.x} ${frame.y} ${frame.width} ${frame.height}`;
    let areas = known.get(key);
    if (areas === undefined) {
      const whole = { texture, frame, width: 1, height: 1, anchorX: 0, anchorY: 0, flipX: false, flipY: false };
      known.set(key, (areas = findAreas([whole], () => mask, MOST_PIXELS)));
    }
    return areas;
  }
}
