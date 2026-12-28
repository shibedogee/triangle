/** The graphics API that draws the game. */
export type RendererBackend = 'webgpu' | 'webgl2';

/** The project setting. `auto` uses WebGPU where the browser has it and falls back to WebGL2. */
export type RendererPreference = 'auto' | RendererBackend;

export type TextureFilter = 'nearest' | 'linear';

/** Raw pixels: RGBA, 8 bits per channel, alpha not premultiplied, top row first. */
export interface PixelSource {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>;
}

export type TextureSource = ImageBitmap | PixelSource;

export interface TextureOptions {
  /** Default `nearest`. */
  readonly filter?: TextureFilter;
}

/** An image on the GPU. Only the renderer that made it can draw it. */
export interface Texture {
  readonly width: number;
  readonly height: number;
  destroy(): void;
}

/** A pixel rectangle inside a texture. */
export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * One sprite to draw. World space is in meters, with x to the right and y down.
 *
 * The matrix maps the sprite's own space, also in meters, to the world:
 * `worldX = a * x + c * y + tx` and `worldY = b * x + d * y + ty`.
 */
export interface SpriteDraw {
  readonly texture: Texture;
  /** The part of the texture to show, or null for all of it. */
  readonly frame: Frame | null;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly tx: number;
  readonly ty: number;
  /** Size in meters before the matrix is applied. */
  readonly width: number;
  readonly height: number;
  /** The point of the sprite that sits at its origin, 0 to 1. (0.5, 0.5) is the center. */
  readonly anchorX: number;
  readonly anchorY: number;
  readonly flipX: boolean;
  readonly flipY: boolean;
  /** 0xRRGGBB, multiplied with the texture. White leaves it as it is. */
  readonly tint: number;
  /** 0 to 1. */
  readonly alpha: number;
  /** Lower is drawn first. Sprites with equal z are drawn in the order given. */
  readonly z: number;
}

/** The part of the world that fills the canvas. `width / height` should match the canvas. */
export interface CameraView {
  /** World point at the center of the canvas, in meters. */
  readonly x: number;
  readonly y: number;
  /** Visible size in meters. Zooming in makes these smaller. */
  readonly width: number;
  readonly height: number;
  /** Radians, clockwise on screen. */
  readonly rotation: number;
}

export interface RenderStats {
  drawCalls: number;
  /** Sprites sent to the GPU, after those outside the view are dropped. */
  sprites: number;
}

export interface Renderer {
  readonly backend: RendererBackend;
  readonly canvas: HTMLCanvasElement;
  readonly stats: Readonly<RenderStats>;
  /** Called once if the browser takes the GPU away. The renderer draws nothing after that. */
  onLost: ((reason: string) => void) | null;
  createTexture(source: TextureSource, options?: TextureOptions): Texture;
  /** Sets the size of the canvas's drawing buffer, in physical pixels. */
  resize(width: number, height: number): void;
  /** Clears the canvas to `background` (0xRRGGBB) and draws the sprites. */
  render(sprites: readonly SpriteDraw[], camera: CameraView, background: number): void;
  /** Draws a frame off screen at the canvas's size and returns it: RGBA, top row first. */
  capture(
    sprites: readonly SpriteDraw[],
    camera: CameraView,
    background: number,
  ): Promise<{ width: number; height: number; data: Uint8Array<ArrayBuffer> }>;
  destroy(): void;
}

/** Thrown when the requested graphics API can't be used here. */
export class RendererUnavailableError extends Error {
  override readonly name = 'RendererUnavailableError';
}
