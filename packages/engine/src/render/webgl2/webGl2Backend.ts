import { WebGLRenderer, type RenderTexture } from 'pixi.js';
import { LIBRARY_GLSL } from '../effects/library.glsl.ts';
import { LIGHTING_GLSL } from '../lighting/module.glsl.ts';
import { PARTICLES_GLSL } from '../particles/module.glsl.ts';
import { commonOptions, type PixiBackend } from '../pixiBackend.ts';
import { type GraphicsFeature, RendererUnavailableError } from '../types.ts';

export async function createWebGl2Backend(canvas: HTMLCanvasElement, antialias: boolean): Promise<PixiBackend> {
  // PixiJS would fall back to WebGL1, so it gets a context instead of making one.
  const context = canvas.getContext('webgl2', {
    alpha: false,
    antialias,
    // PixiJS draws masks with it.
    stencil: true,
  });
  if (context === null || context.isContextLost()) {
    throw new RendererUnavailableError(
      "This browser can't draw with WebGL2 on this canvas. It may be turned off, or the canvas " +
        'was already used in another way.',
      'webgl2',
    );
  }
  const renderer = new WebGLRenderer();
  await renderer.init({ ...commonOptions(canvas, antialias), context });
  // PixiJS takes the state of a new context for granted, and an earlier renderer may have used it.
  renderer.resetState();
  return new WebGl2Backend(renderer, context);
}

class WebGl2Backend implements PixiBackend {
  readonly name = 'webgl2';
  readonly renderer: WebGLRenderer;
  readonly maxTextureSize: number;
  readonly targetFormat = 'bgra8unorm';
  readonly libraryGlsl = LIBRARY_GLSL;
  readonly lightingGlsl = LIGHTING_GLSL;
  readonly particlesGlsl = PARTICLES_GLSL;
  onLost: ((reason: string) => void) | null = null;
  readonly #context: WebGL2RenderingContext;

  constructor(renderer: WebGLRenderer, context: WebGL2RenderingContext) {
    this.renderer = renderer;
    this.maxTextureSize = context.getParameter(context.MAX_TEXTURE_SIZE) as number;
    this.#context = context;
    context.canvas.addEventListener('webglcontextlost', this.#handleContextLost);
  }

  readonly #handleContextLost = (event: Event): void => {
    const { statusMessage } = event as WebGLContextEvent;
    this.onLost?.(statusMessage || 'The browser took the WebGL2 context away.');
  };

  isLost(): boolean {
    return this.#context.isContextLost();
  }

  supports(feature: GraphicsFeature): boolean {
    const context = this.#context;
    if (feature === 'floatTextures') return context.getExtension('EXT_color_buffer_float') !== null;
    if (feature === 'msaa') return (context.getParameter(context.MAX_SAMPLES) as number) >= 4;
    return false;
  }

  /**
   * WebGL uploads an ImageBitmap as it is, and doesn't say whether that is premultiplied. A 2D
   * canvas takes both kinds, and what it holds is always premultiplied.
   */
  toUploadable(bitmap: ImageBitmap): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return canvas;
  }

  async readPixels(texture: RenderTexture): Promise<Uint8Array<ArrayBuffer>> {
    const { pixels } = this.renderer.texture.getPixels(texture);
    return new Uint8Array(pixels.buffer as ArrayBuffer);
  }

  destroy(): void {
    this.#context.canvas.removeEventListener('webglcontextlost', this.#handleContextLost);
    // PixiJS would lose the context on purpose, and then no other renderer could use the canvas.
    delete this.renderer.context.extensions.loseContext;
    this.renderer.destroy();
  }
}
