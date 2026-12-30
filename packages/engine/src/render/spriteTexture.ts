import { BufferImageSource, ImageSource, Texture as PixiTexture } from 'pixi.js';
import type { PixiBackend } from './pixiBackend.ts';
import { isPixelSource, premultiply } from './pixels.ts';
import type { Texture, TextureOptions, TextureFilter, TextureSource, TextureWrap } from './types.ts';

/** An image on the GPU, as a PixiJS texture. */
export class SpriteTexture implements Texture {
  destroyed = false;
  readonly width: number;
  readonly height: number;
  readonly filter: TextureFilter;
  readonly wrap: TextureWrap;
  readonly pixi: PixiTexture;
  readonly #release: (texture: SpriteTexture) => void;

  constructor(
    source: TextureSource,
    { filter = 'nearest', wrap = 'clamp' }: TextureOptions,
    backend: PixiBackend,
    release: (texture: SpriteTexture) => void,
  ) {
    this.width = source.width;
    this.height = source.height;
    this.filter = filter;
    this.wrap = wrap;
    this.#release = release;

    const options = {
      width: source.width,
      height: source.height,
      format: 'rgba8unorm',
      scaleMode: filter,
      addressMode: wrap === 'repeat' ? 'repeat' : 'clamp-to-edge',
    } as const;
    const pixiSource = isPixelSource(source)
      ? new BufferImageSource({
          ...options,
          resource: premultiply(source.data),
          alphaMode: 'premultiplied-alpha',
        })
      : new ImageSource({
          ...options,
          resource: backend.toUploadable(source),
          alphaMode: 'premultiply-alpha-on-upload',
        });
    // The game decides how long a texture lives. PixiJS would throw away what wasn't drawn for a minute, and
    // the pixels are gone by then. `ImageSource` ignores this as an option, so it has to be set here.
    pixiSource.autoGarbageCollect = false;
    this.pixi = new PixiTexture({ source: pixiSource });
    // The caller may close the bitmap or change the pixels after this, so they can't wait for the
    // first frame that shows them.
    if (!backend.isLost()) backend.renderer.texture.initSource(pixiSource);
    // PixiJS keeps the pixels, to upload them again if the GPU comes back after it was lost.
    pixiSource.uploadMethodId = 'unknown';
    pixiSource.resource = null!;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    // This frees the GPU memory. `destroy` would also do that, but PixiJS then warns about every
    // texture that was ever drawn, because its cache of bind groups still knows it.
    this.pixi.source.unload();
    this.#release(this);
  }
}
