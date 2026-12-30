import { clampSize } from '../render/canvasSize.ts';
import type { PixelSize } from '../render/paintDevice.ts';
import { Painter } from '../render/painter.ts';
import { isPixelSource, unpremultiply } from '../render/pixels.ts';
import { bytesOf, type CapturedPicture, type Picture, type Quality, type Renderer, type RenderStats, type Texture, type TextureOptions, type TextureSource } from '../render/types.ts';
import { NativeDevice, NativeTexture } from './device.ts';
import { nativeWindow } from './screen.ts';

/** Draws pictures with the graphics of the runtime. */
export class NativeRenderer implements Renderer {
  readonly backend = 'webgpu';
  /** Only its size matters. */
  readonly canvas: HTMLCanvasElement;
  readonly stats: RenderStats;
  onLost: ((reason: string) => void) | null = null;
  readonly #textures = new Set<Texture>();
  readonly #device: NativeDevice;
  readonly #painter: Painter;
  #state: 'ready' | 'lost' | 'destroyed' = 'ready';

  constructor(canvas: HTMLCanvasElement, quality: Quality = {}) {
    this.canvas = canvas;
    this.#device = new NativeDevice(this.#textures, { width: canvas.width, height: canvas.height }, quality);
    this.#painter = new Painter(this.#device, this.#textures);
    this.stats = this.#painter.stats;
    this.#device.onLost = () => {
      if (this.#state !== 'ready') return;
      this.#state = 'lost';
      this.onLost?.('The graphics card doesn’t answer any more');
    };
  }

  createTexture(source: TextureSource, options: TextureOptions = {}): Texture {
    this.#checkSize(source);
    if (!isPixelSource(source) || source.data.length !== source.width * source.height * 4) throw new TypeError('An image needs its pixels here');
    return this.#keep(new NativeTexture(source, options, source.data, (texture) => this.#forget(texture)));
  }

  createTarget(width: number, height: number, { filter }: TextureOptions = {}): Texture {
    this.#checkSize({ width, height });
    if (!Number.isInteger(width) || !Number.isInteger(height)) {
      throw new RangeError(`A texture for a camera needs whole pixels, and this one is ${width} × ${height}.`);
    }
    return this.#keep(
      new NativeTexture({ width, height }, filter === undefined ? {} : { filter }, null, (texture) => {
        if (this.#state !== 'destroyed') this.#painter.forgetTarget(texture);
        this.#forget(texture);
      }, this.#device.isFine),
    );
  }

  #keep(texture: NativeTexture): NativeTexture {
    this.#textures.add(texture);
    return texture;
  }

  get textureBytes(): number {
    return bytesOf(this.#textures);
  }

  #forget(texture: NativeTexture): void {
    this.#textures.delete(texture);
  }

  supports(): boolean {
    return false;
  }

  resize(width: number, height: number): void {
    const { canvas } = this;
    const max = this.#device.maxTextureSize;
    canvas.width = clampSize(width, max);
    canvas.height = clampSize(height, max);
    const { width: wide, height: high } = nativeWindow;
    // The picture is in the middle of the window, as `object-fit` has it in a browser.
    const x = Math.max(Math.floor((wide - canvas.width) / 2), 0);
    const y = Math.max(Math.floor((high - canvas.height) / 2), 0);
    this.#device.window = { width: wide, height: high, area: { x, y, width: canvas.width, height: canvas.height } };
  }

  render(picture: Picture): void {
    if (this.#state === 'ready') this.#painter.paint(picture, this.canvas, null, false);
  }

  async capture(
    picture: Picture,
    options: { readonly width?: number; readonly height?: number; readonly transparent?: boolean } = {},
  ): Promise<CapturedPicture> {
    if (this.#state !== 'ready') throw new Error('Can’t take a picture: the graphics card doesn’t answer any more.');
    const { transparent = false } = options;
    const max = this.#device.maxTextureSize;
    const shown = picture.area ?? this.canvas;
    const width = clampSize(options.width ?? shown.width, max);
    const height = clampSize(options.height ?? shown.height, max);
    const target = new NativeTexture({ width, height }, {}, null, undefined, this.#device.isFine);
    try {
      this.#painter.paint({ ...picture, area: null, textures: [] }, { width, height }, target, transparent);
      const data = new Uint8Array(width * height * 4);
      if (nativeReadTexture(target.id, width, height, data) === 0) throw new Error('The graphics card didn’t give the picture back.');
      if (transparent) unpremultiply(data);
      return { width, height, data };
    } finally {
      target.destroy();
    }
  }

  destroy(): void {
    if (this.#state === 'destroyed') return;
    this.#state = 'destroyed';
    for (const texture of this.#textures) texture.destroy();
    this.#painter.destroy();
  }

  #checkSize({ width, height }: PixelSize): void {
    const max = this.#device.maxTextureSize;
    if (!(width >= 1 && height >= 1)) throw new RangeError(`An image needs at least one pixel, and this one is ${width} × ${height}.`);
    if (width > max || height > max) {
      throw new RangeError(`This image is ${width} × ${height} pixels, and this device can use at most ${max} pixels per side.`);
    }
  }
}
