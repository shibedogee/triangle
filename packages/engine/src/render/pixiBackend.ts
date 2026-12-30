import { Ticker, type RenderTexture, type WebGLRenderer, type WebGPURenderer } from 'pixi.js';
// Games can run under a content security policy that forbids `new Function`, which PixiJS uses
// without this. It must come with the first import of PixiJS, so that both share one copy of it.
import 'pixi.js/unsafe-eval';
import type { LibraryName } from './effects/library.ts';
import type { LightingName } from './lighting/module.ts';
import type { ParticlesGlsl } from './particles/particleNode.ts';
import type { GraphicsFeature, RendererBackend } from './types.ts';

// PixiJS starts a `requestAnimationFrame` loop of its own with each renderer, for housekeeping.
// The game has its loop already, and `PixiRenderer` does the housekeeping.
Ticker.system.autoStart = false;

/** What differs between WebGPU and WebGL2, on top of what PixiJS hides. */
export interface PixiBackend {
  readonly name: RendererBackend;
  readonly renderer: WebGLRenderer | WebGPURenderer;
  readonly maxTextureSize: number;
  /**
   * What textures are made of that are drawn on, all with 8 bits for each of 4 channels. For WebGL2,
   * PixiJS turns only `bgra8unorm` into a format that can have several samples for each pixel. It is
   * RGBA there anyway.
   */
  readonly targetFormat: 'rgba8unorm' | 'bgra8unorm';
  /** The engine's effects in GLSL, for WebGL2. */
  readonly libraryGlsl: Readonly<Record<LibraryName, string>> | null;
  /** The same for lights on normal maps. */
  readonly lightingGlsl: Readonly<Record<LightingName, string>> | null;
  /** The same for particles. */
  readonly particlesGlsl: ParticlesGlsl;
  /** Called when the browser takes the GPU away, or when `destroy` gives it back. */
  onLost: ((reason: string) => void) | null;
  /** True from the moment that drawing makes no sense any more, which can be before `onLost`. */
  isLost(): boolean;
  supports(feature: GraphicsFeature): boolean;
  /** Makes an image that PixiJS uploads with premultiplied alpha. */
  toUploadable(bitmap: ImageBitmap): ImageBitmap | HTMLCanvasElement;
  /** RGBA, top row first. */
  readPixels(texture: RenderTexture): Promise<Uint8Array<ArrayBuffer>>;
  destroy(): void;
}

/** Options for both PixiJS renderers. */
export function commonOptions(canvas: HTMLCanvasElement, antialias: boolean) {
  return {
    canvas,
    width: canvas.width,
    height: canvas.height,
    antialias,
    // Leaves out what PixiJS adds by itself: events, accessibility, DOM elements and filters.
    skipExtensionImports: true,
    // Its garbage collector would run on the ticker. See `PixiRenderer`.
    gcActive: false,
  } as const;
}
