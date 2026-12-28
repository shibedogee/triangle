import type { CameraView } from '../render/types.ts';
import { IDENTITY, type Placement, poseToLocal } from './affine.ts';
import { type Node2D, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import { drawnMatrix, place, refresh } from './transform.ts';

/** `x` and `y` are the top left corner. All values are in meters. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Shows the world around its node. The first camera in the scene is the one that is used. Without
 * a camera, the picture shows the world around (0, 0).
 */
export class Camera {
  /** The node to keep in the center. The camera's own node is moved along. */
  follow: Node2D | null = null;
  /**
   * How slowly the camera follows, in seconds: the time it takes to cover about two thirds of the
   * way to a node that stands still. 0 keeps the node in the center all the time.
   */
  smoothing = 0;
  /** The picture stays inside this part of the world. */
  limits: Rect | null = null;
  #zoom = 1;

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

/** Works out what part of the world to draw. */
export class CameraOperator {
  /** The size of the picture at zoom 1, in meters. */
  readonly #width: number;
  readonly #height: number;
  readonly #view: { -readonly [K in keyof CameraView]: CameraView[K] };
  readonly #local: Placement = { x: 0, y: 0, rotation: 0 };

  #active: NodeState | null = null;
  #target: Node2D | null = null;
  #targetX = 0;
  #targetY = 0;

  constructor(width: number, height: number) {
    this.#width = width;
    this.#height = height;
    this.#view = { x: 0, y: 0, width, height, rotation: 0 };
  }

  /** The result of the last update. It is one object that changes. */
  get view(): CameraView {
    return this.#view;
  }

  /** `alpha` is how far to draw moving bodies between the last two steps. */
  update(state: NodeState | null, dt: number, alpha: number): void {
    const view = this.#view;
    const zoom = state?.camera?.zoom ?? 1;
    view.width = this.#width / zoom;
    view.height = this.#height / zoom;
    if (state === null || state.camera === null) {
      this.#active = null;
      view.x = 0;
      view.y = 0;
      view.rotation = 0;
      return;
    }

    const { follow } = state.camera;
    if (follow?.alive) this.#follow(state, state.camera, follow, dt, alpha);
    else this.#target = null;
    const drawn = drawnMatrix(state, alpha);
    view.x = drawn.tx;
    view.y = drawn.ty;
    // The limits don't take rotation into account: they hold for a camera that isn't turned.
    view.rotation = Math.atan2(drawn.b, drawn.a);
    this.#limit(state.camera);
    this.#active = state;
  }

  #follow(state: NodeState, camera: Camera, target: Node2D, dt: number, alpha: number): void {
    const view = this.#view;
    const { tx, ty } = drawnMatrix(stateOf(target), alpha);
    // Following a target that is itself kept inside the limits lets the camera slow down before
    // it reaches them, and leave them without delay.
    view.x = tx;
    view.y = ty;
    this.#limit(camera);
    const { x, y } = view;
    if (this.#active === state) {
      const known = this.#target === target;
      const fromX = known ? this.#targetX : x;
      const fromY = known ? this.#targetY : y;
      const center = drawnMatrix(state, alpha);
      view.x = smooth(center.tx, fromX, x, dt, camera.smoothing);
      view.y = smooth(center.ty, fromY, y, dt, camera.smoothing);
    }
    this.#limit(camera);
    this.#target = target;
    this.#targetX = x;
    this.#targetY = y;

    // The parent as it is drawn, or a camera below a moving body would shake.
    const parent = state.parent === null ? IDENTITY : drawnMatrix(state.parent, alpha);
    const local = this.#local;
    if (!poseToLocal(local, parent, view)) return;
    refresh(state);
    place(state, local.x, local.y, state.rotation);
  }

  #limit({ limits }: Camera): void {
    if (limits === null) return;
    const view = this.#view;
    view.x = keepInside(view.x, view.width, limits.x, limits.width);
    view.y = keepInside(view.y, view.height, limits.y, limits.height);
  }
}
