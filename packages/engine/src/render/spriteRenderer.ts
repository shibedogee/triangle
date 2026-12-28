import { setCanvasSize } from './canvasSize.ts';
import type { GraphicsBackend } from './graphicsBackend.ts';
import { isPixelSource, type CapturedPixels } from './pixels.ts';
import { SpriteBatcher } from './spriteBatcher.ts';
import { SpriteTexture } from './spriteTexture.ts';
import type {
  CameraView,
  Renderer,
  RendererBackend,
  RenderStats,
  SpriteDraw,
  Texture,
  TextureOptions,
  TextureSource,
} from './types.ts';

/** The part of a renderer that is the same for both graphics APIs. */
export class SpriteRenderer<Handle> implements Renderer {
  readonly backend: RendererBackend;
  readonly canvas: HTMLCanvasElement;
  readonly stats: RenderStats = { drawCalls: 0, sprites: 0 };
  onLost: ((reason: string) => void) | null = null;
  readonly #graphics: GraphicsBackend<Handle>;
  readonly #batcher = new SpriteBatcher<Handle>();
  readonly #textures = new Set<Texture>();
  #state: 'ready' | 'lost' | 'destroyed' = 'ready';

  constructor(canvas: HTMLCanvasElement, graphics: GraphicsBackend<Handle>) {
    this.canvas = canvas;
    this.backend = graphics.name;
    this.#graphics = graphics;
    graphics.onLost = (reason) => {
      if (this.#state !== 'ready') return;
      this.#state = 'lost';
      this.onLost?.(reason);
    };
  }

  createTexture(source: TextureSource, options: TextureOptions = {}): Texture {
    this.#checkNotDestroyed();
    this.#checkSource(source);
    const { filter = 'nearest' } = options;
    const handle = this.#graphics.createTexture(source, filter);
    const texture = new SpriteTexture(source.width, source.height, filter, handle, (released) => {
      this.#textures.delete(released);
      this.#graphics.destroyTexture(released.handle);
    });
    this.#textures.add(texture);
    return texture;
  }

  resize(width: number, height: number): void {
    setCanvasSize(this.canvas, width, height, this.#graphics.maxTextureSize);
  }

  render(sprites: readonly SpriteDraw[], camera: CameraView, background: number): void {
    if (this.#state !== 'ready') return;
    this.#prepare(sprites, camera);
    this.#graphics.draw(this.#batcher, background);
  }

  async capture(
    sprites: readonly SpriteDraw[],
    camera: CameraView,
    background: number,
  ): Promise<CapturedPixels> {
    this.#checkNotDestroyed();
    if (this.#state === 'lost') {
      throw new Error("Can't capture a frame: the browser took the GPU away.");
    }
    this.#prepare(sprites, camera);
    return this.#graphics.capture(this.#batcher, background);
  }

  destroy(): void {
    if (this.#state === 'destroyed') return;
    this.#state = 'destroyed';
    for (const texture of this.#textures) texture.destroy();
    this.#graphics.destroy();
  }

  #prepare(sprites: readonly SpriteDraw[], camera: CameraView): void {
    const batcher = this.#batcher;
    batcher.build(sprites, camera, this.canvas);
    for (let i = 0; i < batcher.batchCount; i++) {
      if (!this.#textures.has(batcher.batches[i]!.texture)) {
        throw new Error('A sprite uses a texture that was made by another renderer.');
      }
    }
    this.stats.drawCalls = batcher.batchCount;
    this.stats.sprites = batcher.spriteCount;
  }

  #checkNotDestroyed(): void {
    if (this.#state === 'destroyed') throw new Error('This renderer was destroyed.');
  }

  #checkSource(source: TextureSource): void {
    const { width, height } = source;
    const size = `${width} × ${height}`;
    const max = this.#graphics.maxTextureSize;
    if (!(width >= 1 && height >= 1)) {
      throw new RangeError(`An image needs at least one pixel, and this one is ${size}.`);
    }
    if (width > max || height > max) {
      throw new RangeError(
        `This image is ${size} pixels, and this device can use at most ${max} pixels per side.`,
      );
    }
    const bytes = width * height * 4;
    if (isPixelSource(source) && source.data.length !== bytes) {
      throw new RangeError(
        `An image of ${size} pixels needs ${bytes} bytes, but it has ${source.data.length}.`,
      );
    }
  }
}
