import type { CapturedPixels } from './pixels.ts';
import type { SpriteBatcher } from './spriteBatcher.ts';
import type { RendererBackend, TextureFilter, TextureSource } from './types.ts';

/** What differs between WebGPU and WebGL2. `Handle` is a texture of that API. */
export interface GraphicsBackend<Handle> {
  readonly name: RendererBackend;
  /** Longest side of a texture or canvas, in pixels. */
  readonly maxTextureSize: number;
  /** Called when the GPU is gone, also after `destroy()`. */
  onLost: ((reason: string) => void) | null;
  /** The source is copied at once. Its size is already checked. */
  createTexture(source: TextureSource, filter: TextureFilter): Handle;
  destroyTexture(handle: Handle): void;
  /** Clears the canvas to `background` (0xRRGGBB) and draws the batches. */
  draw(sprites: SpriteBatcher<Handle>, background: number): void;
  /** Does the same into a texture of the canvas's size and reads it back. */
  capture(sprites: SpriteBatcher<Handle>, background: number): Promise<CapturedPixels>;
  destroy(): void;
}
