import type { Ramp } from '../math.ts';

/** The graphics API that draws the game. */
export type RendererBackend = 'webgpu' | 'webgl2';

/** How finely and in what portions pictures are drawn. */
export interface Quality {
  /** Smooths the edges of shapes and of pictures that are turned, with 4 samples for each pixel. Default false. */
  readonly antialias?: boolean | undefined;
  /** The most sprites, texts and meshes that one draw call has. Default `SPRITES_PER_BATCH`. */
  readonly spritesPerBatch?: number | undefined;
}
export const SPRITES_PER_BATCH = 4096;

/** The project setting. `auto` uses WebGPU where the browser has it and falls back to WebGL2. */
export type RendererPreference = 'auto' | RendererBackend;

export type TextureFilter = 'nearest' | 'linear';

/** Raw pixels: RGBA, 8 bits per channel, alpha not premultiplied, top row first. */
export interface PixelSource {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export type TextureSource = ImageBitmap | PixelSource;

/** What is beyond the edges of a texture: the color of its outermost pixels, or the texture again. */
export type TextureWrap = 'clamp' | 'repeat';

export interface TextureOptions {
  /** Default `nearest`. */
  readonly filter?: TextureFilter;
  /** Default `clamp`. */
  readonly wrap?: TextureWrap;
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
 * How a picture is mixed with what is behind it. `add` makes light, `multiply` makes shade and
 * `screen` is a softer `add`.
 */
export type BlendMode = 'normal' | 'add' | 'multiply' | 'screen' | 'overlay' | 'erase';

/** What sprites and meshes have in common. */
export interface PlacedDraw {
  /**
   * The matrix from the picture's own space, in meters, to the world:
   * `worldX = a * x + c * y + tx` and `worldY = b * x + d * y + ty`.
   */
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly tx: number;
  readonly ty: number;
  /** 0xRRGGBB, multiplied with the picture. White leaves it as it is. */
  readonly tint: number;
  /** 0 to 1. */
  readonly alpha: number;
  /** Default `normal`. */
  readonly blend?: BlendMode;
  /** Lower is drawn first. Those with equal z are drawn in the order given. */
  readonly z: number;
  /**
   * An image whose colors say which way the surface faces, for lights: red is right, green is up and
   * blue is to the viewer. It shows the same part as the texture, whatever its size. Without one,
   * light falls on it evenly.
   */
  readonly normalMap?: Texture | null | undefined;
}

/** One sprite to draw. World space is in meters, with x to the right and y down. */
export interface SpriteDraw extends PlacedDraw {
  readonly texture: Texture;
  /** The part of the texture to show, or null for all of it. */
  readonly frame: Frame | null;
  /** Size in meters before the matrix is applied. */
  readonly width: number;
  readonly height: number;
  /** The point of the sprite that sits at its origin, 0 to 1. (0.5, 0.5) is the center. */
  readonly anchorX: number;
  readonly anchorY: number;
  readonly flipX: boolean;
  readonly flipY: boolean;
}

/** Triangles with a picture on them. It can be changed, and `version` tells the renderer. */
export interface Mesh {
  /** Null is plain white, for shapes of one color. */
  readonly texture: Texture | null;
  readonly vertexCount: number;
  readonly indexCount: number;
  /** x and y for each corner, in meters. */
  readonly positions: Float32Array;
  /** Where in the texture each corner is, 0 to 1. */
  readonly uvs: Float32Array;
  /** Smallest and largest u and v that a corner's triangles may show, so that neighbours in the texture don't bleed in. Null is all of it. */
  readonly clamps: Float32Array | null;
  /** 0xAABBGGRR for each corner, not premultiplied. Null is white. */
  readonly colors: Uint32Array | null;
  readonly indices: Uint32Array;
  /** Whether it is only rectangles, each with 4 corners and the indices 0, 1, 2, 0, 2, 3. They are cheaper to change. */
  readonly isQuads: boolean;
  /** Around all corners. */
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  /** Another number after each change. */
  readonly version: number;
}

export interface MeshDraw extends PlacedDraw {
  readonly mesh: Mesh;
}

/** How many numbers there are for each particle in a `ParticleChunk`. */
export const PARTICLE_SIZE = 8;

/** Some particles, in a buffer that is only added to. */
export interface ParticleChunk {
  /**
   * For each particle where it came to life (x and y), how fast it was then (x and y, in m/s), how it
   * was turned then, how many radians per second it turns, when it came to life, and for how long.
   */
  readonly data: Float32Array<ArrayBuffer>;
  /** How many there are, including those whose life is over. */
  readonly count: number;
  /** Another number after each change that isn't just more particles at the end. */
  readonly version: number;
}

/** Small pictures that the GPU moves. They are around the point where they are, and drawn in order. */
export interface ParticleField {
  readonly texture: Texture;
  readonly chunks: readonly ParticleChunk[];
  /** Now, in seconds, on the clock that says when each came to life. */
  readonly time: number;
  /** Of all of them, in m/s². */
  readonly acceleration: { readonly x: number; readonly y: number };
  /** The longer side in meters, over the life. */
  readonly size: Ramp;
  /** 0xRRGGBB over the life. */
  readonly color: number | readonly number[];
  /** 0 to 1 over the life. */
  readonly alpha: Ramp;
  /** Around all of them. It may be larger than needed. */
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface ParticlesDraw extends PlacedDraw {
  readonly field: ParticleField;
  /** How far apart the lines are that particles which aren't turned are drawn on. Default 0, which is none. */
  readonly grid?: number;
}

/** Several things that are drawn as one picture. */
export interface GroupDraw {
  readonly group: readonly DrawItem[];
  readonly alpha: number;
  readonly z: number;
  /** The first runs first. */
  readonly effects: readonly EffectDraw[];
  /** Only what is behind this picture shows. Null shows all. */
  readonly mask: readonly DrawItem[] | null;
}

export type DrawItem = SpriteDraw | MeshDraw | ParticlesDraw | GroupDraw;

/** A field of the settings of a shader. The numbers count in steps of 4 bytes. */
export interface ShaderSetting {
  readonly name: string;
  readonly offset: number;
  readonly count: number;
  /** What it is until a script sets it. It is written after the setting, as `// = 0.5 [0, 1]`. */
  readonly first: number | readonly number[] | undefined;
  /** How far a slider goes in the editor. */
  readonly range: readonly [least: number, most: number] | undefined;
}

/** A texture that a shader has a name for. Both are in group 1. */
export interface ShaderTexture {
  readonly name: string;
  readonly binding: number;
  /** Where its sampler is. */
  readonly sampler: number;
}

/** A shader file: a function `apply`, which gets a color and its place, and its settings. */
export interface ShaderSource {
  /** For messages. */
  readonly name: string;
  /** The whole module for WebGPU. */
  readonly wgsl: string | null;
  /** The whole program for WebGL2. */
  readonly glsl: string | null;
  /** What that calls its blocks and textures, by group and binding, if they don't have the names that naga gives them. */
  readonly glNames?: Readonly<Record<number, Readonly<Record<number, string>>>>;
  readonly settings: readonly ShaderSetting[];
  /** Of all settings together, in steps of 4 bytes. */
  readonly size: number;
  readonly textures: readonly ShaderTexture[];
}

/** What a script gives to a shader. */
export type ShaderValue = number | readonly number[] | Texture;

/** A ready-made effect by its `kind`, with its settings in meters, or a shader of the project. */
export interface EffectDraw {
  readonly kind: string;
  readonly enabled: boolean;
  readonly source?: ShaderSource;
  readonly values?: ReadonlyMap<string, ShaderValue>;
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

/** The glow of a light. The light itself is in the middle of its texture. */
export type LightItem = (SpriteDraw | MeshDraw) & {
  /**
   * How far the light is in front of the picture, in parts of its radius, which is half the width of
   * the texture in the world. Normal maps need it, and then the glow must not be turned. Without it,
   * the light ignores them. A mesh without a texture can say with the places in one where the light
   * comes from: at the edge of the texture, `distance` is how steep it comes in.
   */
  readonly distance?: number | undefined;
};

/** The light in a view: the picture is multiplied with it. */
export interface LightDraw {
  /** 0xRRGGBB. The light that is everywhere. */
  readonly ambient: number;
  /** Added to it. */
  readonly lights: readonly LightItem[];
}

/** What one camera sees. */
export interface View {
  readonly camera: CameraView;
  readonly items: readonly DrawItem[];
  /** The part of the canvas that it fills, each number 0 to 1. Default all of it. */
  readonly viewport?: Frame | null;
  readonly light?: LightDraw | null;
  readonly effects?: readonly EffectDraw[];
  /** Drawn over the picture. */
  readonly cover?: { readonly color: number; readonly alpha: number } | null;
}

/** What a camera draws into a texture. */
export interface TextureView {
  /** From `createTarget` of the renderer that draws it. */
  readonly target: Texture;
  readonly view: View;
  /** Whether anything in the view shows the target itself. It then shows what was on it before. */
  readonly seesItself: boolean;
  /** What is behind the view, or null for nothing. */
  readonly background: number | null;
}

/** Everything that a frame shows. */
export interface Picture {
  /** Drawn before everything else, the first one first. */
  readonly textures?: readonly TextureView[];
  /** The first is drawn first. */
  readonly views: readonly View[];
  /** The whole pixels of the canvas to fill. The others are black. Default all of it. */
  readonly area?: Frame | null;
  /**
   * The size in pixels to draw it in first, if that is larger than what it fills. Each pixel then gets the
   * average of all that it covers, so nothing is too thin to be seen. Default the size that it fills.
   */
  readonly resolution?: { readonly width: number; readonly height: number } | null;
  /** 0xRRGGBB, behind everything. */
  readonly background: number;
  /** On the whole picture. */
  readonly effects?: readonly EffectDraw[];
  /** Seconds, for effects that move. Default 0. */
  readonly time?: number;
}

export interface RenderStats {
  drawCalls: number;
  /** Sprites and meshes sent to the GPU, after those outside the view are dropped. */
  sprites: number;
}

export interface CapturedPicture {
  width: number;
  height: number;
  data: Uint8Array<ArrayBuffer>;
}

/** Things that only some graphics APIs or browsers can do. */
export type GraphicsFeature = 'compute' | 'floatTextures' | 'msaa';

/** Four bytes for each pixel, which all of them have. */
export function bytesOf(textures: Iterable<{ readonly width: number; readonly height: number }>): number {
  let bytes = 0;
  for (const { width, height } of textures) bytes += width * height * 4;
  return bytes;
}

export interface Renderer {
  readonly backend: RendererBackend;
  readonly canvas: HTMLCanvasElement;
  readonly stats: Readonly<RenderStats>;
  /** What the textures take up on the graphics card, with those that effects and cameras draw on. */
  readonly textureBytes: number;
  /** Called once if the browser takes the GPU away. The renderer draws nothing after that. */
  onLost: ((reason: string) => void) | null;
  supports(feature: GraphicsFeature): boolean;
  createTexture(source: TextureSource, options?: TextureOptions): Texture;
  /** An empty texture that the pictures of cameras can be drawn on, as `textures` of a picture says. */
  createTarget(width: number, height: number, options?: TextureOptions): Texture;
  /** Sets the size of the canvas's drawing buffer, in physical pixels. */
  resize(width: number, height: number): void;
  /** Clears the canvas and draws the picture. */
  render(picture: Picture): void;
  /**
   * Draws a picture off screen and returns it: RGBA, top row first. It has the size that it has on
   * the canvas unless another one is given, and with `transparent` the background is left out. Its
   * `textures` stay as they were last drawn.
   */
  capture(
    picture: Picture,
    options?: { readonly width?: number; readonly height?: number; readonly transparent?: boolean },
  ): Promise<CapturedPicture>;
  destroy(): void;
}

/** Thrown when the requested graphics API can't be used here. */
export class RendererUnavailableError extends Error {
  override readonly name = 'RendererUnavailableError';
  /** The one that was asked for, where the other may still work. Null if neither does. */
  readonly api: 'webgpu' | 'webgl2' | null;

  constructor(message: string, api: 'webgpu' | 'webgl2' | null, options?: ErrorOptions) {
    super(message, options);
    this.api = api;
  }
}
