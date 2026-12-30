import type { LibraryName } from './effects/library.ts';
import type { LightingName } from './lighting/module.ts';
import type { CameraView, MeshDraw, ParticlesDraw, ShaderSource, SpriteDraw, Texture, TextureFilter } from './types.ts';

export type Rgba = [red: number, green: number, blue: number, alpha: number];

export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/** A rectangle of whole pixels. */
export interface PixelArea extends PixelSize {
  readonly x: number;
  readonly y: number;
}

/** A sprite, a mesh or particles. Groups have become sprites when they get to a scene. */
export type FlatDraw = SpriteDraw | MeshDraw | ParticlesDraw;

/** What a scene is drawn as: as it looks, the way it faces, or the light that falls on it. */
export type SceneKind = 'picture' | LightingName;

/** A texture as a renderer has it. */
export interface OwnTexture extends Texture {
  readonly destroyed: boolean;
  readonly filter: TextureFilter;
}

/** A texture that the painter draws on, and then draws. It can be larger than what is on it. */
export interface DrawnTexture extends OwnTexture {
  /** The last frame that used it. */
  lastUsed: number;
}

/** Keeps what is drawn at one place of a picture, from frame to frame. */
export interface PaintScene {
  /** How many things were in it when it was drawn last. */
  readonly count: number;
  readonly drawCalls: number;
  /**
   * `canvas` is the size of what the camera sees, in pixels, and `area` the part of it to draw. The
   * area can also be next to it.
   */
  update(items: readonly FlatDraw[], camera: CameraView, canvas: PixelSize, area: PixelArea): void;
  /** Forgets the textures that it drew last. Needed when one of them is destroyed. */
  dropBatches(): void;
  destroy(): void;
}

/** Sizes and places for one drawing of an effect, in pixels. */
export interface PassPlace {
  /** Where the drawn area starts in the picture. */
  readonly x: number;
  readonly y: number;
  /** Of the area. */
  readonly width: number;
  readonly height: number;
  /** Of the picture. */
  readonly wholeWidth: number;
  readonly wholeHeight: number;
  /** Pixels per meter. */
  readonly meter: number;
  /** Seconds. */
  readonly time: number;
}

/** What an effect is made from. */
export interface EffectSource extends Pick<ShaderSource, 'name' | 'wgsl' | 'glsl' | 'glNames' | 'size' | 'textures'> {
  readonly hasSettings: boolean;
  /** Whether it reads a second picture. */
  readonly hasOther: boolean;
}

/** An effect on the GPU, and the numbers and textures for the next time that it is drawn. */
export interface PaintProgram {
  /** The settings of the effect, laid out as its `Settings` in WGSL. */
  readonly settings: Float32Array;
  setTexture(group: number, binding: number, sampler: number, texture: Texture): void;
  destroy(): void;
}

/** Where something is drawn: a part of the canvas or of a texture. */
export interface Surface {
  /** Null is the canvas. */
  readonly target: Texture | null;
  readonly area: PixelArea;
}

/** What the painter draws with. `pixiDevice.ts` has the one for browsers, and `native/device.ts` that of native games. */
export interface PaintDevice {
  readonly maxTextureSize: number;
  /** One white pixel. */
  readonly white: OwnTexture;
  /** The engine's effects in GLSL, if they are drawn in that. */
  readonly libraryGlsl: Readonly<Record<LibraryName, string>> | null;
  createDrawnTexture(width: number, height: number): DrawnTexture;
  createScene(kind: SceneKind): PaintScene;
  createProgram(source: EffectSource): PaintProgram;
  /** Draws what a scene has. Without `clear`, it goes over what is there already. */
  drawScene(scene: PaintScene, surface: Surface, clear: Rgba | null): void;
  /** Fills a surface with an effect of a picture and, for some, of a second one. */
  drawEffect(program: PaintProgram, picture: Texture, other: Texture | null, place: PassPlace, surface: Surface): void;
  endPicture(): void;
  destroy(): void;
}
