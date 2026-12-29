import type { Color, Ease, Rect, Vec2 } from './math.js';
import type { EffectList } from './effects.js';
import type { Texture } from './graphics.js';
import type { LayerName } from './names.js';
import type { Node2D } from './node.js';

/** A texture that a camera draws on instead of the screen. */
export interface CameraTextureDef {
  /**
   * Everything that shows an image can show it, as `camera:` and this name: `Assets.texture('camera:map')`.
   * It can't have a dot, a slash or a colon.
   */
  readonly name: string;
  /** Pixels, at most 4096. */
  readonly width: number;
  /** Pixels, at most 4096. */
  readonly height: number;
  /** How often it is drawn in a second. 0 is only once. Default as often as the game itself. */
  readonly fps?: number;
  /** Leaves out the background color. Default false. */
  readonly transparent?: boolean;
}

/** What a camera is made from. */
export interface CameraDef {
  /** Default 1. */
  readonly zoom?: number;
  /** Name or path of the node to keep in the center. A path starts at the top of the scene. */
  readonly follow?: string;
  /** Seconds. Default 0: no delay. */
  readonly smoothing?: number;
  /** The part of the world that the picture stays inside, in meters. */
  readonly limits?: Rect;
  /** Meters in which the followed node can move before the camera does. Default [0, 0]. */
  readonly deadZone?: readonly [width: number, height: number];
  /** The layers that it shows. Default all. */
  readonly layers?: readonly LayerName[];
  /** Draws on a texture instead of the screen. */
  readonly texture?: CameraTextureDef;
}

/** How to shake the camera. */
export interface ShakeOptions {
  /** How far, in meters. Default 0.2. */
  readonly strength?: number;
  /** Seconds. It gets weaker towards the end. Default 0.3. */
  readonly duration?: number;
  /** Shakes per second. Default 25. */
  readonly frequency?: number;
}

/**
 * Shows the world around its node. The first camera in the scene is used unless another one is
 * made current. Without a camera, the picture shows the world around (0, 0).
 */
export interface Camera {
  /** Whether this camera makes the picture now. */
  readonly current: boolean;
  /** Uses this camera from now on. */
  makeCurrent(): void;
  /** The node to keep in the center. The camera's own node is moved along. */
  follow: Node2D | null;
  /**
   * How slowly the camera follows, in seconds: the time it takes to cover about two thirds of the
   * way to a node that stands still. 0 keeps the node in the center all the time.
   */
  smoothing: number;
  /** Meters in which the followed node can move before the camera does. */
  readonly deadZone: Vec2;
  /** Shows a place this many seconds ahead of a moving node. Default 0. */
  lookAhead: number;
  /** Moves the picture away from the node, in meters. */
  readonly offset: Vec2;
  /** The picture stays inside this part of the world. */
  limits: Rect | null;
  /** 2 shows everything twice as large, so half as many meters. */
  zoom: number;
  /** Changes the zoom smoothly. The promise is done when it has arrived. */
  zoomTo(zoom: number, duration: number, ease?: Ease): Promise<void>;
  /** Shakes the picture. Several shakes add up. */
  shake(options?: ShakeOptions): void;
  /** Covers the picture with a color, bit by bit. The promise is done when it is covered. */
  fadeOut(duration: number, color?: Color): Promise<void>;
  /** Uncovers the picture again. */
  fadeIn(duration: number): Promise<void>;
  /** The part of the world in the picture now, in meters. A turned camera shows a bit less. */
  readonly view: Rect;
  /** Whether any part of a node's picture or body is in view. */
  sees(node: Node2D): boolean;
  /** Where a point of the game's picture is in the world. Pixels of the game's resolution. */
  toWorld(screenX: number, screenY: number): Vec2;
  /** Where a point in the world is in the game's picture. */
  toScreen(x: number, y: number): Vec2;
  /** The layers that this camera draws, or null for all. */
  layers: readonly LayerName[] | null;
  /**
   * The part of the screen to fill, each number 0 to 1. Null is all of it. Two cameras with
   * different parts make a split screen, and both have to be `split`.
   */
  viewport: Rect | null;
  /** Draws this camera as well as the current one, for a split screen or a small map. */
  split: boolean;
  /** Changes how the whole picture looks. */
  readonly effects: EffectList;
  /**
   * A texture to draw on instead of the screen, or null. It comes from the scene, or from
   * `Graphics.createCameraTexture`. Such a camera is never the one of the screen. It draws only while something
   * in the picture shows the texture. If it sees that itself, it shows the last picture there.
   */
  texture: Texture | null;
  /** How often the texture is drawn, in times per second. Null is as often as the game itself, 0 only once. */
  textureFps: number | null;
  /** Leaves the background color out of the texture, so that what is behind it can be seen. */
  transparent: boolean;
  /** Draws the texture again in the next picture that shows it, whatever `textureFps` is. */
  refreshTexture(): void;
}
