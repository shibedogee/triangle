/** Lines in the world, and nodes that go along them. */
import { Curve, type CurvePlace, type PathPoint } from '../curve.ts';
import type { Vec2 } from '../math.ts';
import { type Affine, angleToWorld, apply } from './affine.ts';
import { arrayOf, boolean, type Check, fraction, number, object, oneOf, optional, pair, type Place, text } from './files/check.ts';
import type { Node2D, SceneNode } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks } from './parts.ts';
import { Signal, type Unsubscribe } from './signal.ts';
import { parentMatrix, placeInWorld, worldMatrix } from './transform.ts';

export type { PathPoint };

export interface PathDef {
  /** In meters from the node. */
  readonly points: readonly PathPoint[];
  /** Goes from the last point back to the first. Default false. */
  readonly closed?: boolean;
}

const checkCurved = object<Exclude<PathPoint, readonly [number, number]>>({
  at: pair(number),
  in: optional(pair(number)),
  out: optional(pair(number)),
});
const checkPoint: Check = (value, at) => {
  (Array.isArray(value) ? pair(number) : checkCurved)(value, at);
};

export const checkPath = object<PathDef>({ points: arrayOf(checkPoint, 1), closed: optional(boolean) });

/** A line through points, straight or curved. It can't be seen. */
export class Path {
  readonly #owner: NodeState;
  #points: readonly PathPoint[];
  #closed: boolean;
  #curve: Curve | null = null;

  constructor(owner: NodeState, { points, closed = false }: PathDef) {
    this.#owner = owner;
    this.#points = points;
    this.#closed = closed;
  }

