import type { Texture, TextureFilter } from './types.ts';

/** The texture of both backends. `Handle` is what the backend needs to draw it. */
export class SpriteTexture<Handle> implements Texture {
  destroyed = false;
  readonly width: number;
  readonly height: number;
  readonly filter: TextureFilter;
  readonly handle: Handle;
  readonly #release: (texture: SpriteTexture<Handle>) => void;

  constructor(
    width: number,
    height: number,
    filter: TextureFilter,
    handle: Handle,
    release: (texture: SpriteTexture<Handle>) => void,
  ) {
    this.width = width;
    this.height = height;
    this.filter = filter;
    this.handle = handle;
    this.#release = release;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.#release(this);
  }
}
