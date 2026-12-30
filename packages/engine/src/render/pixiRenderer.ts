import { RenderTexture } from 'pixi.js';
import { clampSize } from './canvasSize.ts';
import type { WithPixi } from './effects/effectProgram.ts';
import type { PixelSize } from './paintDevice.ts';
import { Painter } from './painter.ts';
import type { PixiBackend } from './pixiBackend.ts';
import { PixiDevice } from './pixiDevice.ts';
import { isPixelSource, unpremultiply } from './pixels.ts';
import { SpriteTexture } from './spriteTexture.ts';
import { type TargetKind, TargetTexture } from './targetTexture.ts';
import type {
  CapturedPicture,
  GraphicsFeature,
  Picture,
  Quality,
  Renderer,
  RendererBackend,
  RenderStats,
  Texture,
  TextureOptions,
  TextureSource,
} from './types.ts';

/** How often PixiJS throws away what it no longer uses, such as old combinations of textures. */
const FRAMES_PER_CLEANUP = 1800;

/** Draws pictures with PixiJS. Nothing outside this folder knows about PixiJS. */
export class PixiRenderer implements Renderer {
  readonly backend: RendererBackend;
  readonly canvas: HTMLCanvasElement;
  readonly stats: RenderStats;
  onLost: ((reason: string) => void) | null = null;
  readonly #backend: PixiBackend;
  /** Those that the game made, and the ones that the painter uses. */
  readonly #textures = new Set<Texture>();
  readonly #painter: Painter;
  readonly #kind: TargetKind;
  #state: 'ready' | 'lost' | 'destroyed' = 'ready';
  #frame = 0;

  constructor(canvas: HTMLCanvasElement, backend: PixiBackend, quality: Quality = {}) {
    this.canvas = canvas;
    this.backend = backend.name;
    this.#backend = backend;
    this.#kind = { format: backend.targetFormat, antialias: quality.antialias ?? false };
    this.#painter = new Painter(new PixiDevice(backend, this.#textures, quality), this.#textures);
    this.stats = this.#painter.stats;
    backend.onLost = (reason) => {
      if (this.#state !== 'ready') return;
      this.#state = 'lost';
      this.onLost?.(reason);
    };
  }

  createTexture(source: TextureSource, options: TextureOptions = {}): Texture {
    this.#checkNotDestroyed();
    this.#checkSize(source);
    const { width, height } = source;
    const bytes = width * height * 4;
    if (isPixelSource(source) && source.data.length !== bytes) {
      throw new RangeError(
        `An image of ${width} × ${height} pixels needs ${bytes} bytes, but it has ${source.data.length}.`,
      );
    }
    const texture = new SpriteTexture(source, options, this.#backend, (released) => this.#forget(released));
    this.#textures.add(texture);
    return texture;
  }

  createTarget(width: number, height: number, options: TextureOptions = {}): Texture {
    this.#checkNotDestroyed();
    this.#checkSize({ width, height });
    if (!Number.isInteger(width) || !Number.isInteger(height)) {
      throw new RangeError(`A texture for a camera needs whole pixels, and this one is ${width} × ${height}.`);
    }
    const texture = new TargetTexture(width, height, options.filter ?? 'nearest', this.#kind, (released) => {
      if (this.#state !== 'destroyed') this.#painter.forgetTarget(released);
      this.#forget(released);
    });
    this.#textures.add(texture);
    return texture;
  }

  get textureBytes(): number {
    let bytes = 0;
    for (const { width, height } of this.#textures) bytes += width * height * 4;
    return bytes;
  }

  #forget(texture: Texture): void {
    this.#textures.delete(texture);
    if (this.#state !== 'destroyed') this.#painter.dropBatches();
  }

  resize(width: number, height: number): void {
    if (this.#state === 'destroyed') return;
    const max = this.#backend.maxTextureSize;
    this.#backend.renderer.resize(clampSize(width, max), clampSize(height, max));
  }

  supports(feature: GraphicsFeature): boolean {
    return this.#backend.supports(feature);
  }

  render(picture: Picture): void {
    if (this.#state !== 'ready' || this.#backend.isLost()) return;
    this.#draw(picture, this.canvas, null, false);
  }

  async capture(
    picture: Picture,
    options: { readonly width?: number; readonly height?: number; readonly transparent?: boolean } = {},
  ): Promise<CapturedPicture> {
    this.#checkNotDestroyed();
    if (this.#state === 'lost' || this.#backend.isLost()) {
      throw new Error("Can't capture a frame: the browser took the GPU away.");
    }
    const { transparent = false } = options;
    const max = this.#backend.maxTextureSize;
    const shown = picture.area ?? this.canvas;
    const width = clampSize(options.width ?? shown.width, max);
    const height = clampSize(options.height ?? shown.height, max);
    const target = RenderTexture.create({ width, height, ...this.#kind });
    try {
      this.#draw({ ...picture, area: null, textures: [] }, { width, height }, { width, height, pixi: target, destroy: () => {} }, transparent);
      const data = await this.#backend.readPixels(target);
      if (transparent) unpremultiply(data);
      return { width, height, data };
    } finally {
      target.destroy(true);
    }
  }

  destroy(): void {
    if (this.#state === 'destroyed') return;
    this.#state = 'destroyed';
    for (const texture of this.#textures) texture.destroy();
    this.#painter.destroy();
    this.#backend.destroy();
  }

  #draw(picture: Picture, size: PixelSize, target: (Texture & WithPixi) | null, transparent: boolean): void {
    this.#painter.paint(picture, size, target, transparent);
    if (++this.#frame % FRAMES_PER_CLEANUP === 0) this.#backend.renderer.gc.run();
  }

  #checkNotDestroyed(): void {
    if (this.#state === 'destroyed') throw new Error('This renderer was destroyed.');
  }

  #checkSize({ width, height }: PixelSize): void {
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
  }
}
