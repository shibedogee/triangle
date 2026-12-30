import { RenderTexture } from 'pixi.js';
import type { DrawnTexture } from './paintDevice.ts';
import type { PixiBackend } from './pixiBackend.ts';
import type { TextureFilter } from './types.ts';

/** What a texture is made of. */
export interface TargetKind {
  readonly format: PixiBackend['targetFormat'];
  readonly antialias: boolean;
}

/** A texture that PixiJS draws on, and then draws. */
export class CanvasTexture implements DrawnTexture {
  destroyed = false;
  readonly width: number;
  readonly height: number;
  readonly filter: TextureFilter;
  readonly pixi: RenderTexture;
  lastUsed = 0;

  /** What the renderer draws on for itself lies on whole pixels, so there the filter only matters for effects. */
  constructor(width: number, height: number, kind: TargetKind, filter: TextureFilter = 'linear') {
    this.width = width;
    this.height = height;
    this.filter = filter;
    this.pixi = RenderTexture.create({
      width,
      height,
      ...kind,
      scaleMode: filter,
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

/** A texture of the game that cameras draw on. */
export class TargetTexture extends CanvasTexture {
  readonly #release: (texture: TargetTexture) => void;

  constructor(width: number, height: number, filter: TextureFilter, kind: TargetKind, release: (texture: TargetTexture) => void) {
    super(width, height, kind, filter);
    this.#release = release;
  }

  override destroy(): void {
    if (this.destroyed) return;
    super.destroy();
    this.#release(this);
  }
}
