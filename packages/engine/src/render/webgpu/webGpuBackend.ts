import { setCanvasSize } from '../canvasSize.ts';
import type { GraphicsBackend } from '../graphicsBackend.ts';
import { INSTANCE_ATTRIBUTES, INSTANCE_BYTES, INSTANCE_WORDS } from '../instanceLayout.ts';
import { isPixelSource, premultiply, type CapturedPixels } from '../pixels.ts';
import { SPRITE_WGSL } from '../shaders/sprite.wgsl.ts';
import type { SpriteBatcher } from '../spriteBatcher.ts';
import { RendererUnavailableError, type TextureFilter, type TextureSource } from '../types.ts';

/** WebGPU wants the rows of a copied texture to start at multiples of this. */
const ROW_ALIGNMENT = 256;

const INITIAL_SPRITES = 1024;

export interface WebGpuTexture {
  readonly texture: GPUTexture;
  readonly bindGroup: GPUBindGroup;
}

export async function createWebGpuBackend(
  canvas: HTMLCanvasElement,
  device: GPUDevice,
): Promise<GraphicsBackend<WebGpuTexture>> {
  device.addEventListener('uncapturederror', (event) => {
    console.error(`WebGPU error: ${event.error.message}`);
  });
  const format = navigator.gpu.getPreferredCanvasFormat();
  const pipeline = await createPipeline(device, format);
  const context = canvas.getContext('webgpu');
  if (context === null) {
    device.destroy();
    throw new RendererUnavailableError(
      'WebGPU needs a canvas of its own, and this one is already used in another way.',
    );
  }
  // An empty or too large canvas can't be configured.
  setCanvasSize(canvas, canvas.width, canvas.height, device.limits.maxTextureDimension2D);
  context.configure({ device, format, alphaMode: 'opaque' });
  return new WebGpuBackend(context, device, format, pipeline);
}

function createPipeline(device: GPUDevice, format: GPUTextureFormat): Promise<GPURenderPipeline> {
  const module = device.createShaderModule({ code: SPRITE_WGSL });
  const attributes = INSTANCE_ATTRIBUTES.map((attribute, shaderLocation) => ({
    ...attribute,
    shaderLocation,
  }));
  const premultipliedOver: GPUBlendComponent = {
    srcFactor: 'one',
    dstFactor: 'one-minus-src-alpha',
  };
  return device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: {
      module,
      buffers: [{ arrayStride: INSTANCE_BYTES, stepMode: 'instance', attributes }],
    },
    primitive: { topology: 'triangle-strip' },
    fragment: {
      module,
      targets: [{ format, blend: { color: premultipliedOver, alpha: premultipliedOver } }],
    },
  });
}

class WebGpuBackend implements GraphicsBackend<WebGpuTexture> {
  readonly name = 'webgpu';
  readonly maxTextureSize: number;
  onLost: ((reason: string) => void) | null = null;
  readonly #context: GPUCanvasContext;
  readonly #device: GPUDevice;
  readonly #format: GPUTextureFormat;
  readonly #pipeline: GPURenderPipeline;
  readonly #samplers: Record<TextureFilter, GPUSampler>;
  #instances: GPUBuffer;

