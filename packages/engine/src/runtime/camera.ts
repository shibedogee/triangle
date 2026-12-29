import type { Ease } from '../easing.ts';
import { Calc, Rect, type Vec2 } from '../math.ts';
import type { CameraView, Texture } from '../render/types.ts';
import { IDENTITY, type Placement, poseToLocal } from './affine.ts';
import { worldBounds } from './bounds.ts';
import { EffectList } from './effects.ts';
import { arrayOf, notNegative, object, optional, pair, type Place, positive, rect, text } from './files/check.ts';
import { type CameraTextureDef, checkCameraTexture } from './live-texture.ts';
import { type Node2D, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext } from './parts.ts';
import { PixelAxis } from './pixel-grid.ts';
import { current } from './running.ts';
import { drawnMatrix, place, refresh } from './transform.ts';

export interface CameraDef {
  readonly zoom?: number;
  /** Name or path of the node to keep in the center. A path starts at the top of the scene. */
  readonly follow?: string;
  /** Seconds. */
  readonly smoothing?: number;
  /** The part of the world that the picture stays inside, in meters. */
  readonly limits?: Rect;
  /** Meters in which the followed node can move before the camera does. Default [0, 0]. */
  readonly deadZone?: readonly [width: number, height: number];
  /** The layers that it shows. Default all. */
  readonly layers?: readonly string[];
  /** Draws on a texture instead of the screen. */
  readonly texture?: CameraTextureDef;
}

export const checkCamera = object<CameraDef>({
  zoom: optional(positive),
  follow: optional(text),
  smoothing: optional(notNegative),
  limits: optional(rect),
  deadZone: optional(pair(notNegative)),
  layers: optional(arrayOf(text)),
  texture: optional(checkCameraTexture),
});

/** How to shake the camera. */
export interface ShakeOptions {
  /** How far, in meters. Default 0.2. */
  readonly strength?: number;
  /** Seconds. It gets weaker towards the end. Default 0.3. */
  readonly duration?: number;
  /** Shakes per second. Default 25. */
  readonly frequency?: number;
}

interface Shake extends Required<ShakeOptions> {
  time: number;
  readonly phase: number;
}

/** The picture of the game at zoom 1. */
export interface Lens {
  /** Meters. */
  readonly width: number;
  readonly height: number;
  readonly pixelsPerMeter: number;
  /** Whether the picture moves by whole pixels of the images. */
  readonly snapsToPixels?: boolean;
}

const WHOLE: Rect = { x: 0, y: 0, width: 1, height: 1 };

/** So much earlier than it is due, in seconds, a texture is drawn, because frames don't come evenly. */
const EARLY = 0.002;

/** Seconds in which looking ahead gets used to a new speed. */
const AHEAD_TIME = 0.3;

/**
 * Shows the world around its node. The first camera in the scene is used unless another one is
 * made current. Without a camera, the picture shows the world around (0, 0).
 */
export class Camera {
  /** The node to keep in the center. The camera's own node is moved along. */
  follow: Node2D | null = null;
  /**
   * How slowly the camera follows, in seconds: the time it takes to cover about two thirds of the
   * way to a node that stands still. 0 keeps the node in the center all the time.
   */
  smoothing = 0;
  /** Meters in which the followed node can move before the camera does. */
  readonly deadZone: Vec2 = { x: 0, y: 0 };
  /** Shows a place this many seconds ahead of a moving node. */
  lookAhead = 0;
  /** Moves the picture away from the node, in meters. */
  readonly offset: Vec2 = { x: 0, y: 0 };
  /** The picture stays inside this part of the world. */
  limits: Rect | null = null;
  /** The layers that this camera draws, or null for all. */
  layers: readonly string[] | null = null;
  /** The part of the screen to fill, each number 0 to 1. Null is all of it. */
  viewport: Rect | null = null;
  /** Draws this camera as well as the current one, for a split screen or a small map. */
  split = false;
  /** Changes how the whole picture looks. */
  readonly effects = new EffectList();
  /**
   * How often its texture is drawn, in times per second. Null is as often as the game itself, and 0 is
   * only once. It is drawn only while something shows it.
   */
  textureFps: number | null = null;
  /** Leaves the background color out of its texture, so that what is behind it can be seen. */
  transparent = false;

