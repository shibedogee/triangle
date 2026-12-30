import { WebGPURenderer, type RenderTexture } from 'pixi.js';
import { commonOptions, type PixiBackend } from '../pixiBackend.ts';
import { RendererUnavailableError } from '../types.ts';

/** WebGPU wants each row of a copied texture to start at a multiple of this many bytes. */
const ROW_ALIGNMENT = 256;

export async function createWebGpuBackend(
  canvas: HTMLCanvasElement,
  adapter: GPUAdapter,
  device: GPUDevice,
  antialias: boolean,
): Promise<PixiBackend> {
  // PixiJS would only log this, and then fail on every frame.
  if (canvas.getContext('webgpu') === null) {
    device.destroy();
    throw new RendererUnavailableError(
      "WebGPU can't draw on this canvas, because it was already used in another way.",
      'webgpu',
    );
  }
  const errors = new AbortController();
  device.addEventListener('uncapturederror', (event) => {
    console.error(`WebGPU error: ${event.error.message}`);
  }, { signal: errors.signal });
  const renderer = new WebGPURenderer();
  // With a device of our own, PixiJS doesn't try to replace it when it is lost.
  await renderer.init({ ...commonOptions(canvas, antialias), gpu: { adapter, device } });
  return new WebGpuBackend(renderer, device, errors);
}

class WebGpuBackend implements PixiBackend {
  readonly name = 'webgpu';
  readonly renderer: WebGPURenderer;
  readonly maxTextureSize: number;
  readonly targetFormat = 'rgba8unorm';
  readonly libraryGlsl = null;
  readonly lightingGlsl = null;
  readonly particlesGlsl = null;
  onLost: ((reason: string) => void) | null = null;
  readonly #device: GPUDevice;
  readonly #errors: AbortController;
  #lost = false;

  constructor(renderer: WebGPURenderer, device: GPUDevice, errors: AbortController) {
    this.#errors = errors;
    this.renderer = renderer;
    this.maxTextureSize = device.limits.maxTextureDimension2D;
    this.#device = device;
    void device.lost.then(({ message }) => {
      this.#lost = true;
      this.onLost?.(message);
    });
  }

  isLost(): boolean {
    return this.#lost;
  }

  /** WebGPU has them all. */
  supports(): boolean {
    return true;
  }

  /** The browser knows whether a bitmap is premultiplied, and converts it if not. */
  toUploadable(bitmap: ImageBitmap): ImageBitmap {
    return bitmap;
  }

  /** PixiJS reads textures back through a canvas, which gives blank pixels in some browsers. */
  async readPixels(texture: RenderTexture): Promise<Uint8Array<ArrayBuffer>> {
    const device = this.#device;
    const { pixelWidth: width, pixelHeight: height } = texture.source;
    const bytesPerRow = Math.ceil((width * 4) / ROW_ALIGNMENT) * ROW_ALIGNMENT;
    const buffer = device.createBuffer({
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture: this.renderer.texture.getGpuSource(texture.source) },
        { buffer, bytesPerRow },
        { width, height },
      );
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const rows = new Uint8Array(buffer.getMappedRange());
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        const row = y * bytesPerRow;
        data.set(rows.subarray(row, row + width * 4), y * width * 4);
      }
      return data;
    } finally {
      buffer.destroy();
    }
  }

  destroy(): void {
    // Firefox complains about buffers that go while it still draws the last frame, which nobody sees any more.
    this.#errors.abort();
    this.renderer.destroy();
    // When the device goes while the last frame is still drawn, Firefox can wait for that frame for good, and the page stands still.
    const device = this.#device;
    void device.queue.onSubmittedWorkDone().finally(() => device.destroy());
  }
}