  /** The line as it is measured, for the engine. */
  get curve(): Curve {
    return (this.#curve ??= new Curve(this.#points, this.#closed));
  }

  /** In meters from the node. To change the path, set another list. */
  get points(): readonly PathPoint[] {
    return this.#points;
  }

  set points(points: readonly PathPoint[]) {
    if (points.length === 0) throw new RangeError(`The path of "${this.#owner.name}" needs at least one point`);
    this.#points = [...points];
    this.#curve = null;
  }

  /** Goes from the last point back to the first. */
  get closed(): boolean {
    return this.#closed;
  }

  set closed(closed: boolean) {
    this.#closed = closed;
    this.#curve = null;
  }

  /** Meters from the start to the end, or once around, before the scale of the node. */
  get length(): number {
    return this.curve.length;
  }

  /** The place in the world at so many meters from the start. */
  pointAt(distance: number): Vec2 {
    const { x, y } = this.curve.placeAt(distance);
    return apply(worldMatrix(this.#owner), x, y);
  }

  /** Which way the path goes there, in the world, in radians. */
  angleAt(distance: number): number {
    return directionOf(worldMatrix(this.#owner), this.curve.placeAt(distance));
  }

  /** How many meters from the start the place is that is nearest to a point in the world. */
  nearest(x: number, y: number): number {
    const at = this.#owner.node2D.toLocal(x, y);
    return this.curve.nearest(at.x, at.y);
  }

  /** Points along the path in meters from the node, for `drawing.line`. */
  outline(): Vec2[] {
    return this.curve.outline();
  }
}

function directionOf({ a, b, c, d }: Readonly<Affine>, { dx, dy }: Readonly<CurvePlace>): number {
  return Math.atan2(b * dx + d * dy, a * dx + c * dy);
}

export function makePath(def: PathDef, owner: NodeState, _at: Place, _context: NodeContext): Path {
  return new Path(owner, def);
}

export interface FollowerDef {
  /**
   * The node with the path, by its name, or by its place in the scene as in `Level/Track`. Of several
   * the nearest one in the scene tree counts, so each copy of a prefab finds its own. By default the
   * parent.
   */
  readonly path?: string;
  /** m/s along the path. Below 0 it goes backwards. 0 leaves it to a script or a timeline. Default 2. */
  readonly speed?: number;
  /** Where it starts, from 0 to 1. Default 0. */
  readonly progress?: number;
  /** At the end it starts over, goes back (`pingPong`) or stays there (false). Default true. */
  readonly loop?: boolean | 'pingPong';
  /** Turns the node the way the path goes. Default false. */
  readonly rotate?: boolean;
  /** Default true. */
  readonly active?: boolean;
}

export const checkFollower = object<FollowerDef>({
  path: optional(text),
  speed: optional(number),
  progress: optional(fraction),
  loop: optional((value, at) => {
    if (typeof value !== 'boolean') oneOf('pingPong')(value, at);
  }),
  rotate: optional(boolean),
  active: optional(boolean),
});

/**
 * Takes its node along the path of another one. A body that isn't static is moved by its velocity,
 * so it pushes what is in its way and carries what stands on it.
 */
export class Follower implements PartHooks {
  /** m/s along the path. Below 0 it goes backwards. */
  speed = 2;
  /** Goes on along the path. While it is false, the node can be moved by other means. */
  active = true;
  /** Turns the node the way the path goes. */
  rotate = false;
  readonly #owner: NodeState;
  readonly #at: Place;
  readonly #name: string | null;
  readonly #finished = new Signal();
  #path: Node2D | null = null;
  #loop: boolean | 'pingPong' = true;
  #distance = 0;
  /** Where to begin on the path once it is known, from 0 to 1. */
  #start = 0;
  #way: 1 | -1 = 1;
  #isDone = false;
  /** The body still has the velocity that it got here. */
  #isPushed = false;

  constructor(owner: NodeState, at: Place, name: string | null) {
    this.#owner = owner;
    this.#at = at;
    this.#name = name;
  }

  link(find: (name: string) => SceneNode | null): void {
    const name = this.#name;
    if (this.#path !== null) return;
    if (name === null) {
      const above = this.#owner.parent?.node;
      if (above?.has('path')) this.path = above as Node2D;
      return;
    }
    const at = this.#at.key('path');
    const target = find(name) ?? at.fail(`names the node "${name}", which isn't in the scene`, undefined, { kind: 'node', name, known: [] });
    if (!target.has('path')) at.fail(`names the node "${name}", which has no path`);
    this.path = target as Node2D;
  }

  /** The node with the path, or null. A new one is followed from its start. */
  get path(): Node2D | null {
    return this.#path;
  }

  set path(path: Node2D | null) {
    if (path !== null && !path.has('path')) throw new Error(`"${path.name}" has no path to follow`);
    const { node, name } = this.#owner;
    for (let above: SceneNode | null = path; above !== null; above = above.parent) {
      if (above === node) throw new Error(`"${name}" can't follow the path of "${path!.name}", which moves with it`);
    }
    // Without a path it remembers how far it was.
    this.#start = this.#path === null || path === null ? this.progress : 0;
    this.#path = path;
    this.#isDone = false;
    if (path !== null) this.#distance = this.#start * path.path.length;
  }

  /** What it does at the end: starts over, goes back (`pingPong`) or stays there (false). */
  get loop(): boolean | 'pingPong' {
    return this.#loop;
  }

  set loop(loop: boolean | 'pingPong') {
    this.#loop = loop;
    this.#way = 1;
    this.#isDone = false;
  }

  get #length(): number {
    return this.#path?.alive && this.#path.has('path') ? this.#path.path.length : 0;
  }

  /** Meters from the start of the path. The node goes there with the next picture or step. */
  get distance(): number {
    return this.#distance;
  }

  set distance(distance: number) {
    if (!Number.isFinite(distance)) throw new RangeError(`"${this.#owner.name}" can't go ${distance} meters along a path`);
    this.#distance = this.#path?.path.curve.inside(distance) ?? Math.max(distance, 0);
    this.#isDone = false;
  }

  /** How far it is, from 0 to 1. */
  get progress(): number {
    const length = this.#length;
    return length === 0 ? this.#start : this.#distance / length;
  }

  set progress(progress: number) {
    this.#start = Math.min(Math.max(progress, 0), 1);
    if (this.#length > 0) this.distance = this.#start * this.#length;
  }

  /** Called when it comes to the end. With a `loop` it never does. */
  onFinish(listener: () => void): Unsubscribe {
    return this.#finished.on(listener);
  }

  #advance(dt: number): void {
    const length = this.#length;
    if (length === 0) return;
    let distance = this.#distance + this.speed * this.#way * dt;
    if (this.#loop === true) {
      if (distance < 0 || distance > length) distance = ((distance % length) + length) % length;
    } else if (this.#loop === 'pingPong') {
      // After a long break it doesn't go back and forth many times.
      if (distance > length || distance < 0) {
        const around = ((distance % (2 * length)) + 2 * length) % (2 * length);
        const isBack = around > length;
        distance = isBack ? 2 * length - around : around;
        this.#way = this.#way === 1 ? -1 : 1;
      }
    } else {
      const end = Math.min(Math.max(distance, 0), length);
      if (end !== distance && !this.#isDone) {
        this.#distance = end;
        this.#isDone = true;
        this.#finished.emit();
        return;
      }
      if (end === distance) this.#isDone = false;
      distance = end;
    }
    this.#distance = distance;
  }

  get #body(): NodeState['body'] {
    const { body } = this.#owner;
    return body !== null && body.alive && body.type !== 'static' ? body : null;
  }

  /** Puts the node on the path at once. */
  settle(): void {
    if (this.#length === 0) return;
    const { x, y, rotation } = this.#place();
    placeInWorld(this.#owner, x, y, rotation);
  }

  #place(): { x: number; y: number; rotation: number } {
    const state = this.#owner;
    const path = this.#path!;
    const { x, y } = path.path.pointAt(this.#distance);
    worldMatrix(state);
    if (!this.rotate) return { x, y, rotation: angleToWorld(parentMatrix(state), state.rotation) };
    return { x, y, rotation: path.path.angleAt(this.#distance) };
  }

  enter(): void {
    if (this.active) this.settle();
  }

  step(dt: number): void {
    const body = this.#body;
    if (body === null) return;
    if (this.active && this.#length > 0) {
      this.#advance(dt);
      const { x, y, rotation } = this.#place();
      body.moveTo(x, y, rotation);
      this.#isPushed = true;
    } else if (this.#isPushed) {
      // Without this it would go on in the same direction for ever.
      this.#isPushed = false;
      body.velocity.x = 0;
      body.velocity.y = 0;
      body.angularVelocity = 0;
    }
  }

  tick(dt: number): void {
    if (this.#body !== null || !this.active || this.#length === 0) return;
    this.#advance(dt);
    this.settle();
  }
}

export function makeFollower(def: FollowerDef, owner: NodeState, at: Place, _context: NodeContext): Follower {
  const follower = new Follower(owner, at, def.path ?? null);
  follower.speed = def.speed ?? 2;
  follower.loop = def.loop ?? true;
  follower.rotate = def.rotate ?? false;
  follower.active = def.active ?? true;
  follower.progress = def.progress ?? 0;
  return follower;
}