  constructor(
    context: GPUCanvasContext,
    device: GPUDevice,
    format: GPUTextureFormat,
    pipeline: GPURenderPipeline,
  ) {
    this.maxTextureSize = device.limits.maxTextureDimension2D;
    this.#context = context;
    this.#device = device;
    this.#format = format;
    this.#pipeline = pipeline;
    this.#samplers = {
      nearest: device.createSampler({ magFilter: 'nearest', minFilter: 'nearest' }),
      linear: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    };
    this.#instances = this.#createInstanceBuffer(INITIAL_SPRITES * INSTANCE_BYTES);
    void device.lost.then(({ message }) => this.onLost?.(message));
  }

  createTexture(source: TextureSource, filter: TextureFilter): WebGpuTexture {
    const device = this.#device;
    const size = { width: source.width, height: source.height };
    const texture = device.createTexture({
      size,
      format: 'rgba8unorm',
      // Copying an ImageBitmap is done by drawing, so it needs RENDER_ATTACHMENT.
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    if (isPixelSource(source)) {
      const layout = { bytesPerRow: size.width * 4 };
      device.queue.writeTexture({ texture }, premultiply(source.data), layout, size);
    } else {
      // The browser knows whether the bitmap is premultiplied already, and converts it if not.
      const target = { texture, premultipliedAlpha: true };
      device.queue.copyExternalImageToTexture({ source }, target, size);
    }
    const bindGroup = device.createBindGroup({
      layout: this.#pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: texture.createView() },
        { binding: 1, resource: this.#samplers[filter] },
      ],
    });
    return { texture, bindGroup };
  }

  destroyTexture({ texture }: WebGpuTexture): void {
    texture.destroy();
  }

  draw(sprites: SpriteBatcher<WebGpuTexture>, background: number): void {
    const encoder = this.#device.createCommandEncoder();
    this.#encodePass(encoder, this.#context.getCurrentTexture(), sprites, background);
    this.#device.queue.submit([encoder.finish()]);
  }

  async capture(
    sprites: SpriteBatcher<WebGpuTexture>,
    background: number,
  ): Promise<CapturedPixels> {
    const device = this.#device;
    const { width, height } = this.#context.canvas;
    const texture = device.createTexture({
      size: { width, height },
      format: this.#format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const bytesPerRow = Math.ceil((width * 4) / ROW_ALIGNMENT) * ROW_ALIGNMENT;
    const buffer = device.createBuffer({
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
      const encoder = device.createCommandEncoder();
      this.#encodePass(encoder, texture, sprites, background);
      encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, { width, height });
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const rows = new Uint8Array(buffer.getMappedRange());
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        const row = y * bytesPerRow;
        data.set(rows.subarray(row, row + width * 4), y * width * 4);
      }
      if (this.#format === 'bgra8unorm') swapRedAndBlue(data);
      return { width, height, data };
    } finally {
      texture.destroy();
      buffer.destroy();
    }
  }

  destroy(): void {
    this.#context.unconfigure();
    // Frees everything that was made with it.
    this.#device.destroy();
  }

  #encodePass(
    encoder: GPUCommandEncoder,
    target: GPUTexture,
    sprites: SpriteBatcher<WebGpuTexture>,
    background: number,
  ): void {
    this.#uploadInstances(sprites);
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: target.createView(),
          clearValue: [
            ((background >> 16) & 0xff) / 255,
            ((background >> 8) & 0xff) / 255,
            (background & 0xff) / 255,
            1,
          ],
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(this.#pipeline);
    pass.setVertexBuffer(0, this.#instances);
    for (let i = 0; i < sprites.batchCount; i++) {
      const { texture, first, count } = sprites.batches[i]!;
      pass.setBindGroup(0, texture.handle.bindGroup);
      pass.draw(4, count, 0, first);
    }
    pass.end();
  }

  #uploadInstances(sprites: SpriteBatcher<WebGpuTexture>): void {
    const bytes = sprites.spriteCount * INSTANCE_BYTES;
    if (bytes > this.#instances.size) {
      const size = Math.max(bytes, this.#instances.size * 2);
      this.#instances.destroy();
      this.#instances = this.#createInstanceBuffer(size);
    }
    const words = sprites.spriteCount * INSTANCE_WORDS;
    this.#device.queue.writeBuffer(this.#instances, 0, sprites.instances, 0, words);
  }

  #createInstanceBuffer(size: number): GPUBuffer {
    const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;
    return this.#device.createBuffer({ size, usage });
  }
}

function swapRedAndBlue(data: Uint8Array): void {
  for (let i = 0; i < data.length; i += 4) {
    const blue = data[i]!;
    data[i] = data[i + 2]!;
    data[i + 2] = blue;
  }
}
