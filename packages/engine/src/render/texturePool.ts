import type { DrawnTexture, PaintDevice, PixelSize } from './paintDevice.ts';

/** Frames that a texture waits for its next use before it is thrown away. */
const PATIENCE = 300;

/** Lends textures to draw on, because making one takes much longer than using it again. */
export class TexturePool {
  readonly #free: DrawnTexture[] = [];
  readonly #textures: Set<unknown>;
  readonly #device: PaintDevice;
  #frame = 0;

  /** `textures` gets every texture that may be drawn. */
  constructor(textures: Set<unknown>, device: PaintDevice) {
    this.#textures = textures;
    this.#device = device;
  }

  /** A texture with at least this size. What is on it is left from its last use. */
  take({ width, height }: PixelSize): DrawnTexture {
    const wide = this.#roomFor(width);
    const high = this.#roomFor(height);
    const index = this.#free.findIndex((texture) => texture.width === wide && texture.height === high);
    const texture = index === -1 ? this.#device.createDrawnTexture(wide, high) : this.#free.splice(index, 1)[0]!;
    this.#textures.add(texture);
    texture.lastUsed = this.#frame;
    return texture;
  }

  /** Give back what was taken as soon as it has been drawn. */
  give(texture: DrawnTexture): void {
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

  #drop(texture: DrawnTexture): void {
    this.#textures.delete(texture);
    texture.destroy();
  }

  /** In steps, so that something that grows a bit doesn't need another texture in every frame. */
  #roomFor(size: number): number {
    const step = size <= 256 ? 64 : 256;
    return Math.min(Math.ceil(size / step) * step, this.#device.maxTextureSize);
  }
}
