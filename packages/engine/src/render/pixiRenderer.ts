import { RenderTexture } from 'pixi.js';
import { clampSize } from './canvasSize.ts';
import type { PixiBackend } from './pixiBackend.ts';
import { isPixelSource, type CapturedPixels } from './pixels.ts';
import { SpriteScene } from './spriteScene.ts';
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

/** How often PixiJS throws away what it no longer uses, such as old combinations of textures. */
const FRAMES_PER_CLEANUP = 1800;

/** Draws lists of sprites with PixiJS. Nothing outside this folder knows about PixiJS. */
export class PixiRenderer implements Renderer {
  readonly backend: RendererBackend;
  readonly canvas: HTMLCanvasElement;
  readonly stats: RenderStats = { drawCalls: 0, sprites: 0 };
  onLost: ((reason: string) => void) | null = null;
  readonly #backend: PixiBackend;
  readonly #textures = new Set<Texture>();
  readonly #scene = new SpriteScene(this.#textures);
  #state: 'ready' | 'lost' | 'destroyed' = 'ready';
  #frame = 0;

  constructor(canvas: HTMLCanvasElement, backend: PixiBackend) {
    this.canvas = canvas;
    this.backend = backend.name;
    this.#backend = backend;
    backend.onLost = (reason) => {
      if (this.#state !== 'ready') return;
      this.#state = 'lost';
      this.onLost?.(reason);
    };
  }

  createTexture(source: TextureSource, options: TextureOptions = {}): Texture {
    this.#checkNotDestroyed();
    this.#checkSource(source);
    const { filter = 'nearest' } = options;
    const texture = new SpriteTexture(source, filter, this.#backend, (released) => {
      this.#textures.delete(released);
      if (this.#state !== 'destroyed') this.#scene.dropBatches();
    });
    this.#textures.add(texture);
    return texture;
  }

  resize(width: number, height: number): void {
    if (this.#state === 'destroyed') return;
    const max = this.#backend.maxTextureSize;
    this.#backend.renderer.resize(clampSize(width, max), clampSize(height, max));
  }

  render(sprites: readonly SpriteDraw[], camera: CameraView, background: number): void {
    if (this.#state !== 'ready' || this.#backend.isLost()) return;
    this.#draw(sprites, camera, background);
  }

  async capture(
    sprites: readonly SpriteDraw[],
    camera: CameraView,
    background: number,
  ): Promise<CapturedPixels> {
    this.#checkNotDestroyed();
    if (this.#state === 'lost' || this.#backend.isLost()) {
      throw new Error("Can't capture a frame: the browser took the GPU away.");
    }
    const { width, height } = this.canvas;
    const target = RenderTexture.create({
      width,
      height,
      format: 'rgba8unorm',
    });
    try {
      this.#draw(sprites, camera, background, target);
      return { width, height, data: await this.#backend.readPixels(target) };
    } finally {
      target.destroy(true);
    }
  }

  destroy(): void {
    if (this.#state === 'destroyed') return;
    this.#state = 'destroyed';
    for (const texture of this.#textures) texture.destroy();
    this.#scene.destroy();
    this.#backend.destroy();
  }

  #draw(
    sprites: readonly SpriteDraw[],
    camera: CameraView,
    background: number,
    target?: RenderTexture,
  ): void {
    const { renderer } = this.#backend;
    const scene = this.#scene;
    scene.update(sprites, camera, this.canvas);
    renderer.render({
      container: scene.container,
      transform: scene.view,
      clear: true,
      clearColor: [
        ((background >> 16) & 0xff) / 255,
        ((background >> 8) & 0xff) / 255,
        (background & 0xff) / 255,
        1,
      ],
      ...(target && { target }),
    });
    this.stats.drawCalls = scene.drawCalls;
    this.stats.sprites = scene.spriteCount;
    if (++this.#frame % FRAMES_PER_CLEANUP === 0) renderer.gc.run();
  }

  #checkNotDestroyed(): void {
    if (this.#state === 'destroyed') throw new Error('This renderer was destroyed.');
  }

  #checkSource(source: TextureSource): void {
    const { width, height } = source;
    const size = `${width} × ${height}`;
    const max = this.#backend.maxTextureSize;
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