  #texture: Texture | null = null;
  /** When its texture was drawn, or should have been, in seconds. Null is not yet. */
  #drawnAt: number | null = null;
  readonly #lens: Lens;
  readonly #owner: NodeState | null;
  #zoom = 1;
  readonly #view: { -readonly [K in keyof CameraView]: CameraView[K] };
  readonly #local: Placement = { x: 0, y: 0, rotation: 0 };
  readonly #cover = { color: 0, alpha: 0 };
  #shakes: Shake[] = [];

  /** The name of the node to follow, until the scene has all its nodes. */
  followName: string | null = null;
  /** The picture for which `update` was called last. After a gap, the camera starts afresh. */
  #picture = -2;
  #target: Node2D | null = null;
  readonly #seen: Vec2 = { x: 0, y: 0 };
  /** Where it wants to go, and wanted to go for the last picture. */
  readonly #aim: Vec2 = { x: 0, y: 0 };
  readonly #ahead: Vec2 = { x: 0, y: 0 };
  readonly #across = new PixelAxis();
  readonly #down = new PixelAxis();

  /** Without an owner it stays at (0, 0). */
  constructor(lens: Lens, owner: NodeState | null) {
    this.#lens = lens;
    this.#owner = owner;
    this.#view = { x: 0, y: 0, width: lens.width, height: lens.height, rotation: 0 };
  }

  /** Whether this camera makes the picture now. */
  get current(): boolean {
    return this.#owner !== null && this.#owner.tree?.camera === this.#owner;
  }

  /** A texture to draw on instead of the screen, from `Graphics.createCameraTexture`. */
  get texture(): Texture | null {
    return this.#texture;
  }

