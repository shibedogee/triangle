import { RenderTexture } from 'pixi.js';
import type { PixelSize } from './drawScene.ts';
import type { Texture } from './types.ts';

/** A texture that the renderer draws on, and then draws. It can be larger than what is on it. */
export class CanvasTexture implements Texture {
  destroyed = false;
  readonly width: number;
  readonly height: number;
  /** What is drawn on it lies on whole pixels, so this only matters for effects. */
  readonly filter = 'linear';
  readonly pixi: RenderTexture;
  /** The last frame that used it. */
  lastUsed = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixi = RenderTexture.create({
      width,
      height,
      format: 'rgba8unorm',
      scaleMode: 'linear',
      // PixiJS would throw it away while it waits here.
      autoGarbageCollect: false,
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    // This frees the GPU memory, and what PixiJS keeps for drawing on it. `pixi.destroy` would also
    // do that, but warns about what was ever drawn with it, as in `SpriteTexture`.
    const { source } = this.pixi;
    source.emit('destroy', source);
    source.unload();
  }
}

/** Frames that a texture waits for its next use before it is thrown away. */
const PATIENCE = 300;

/** Lends textures to draw on, because making one takes much longer than using it again. */
export class TexturePool {
  readonly #free: CanvasTexture[] = [];
  readonly #textures: Set<unknown>;
  readonly #maxSize: number;
  #frame = 0;

  /** `textures` gets every texture that may be drawn. */
  constructor(textures: Set<unknown>, maxSize: number) {
    this.#textures = textures;
    this.#maxSize = maxSize;
  }

  /** A texture with at least this size. What is on it is left from its last use. */
  take({ width, height }: PixelSize): CanvasTexture {
    const wide = this.#roomFor(width);
    const high = this.#roomFor(height);
    const index = this.#free.findIndex((texture) => texture.width === wide && texture.height === high);
    const texture = index === -1 ? new CanvasTexture(wide, high) : this.#free.splice(index, 1)[0]!;
    this.#textures.add(texture);
    texture.lastUsed = this.#frame;
    return texture;
  }

  /** Give back what was taken as soon as it has been drawn. */
  give(texture: CanvasTexture): void {
    this.#free.push(texture);
  }

  /** Throws away what nobody has used for a while. Call it once per frame, with all given back. */
  endFrame(): void {
    this.#frame += 1;
    for (let i = this.#free.length - 1; i >= 0; i--) {
      if (this.#free[i]!.lastUsed < this.#frame - PATIENCE) this.#drop(this.#free.splice(i, 1)[0]!);
    }
  }

  destroy(): void {
    for (const texture of this.#free.splice(0)) this.#drop(texture);
  }

  #drop(texture: CanvasTexture): void {
    this.#textures.delete(texture);
    texture.destroy();
  }

  /** In steps, so that something that grows a bit doesn't need another texture in every frame. */
  #roomFor(size: number): number {
    const step = size <= 256 ? 64 : 256;
    return Math.min(Math.ceil(size / step) * step, this.#maxSize);
  }
}
