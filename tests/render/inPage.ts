// Runs in the page. The tests reach it as `window.renderTest`, see `openPage` in `page.ts`.
import {
  createRenderer,
  type CameraView,
  type DrawItem,
  type Frame,
  type Picture,
  type Renderer,
  type RendererBackend,
  type RenderStats,
  type SpriteDraw,
  type Texture,
  type TextureFilter,
} from '../../packages/engine/src/render/index.ts';

export { createRenderer };
export { drawNormals } from './normals.ts';
export { drawParticles, timeParticles } from './particles.ts';
export { drawPictures } from './pictures.ts';

/** RGBA, or RGB for an opaque color. */
export type Color = readonly [red: number, green: number, blue: number, alpha?: number];

export interface TextureDescription {
  readonly width: number;
  readonly height: number;
  /** One color per pixel, top row first. */
  readonly pixels: readonly Color[];
  readonly filter?: TextureFilter;
  /** What to give to the renderer. Default `pixels`. The others are ImageBitmaps. */
  readonly as?: 'pixels' | 'premultiplied bitmap' | 'straight bitmap';
}

export type SpriteDescription = Partial<Omit<SpriteDraw, 'texture' | 'frame'>> & {
  /** Index into the textures of the scene. Default 0. */
  readonly texture?: number;
  readonly frame?: Frame;
};

export interface Scene {
  /** Size of the canvas. */
  readonly width: number;
  readonly height: number;
  readonly textures: readonly TextureDescription[];
  readonly sprites: readonly SpriteDescription[];
  /** By default 1 meter is 1 pixel and (0, 0) is the top left corner of the canvas. */
  readonly camera?: Partial<CameraView>;
  readonly background?: number;
}

export interface DrawnScene {
  readonly backend: RendererBackend;
  readonly width: number;
  readonly height: number;
  /** RGBA, top row first. */
  readonly pixels: readonly number[];
  readonly stats: RenderStats;
}

export function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** A camera with 1 meter per pixel and (0, 0) at the top left corner. */
export function pixelCamera(width: number, height: number): CameraView {
  return { x: width / 2, y: height / 2, width, height, rotation: 0 };
}

/** 1 meter per texture pixel, with the top left corner at (tx, ty). */
export function makeSprite(texture: Texture, changes: Partial<SpriteDraw> = {}): SpriteDraw {
  return {
    texture,
    frame: null,
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    tx: 0,
    ty: 0,
    width: texture.width,
    height: texture.height,
    anchorX: 0,
    anchorY: 0,
    flipX: false,
    flipY: false,
    tint: 0xffffff,
    alpha: 1,
    z: 0,
    ...changes,
  };
}

/** What a camera sees of a list, on the whole canvas. */
export function pictureOf(items: readonly DrawItem[], camera: CameraView, background: number): Picture {
  return { views: [{ camera, items }], background };
}

export async function makeTexture(
  renderer: Renderer,
  { width, height, pixels, filter, as = 'pixels' }: TextureDescription,
): Promise<Texture> {
  const data = new Uint8ClampedArray(pixels.flatMap(([r, g, b, a = 255]) => [r, g, b, a]));
  const options = filter && { filter };
  if (as === 'pixels') return renderer.createTexture({ width, height, data }, options);

  const premultiplyAlpha = as === 'straight bitmap' ? 'none' : 'premultiply';
  const bitmap = await createImageBitmap(new ImageData(data, width, height), { premultiplyAlpha });
  const texture = renderer.createTexture(bitmap, options);
  // The renderer must have copied it by now.
  bitmap.close();
  return texture;
}

/** Captures the scene with a new renderer. */
export async function drawScene(backend: RendererBackend, scene: Scene): Promise<DrawnScene> {
  const { width, height, background = 0 } = scene;
  const renderer = await createRenderer(makeCanvas(width, height), backend);
  const textures = await Promise.all(
    scene.textures.map((description) => makeTexture(renderer, description)),
  );
  const sprites = scene.sprites.map(({ texture = 0, ...changes }) =>
    makeSprite(textures[texture]!, changes),
  );
  const camera = { ...pixelCamera(width, height), ...scene.camera };
  const picture = await renderer.capture(pictureOf(sprites, camera, background));
  const stats = { ...renderer.stats };
  renderer.destroy();
  return {
    backend: renderer.backend,
    width: picture.width,
    height: picture.height,
    pixels: Array.from(picture.data),
    stats,
  };
}

/**
 * What is on the canvas now: RGBA, top row first. Call it in the task that drew.
 *
 * It goes through a PNG because Chrome's software renderer gives only transparent black when a
 * WebGPU canvas is drawn on another canvas.
 */
export async function readCanvas(canvas: HTMLCanvasElement): Promise<number[]> {
  const image = new Image();
  image.src = canvas.toDataURL();
  await image.decode();
  const context = makeCanvas(canvas.width, canvas.height).getContext('2d')!;
  context.drawImage(image, 0, 0);
  return Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data);
}

/** Lets a test get at the GPU device that the next renderer makes. */
export function watchNextDevice(): Promise<GPUDevice> {
  const { promise, resolve } = Promise.withResolvers<GPUDevice>();
  const original = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (descriptor) {
    GPUAdapter.prototype.requestDevice = original;
    const device = await original.call(this, descriptor);
    resolve(device);
    return device;
  };
  return promise;
}