  set texture(texture: Texture | null) {
    if (texture !== null && !targets.has(texture)) {
      throw new TypeError('A camera can only draw on a texture from Graphics.createCameraTexture()');
    }
    if (texture !== this.#texture) this.#drawnAt = null;
    this.#texture = texture;
  }

  /** Draws its texture again in the next picture that shows it, whatever `textureFps` is. */
  refreshTexture(): void {
    this.#drawnAt = null;
  }

  /** Whether its texture has to be drawn at this time, in seconds. */
  isDue(now: number): boolean {
    const { textureFps: fps } = this;
    if (this.#drawnAt === null || fps === null) return true;
    return fps > 0 && now >= this.#drawnAt + 1 / fps - EARLY;
  }

  /** Call once its texture is drawn. */
  drewTexture(now: number): void {
    const next = this.textureFps && this.#drawnAt !== null ? this.#drawnAt + 1 / this.textureFps : now;
    // A frame that comes a bit late doesn't put off all later ones.
    this.#drawnAt = Math.abs(now - next) < 1 / (this.textureFps || Infinity) ? next : now;
  }

  /** Uses this camera from now on. */
  makeCurrent(): void {
    if (this.#owner?.tree != null) this.#owner.tree.camera = this.#owner;
  }

  /** 2 shows everything twice as large, so half as many meters. */
  get zoom(): number {
    return this.#zoom;
  }

  set zoom(zoom: number) {
    if (!(zoom > 0 && Number.isFinite(zoom))) {
      throw new RangeError(`The zoom of a camera must be a positive number, not ${zoom}`);
    }
    this.#zoom = zoom;
  }

  /** Changes the zoom smoothly. The promise is done when it has arrived. */
  zoomTo(zoom: number, duration: number, ease: Ease = 'quadInOut'): Promise<void> {
    const { tweens } = current('Camera');
    tweens.stopAll(this);
    return tweens.to(this as { zoom: number }, { zoom }, { duration, ease }, this.#owner).finished;
  }

  /** Shakes the picture. Several shakes add up. */
  shake({ strength = 0.2, duration = 0.3, frequency = 25 }: ShakeOptions = {}): void {
    if (duration <= 0) return;
    this.#shakes.push({ strength, duration, frequency, time: 0, phase: Math.random() * 100 });
  }

  /** Covers the picture with a color, bit by bit. The promise is done when it is covered. */
  fadeOut(duration: number, color = 0x000000): Promise<void> {
    this.#cover.color = color;
    return this.#fade(1, duration);
  }

  /** Uncovers the picture again. */
  fadeIn(duration: number): Promise<void> {
    return this.#fade(0, duration);
  }

  #fade(alpha: number, duration: number): Promise<void> {
    const { tweens } = current('Camera');
    tweens.stopAll(this.#cover);
    return tweens.to(this.#cover, { alpha }, { duration, ease: 'linear' }, this.#owner).finished;
  }

  /** The color over the picture, for the engine. */
  get cover(): { readonly color: number; readonly alpha: number } | null {
    return this.#cover.alpha > 0 ? this.#cover : null;
  }

  /** What the renderer needs. It is one object that changes. */
  get lookAt(): CameraView {
    return this.#view;
  }

  /** Pixels of the game's resolution per meter. */
  get pixelsPerMeter(): number {
    return this.#lens.pixelsPerMeter * this.#zoom;
  }

  /** The part of the world in the picture now, in meters. A turned camera shows a bit less. */
  get view(): Rect {
    const { x, y, width, height } = this.#view;
    return Rect.around(x, y, width, height);
  }

  /** Whether any part of a node's picture or body is in view. */
  sees(node: Node2D): boolean {
    const bounds = worldBounds(stateOf(node), false);
    if (bounds === null) return false;
    const { x, y, width, height, rotation } = this.#view;
    const cos = Math.abs(Math.cos(rotation));
    const sin = Math.abs(Math.sin(rotation));
    return Rect.overlaps(bounds, Rect.around(x, y, width * cos + height * sin, width * sin + height * cos));
  }

  /** Where a point of the game's picture is in the world. Pixels of the game's resolution. */
  toWorld(screenX: number, screenY: number): Vec2 {
    const { x, y, rotation } = this.#view;
    const middle = this.#middle();
    const right = (screenX - middle.x) / this.pixelsPerMeter;
    const down = (screenY - middle.y) / this.pixelsPerMeter;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    return { x: x + right * cos - down * sin, y: y + right * sin + down * cos };
  }

  /** Where a point in the world is in the game's picture. */
  toScreen(x: number, y: number): Vec2 {
    const { rotation } = this.#view;
    const dx = x - this.#view.x;
    const dy = y - this.#view.y;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const middle = this.#middle();
    return {
      x: middle.x + (dx * cos + dy * sin) * this.pixelsPerMeter,
      y: middle.y + (dy * cos - dx * sin) * this.pixelsPerMeter,
    };
  }

  /** The size of what it draws on, in meters at zoom 1. */
  get #screen(): { readonly width: number; readonly height: number } {
    if (this.#texture === null) return this.#lens;
    const { pixelsPerMeter } = this.#lens;
    return { width: this.#texture.width / pixelsPerMeter, height: this.#texture.height / pixelsPerMeter };
  }

  /** The part of it that it fills. */
  get #part(): Rect {
    return this.#texture === null ? (this.viewport ?? WHOLE) : WHOLE;
  }

  /** Whether a point of the picture is in the part that this camera fills. */
  fills(screenX: number, screenY: number): boolean {
    const { width, height, pixelsPerMeter } = this.#lens;
    const { viewport } = this;
    return (
      viewport === null ||
      Rect.contains(viewport, screenX / (width * pixelsPerMeter), screenY / (height * pixelsPerMeter))
    );
  }

  #middle(): Vec2 {
    const { pixelsPerMeter } = this.#lens;
    const { width, height } = this.#screen;
    const part = this.#part;
    return {
      x: (part.x + part.width / 2) * width * pixelsPerMeter,
      y: (part.y + part.height / 2) * height * pixelsPerMeter,
    };
  }

  /** `picture` counts the pictures. `alpha` is how far to draw moving bodies between two steps. */
  update(picture: number, dt: number, alpha: number): void {
    const view = this.#view;
    this.#measure();
    const state = this.#owner;
    if (state === null) return;

    if (this.follow?.alive) this.#follow(state, this.follow, dt, alpha, picture - this.#picture > 1);
    else this.#target = null;
    this.#picture = picture;
    const drawn = drawnMatrix(state, alpha);
    view.x = drawn.tx + this.offset.x;
    view.y = drawn.ty + this.offset.y;
    // The limits don't take rotation into account: they hold for a camera that isn't turned.
    view.rotation = Math.atan2(drawn.b, drawn.a);
    this.#limit();
    this.#shakeBy(dt);
    if (this.#lens.snapsToPixels && view.rotation === 0) this.#snap(state, alpha);
  }

  /** Puts the left and the top edge between two pixels of the images. */
  #snap(state: NodeState, alpha: number): void {
    const { pixelsPerMeter: density } = this.#lens;
    const { limits } = this;
    const [left, right] = limits === null ? [-Infinity, Infinity] : [limits.x, limits.x + limits.width];
    const [top, bottom] = limits === null ? [-Infinity, Infinity] : [limits.y, limits.y + limits.height];
    const view = this.#view;
    const other = this.#target === null ? state.parent : stateOf(this.#target);
    const exact = { x: 0, y: 0 };
    const drawn = { x: 0, y: 0 };
    if (other !== null) {
      ({ tx: exact.x, ty: exact.y } = drawnMatrix(other, alpha));
      ({ tx: drawn.x, ty: drawn.y } = drawnMatrix(other, alpha, 1 / density));
    }
    const snap = (axis: PixelAxis, center: number, size: number, anchor: number, place: number, from: number, to: number): number => {
      const pixels = size * density;
      let first = axis.move(center * density, anchor * density, Math.round(place * density)) - Math.floor(pixels / 2 + 1e-6);
      // It must not show the pixel beside the limits.
      const least = Math.ceil(from * density - 1e-6);
      const most = Math.floor(to * density - pixels + 1e-6);
      if (least <= most) first = Math.min(Math.max(first, least), most);
      return (first + pixels / 2) / density;
    };
    view.x = snap(this.#across, view.x, view.width, exact.x, drawn.x, left, right);
    view.y = snap(this.#down, view.y, view.height, exact.y, drawn.y, top, bottom);
  }

  /** Looks at a place without any time going by, for the editor. */
  lookFrom(x: number, y: number, rotation: number): void {
    this.#measure();
    Object.assign(this.#view, { x, y, rotation });
    this.#limit();
  }

  #measure(): void {
    const { width, height } = this.#screen;
    const part = this.#part;
    this.#view.width = (width * part.width) / this.#zoom;
    this.#view.height = (height * part.height) / this.#zoom;
  }

  #follow(state: NodeState, target: Node2D, dt: number, alpha: number, isFresh: boolean): void {
    const view = this.#view;
    const { tx, ty } = drawnMatrix(stateOf(target), alpha);
    const aim = this.#aim;
    const wasKnown = this.#target === target && !isFresh;
    this.#lookAhead(tx, ty, wasKnown ? dt : 0);
    const goalX = tx + this.#ahead.x;
    const goalY = ty + this.#ahead.y;
    const reachX = this.deadZone.x / 2;
    const reachY = this.deadZone.y / 2;
    view.x = wasKnown ? Calc.clamp(aim.x, goalX - reachX, goalX + reachX) : goalX;
    view.y = wasKnown ? Calc.clamp(aim.y, goalY - reachY, goalY + reachY) : goalY;
    // Following a target that is itself kept inside the limits lets the camera slow down before
    // it reaches them, and leave them without delay.
    this.#limit();
    const { x, y } = view;
    if (!isFresh) {
      const fromX = wasKnown ? aim.x : x;
      const fromY = wasKnown ? aim.y : y;
      const center = drawnMatrix(state, alpha);
      view.x = smooth(center.tx, fromX, x, dt, this.smoothing);
      view.y = smooth(center.ty, fromY, y, dt, this.smoothing);
    }
    this.#limit();
    this.#target = target;
    aim.x = x;
    aim.y = y;

    // The parent as it is drawn, or a camera below a moving body would shake.
    const parent = state.parent === null ? IDENTITY : drawnMatrix(state.parent, alpha);
    const local = this.#local;
    if (!poseToLocal(local, parent, view)) return;
    refresh(state);
    place(state, local.x, local.y, state.rotation);
  }

  #lookAhead(x: number, y: number, dt: number): void {
    const { lookAhead } = this;
    const ahead = this.#ahead;
    const seen = this.#seen;
    if (lookAhead === 0) ahead.x = ahead.y = 0;
    else if (dt > 0) {
      ahead.x = Calc.damp(ahead.x, ((x - seen.x) / dt) * lookAhead, AHEAD_TIME, dt);
      ahead.y = Calc.damp(ahead.y, ((y - seen.y) / dt) * lookAhead, AHEAD_TIME, dt);
    }
    seen.x = x;
    seen.y = y;
  }

  #limit(): void {
    const { limits } = this;
    if (limits === null) return;
    const view = this.#view;
    view.x = keepInside(view.x, view.width, limits.x, limits.width);
    view.y = keepInside(view.y, view.height, limits.y, limits.height);
  }

  #shakeBy(dt: number): void {
    if (this.#shakes.length === 0) return;
    for (const shake of this.#shakes) {
      shake.time += dt;
      const left = 1 - shake.time / shake.duration;
      if (left <= 0) continue;
      const turn = shake.time * shake.frequency * 2 * Math.PI + shake.phase;
      // Two waves that don't fit together look like chance, but are the same at each frame rate.
      this.#view.x += shake.strength * left * (0.7 * Math.sin(turn) + 0.3 * Math.sin(turn * 1.73));
      this.#view.y += shake.strength * left * (0.7 * Math.cos(turn * 1.21) + 0.3 * Math.sin(turn * 2.37));
    }
    this.#shakes = this.#shakes.filter(({ time, duration }) => time < duration);
  }
}

/** Keeps a stretch of the given size around `center` between `start` and `start + length`. */
function keepInside(center: number, size: number, start: number, length: number): number {
  if (size >= length) return start + length / 2;
  return Math.min(Math.max(center, start + size / 2), start + length - size / 2);
}

/**
 * Moves `value` towards a target that went from `from` to `to` during `dt`, slowing down as it
 * gets near. It is the exact solution for a target with a steady speed, so the camera keeps the
 * same distance at each frame rate, and doesn't shake when the frame rate changes.
 */
function smooth(value: number, from: number, to: number, dt: number, smoothing: number): number {
  if (smoothing <= 0) return to;
  if (dt <= 0) return value;
  const lag = ((to - from) / dt) * smoothing;
  return to - lag + (value - from + lag) * Math.exp(-dt / smoothing);
}

/** It changes with the size of the picture. */
export function lensOf({ project, picture }: Pick<NodeContext, 'project' | 'picture'>): Lens {
  const { pixelsPerMeter } = project.world;
  return {
    pixelsPerMeter,
    snapsToPixels: project.rendering.snapToPixels,
    get width() {
      return picture.width / pixelsPerMeter;
    },
    get height() {
      return picture.height / pixelsPerMeter;
    },
  };
}

/** The textures that a renderer can draw on. */
const targets = new WeakSet<Texture>();

/** Lets cameras draw on a texture, which has to come from `createTarget` of the renderer. */
export function allowCameras(texture: Texture): Texture {
  targets.add(texture);
  return texture;
}

/** How far apart the lines are that nodes are drawn on, in meters, or 0 for none. */
export const gridOf = ({ project: { world, rendering } }: Pick<NodeContext, 'project'>): number =>
  rendering.snapToPixels ? 1 / world.pixelsPerMeter : 0;

export function makeCamera(def: CameraDef, owner: NodeState, at: Place, context: NodeContext): Camera {
  const camera = new Camera(lensOf(context), owner);
  camera.zoom = def.zoom ?? 1;
  camera.smoothing = def.smoothing ?? 0;
  camera.limits = def.limits ?? null;
  if (def.deadZone) [camera.deadZone.x, camera.deadZone.y] = def.deadZone;
  camera.followName = def.follow ?? null;
  for (const [index, name] of (def.layers ?? []).entries()) {
    if (!context.layers.has(name)) at.key('layers').index(index).fail(`"${name}" is not a layer of the project`, undefined, { kind: 'layer', name, known: [...context.layers.keys()] });
  }
  camera.layers = def.layers ?? null;
  if (def.texture !== undefined) {
    camera.texture = context.assets.liveTexture(def.texture);
    camera.textureFps = def.texture.fps ?? null;
    camera.transparent = def.texture.transparent ?? false;
  }
  return camera;
}
