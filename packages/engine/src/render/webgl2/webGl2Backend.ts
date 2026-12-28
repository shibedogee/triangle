import { setCanvasSize } from '../canvasSize.ts';
import type { GraphicsBackend } from '../graphicsBackend.ts';
import { INSTANCE_ATTRIBUTES, INSTANCE_BYTES, INSTANCE_WORDS } from '../instanceLayout.ts';
import { isPixelSource, premultiply, type CapturedPixels } from '../pixels.ts';
import { SPRITE_FRAGMENT_GLSL, SPRITE_VERTEX_GLSL } from '../shaders/sprite.glsl.ts';
import type { SpriteBatcher } from '../spriteBatcher.ts';
import { RendererUnavailableError, type TextureFilter, type TextureSource } from '../types.ts';

export function createWebGl2Backend(canvas: HTMLCanvasElement): GraphicsBackend<WebGLTexture> {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (gl === null || gl.isContextLost()) {
    throw new RendererUnavailableError(
      "The browser couldn't start WebGL2 on this canvas. Updating the browser or turning on " +
        'hardware acceleration in its settings can help. The canvas must not have another use.',
    );
  }
  const backend = new WebGl2Backend(gl);
  setCanvasSize(canvas, canvas.width, canvas.height, backend.maxTextureSize);
  return backend;
}

class WebGl2Backend implements GraphicsBackend<WebGLTexture> {
  readonly name = 'webgl2';
  readonly maxTextureSize: number;
  onLost: ((reason: string) => void) | null = null;
  readonly #gl: WebGL2RenderingContext;
  readonly #program: WebGLProgram;
  readonly #vertexArray: WebGLVertexArrayObject;
  readonly #instances: WebGLBuffer;
  readonly #handleContextLost = (event: Event): void => {
    this.onLost?.((event as WebGLContextEvent).statusMessage);
  };

  constructor(gl: WebGL2RenderingContext) {
    this.#gl = gl;
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.#program = createProgram(gl);
    this.#vertexArray = gl.createVertexArray();
    this.#instances = gl.createBuffer();

    // Nothing else draws with this context, so all of this stays set.
    gl.useProgram(this.#program);
    gl.bindVertexArray(this.#vertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#instances);
    INSTANCE_ATTRIBUTES.forEach((_, location) => {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribDivisor(location, 1);
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DITHER);
    gl.canvas.addEventListener('webglcontextlost', this.#handleContextLost);
  }

  createTexture(source: TextureSource, filter: TextureFilter): WebGLTexture {
    const gl = this.#gl;
    const { width, height } = source;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    if (isPixelSource(source)) {
      const pixels = premultiply(source.data);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    } else {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, drawToCanvas(source));
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
    const glFilter = filter === 'linear' ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, glFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, glFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  destroyTexture(texture: WebGLTexture): void {
    this.#gl.deleteTexture(texture);
  }

  draw(sprites: SpriteBatcher<WebGLTexture>, background: number): void {
    const gl = this.#gl;
    this.#drawBatches(sprites, background, gl.drawingBufferWidth, gl.drawingBufferHeight);
  }

  async capture(
    sprites: SpriteBatcher<WebGLTexture>,
    background: number,
  ): Promise<CapturedPixels> {
    const gl = this.#gl;
    const { width, height } = gl.canvas;
    const framebuffer = gl.createFramebuffer();
    const target = gl.createRenderbuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.bindRenderbuffer(gl.RENDERBUFFER, target);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, target);
    this.#drawBatches(sprites, background, width, height);
    const data = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteRenderbuffer(target);
    flipRows(data, width * 4);
    return { width, height, data };
  }

  destroy(): void {
    const gl = this.#gl;
    // The context itself stays usable, so that a new renderer can be made on the same canvas.
    gl.canvas.removeEventListener('webglcontextlost', this.#handleContextLost);
    gl.deleteProgram(this.#program);
    gl.deleteVertexArray(this.#vertexArray);
    gl.deleteBuffer(this.#instances);
  }

  #drawBatches(
    sprites: SpriteBatcher<WebGLTexture>,
    background: number,
    width: number,
    height: number,
  ): void {
    const gl = this.#gl;
    gl.viewport(0, 0, width, height);
    gl.clearColor(
      ((background >> 16) & 0xff) / 255,
      ((background >> 8) & 0xff) / 255,
      (background & 0xff) / 255,
      1,
    );
    gl.clear(gl.COLOR_BUFFER_BIT);
    // A new store for each frame, so the driver doesn't wait for the last one to be drawn.
    const words = sprites.spriteCount * INSTANCE_WORDS;
    gl.bufferData(gl.ARRAY_BUFFER, sprites.instances, gl.STREAM_DRAW, 0, words);
    for (let i = 0; i < sprites.batchCount; i++) {
      const { texture, first, count } = sprites.batches[i]!;
      gl.bindTexture(gl.TEXTURE_2D, texture.handle);
      this.#startInstancesAt(first);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    }
  }

  /** WebGL2 has no "first instance" in its draw calls, so the attributes move instead. */
  #startInstancesAt(first: number): void {
    const gl = this.#gl;
    for (let location = 0; location < INSTANCE_ATTRIBUTES.length; location++) {
      const { format, offset } = INSTANCE_ATTRIBUTES[location]!;
      const { size, type, normalized } = VERTEX_FORMATS[format];
      const start = first * INSTANCE_BYTES + offset;
      gl.vertexAttribPointer(location, size, gl[type], normalized, INSTANCE_BYTES, start);
    }
  }
}

const VERTEX_FORMATS = {
  float32: { size: 1, type: 'FLOAT', normalized: false },
  float32x2: { size: 2, type: 'FLOAT', normalized: false },
  float32x4: { size: 4, type: 'FLOAT', normalized: false },
  unorm8x4: { size: 4, type: 'UNSIGNED_BYTE', normalized: true },
} as const;

function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, SPRITE_VERTEX_GLSL],
    [gl.FRAGMENT_SHADER, SPRITE_FRAGMENT_GLSL],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(`The sprite shader doesn't compile: ${gl.getShaderInfoLog(shader)}`);
    }
    gl.attachShader(program, shader);
    // It stays alive for as long as the program needs it.
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`The sprite shaders don't link: ${gl.getProgramInfoLog(program)}`);
  }
  return program;
}

/**
 * WebGL uploads an ImageBitmap as it is, and doesn't say whether that is premultiplied. A 2D canvas
 * takes both kinds, and what it holds is always premultiplied.
 */
function drawToCanvas(bitmap: ImageBitmap): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  return canvas;
}

function flipRows(data: Uint8Array, rowBytes: number): void {
  const spare = new Uint8Array(rowBytes);
  for (let top = 0, bottom = data.length - rowBytes; top < bottom; ) {
    spare.set(data.subarray(top, top + rowBytes));
    data.copyWithin(top, bottom, bottom + rowBytes);
    data.set(spare, bottom);
    top += rowBytes;
    bottom -= rowBytes;
  }
}
