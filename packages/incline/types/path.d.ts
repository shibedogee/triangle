import type { Node2D } from './node.js';
import type { Unsubscribe } from './events.js';
import type { Vec2 } from './math.js';

/**
 * A point of a path. `[x, y]` alone is a corner. `in` and `out` are the handles of a curve, as seen
 * from the point: the line comes in from the direction of `in` and leaves towards `out`.
 */
export type PathPoint =
  | readonly [x: number, y: number]
  | {
      readonly at: readonly [x: number, y: number];
      readonly in?: readonly [x: number, y: number];
      readonly out?: readonly [x: number, y: number];
    };

/** What a path is made from. */
export interface PathDef {
  /** In meters from the node. */
  readonly points: readonly PathPoint[];
  /** Goes from the last point back to the first. Default false. */
  readonly closed?: boolean;
}

/**
 * A line through points, straight or curved, such as the way of a guard. It can't be seen. Nodes with
 * a `Follower` go along it, and scripts can ask it for places.
 */
export interface Path {
  /** In meters from the node. To change the path, set another list. */
  points: readonly PathPoint[];
  /** Goes from the last point back to the first. */
  closed: boolean;
  /** Meters from the start to the end, or once around, before the scale of the node. */
  readonly length: number;
  /** The place in the world at so many meters from the start. */
  pointAt(distance: number): Vec2;
  /** Which way the path goes there, in the world, in radians. */
  angleAt(distance: number): number;
  /** How many meters from the start the place is that is nearest to a point in the world. */
  nearest(x: number, y: number): number;
  /** Points along the path in meters from the node, for `drawing.line`. */
  outline(): Vec2[];
}

/** What a follower is made from. */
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

/**
 * Takes its node along the path of another one. A body that isn't static is moved by its velocity,
 * so it pushes what is in its way and carries what stands on it.
 */
export interface Follower {
  /** The node with the path, or null. A new one is followed from its start. */
  path: Node2D | null;
  /** m/s along the path. Below 0 it goes backwards. */
  speed: number;
  /** Goes on along the path. While it is false, the node can be moved by other means. */
  active: boolean;
  /** Turns the node the way the path goes. */
  rotate: boolean;
  /** What it does at the end: starts over, goes back (`pingPong`) or stays there (false). */
  loop: boolean | 'pingPong';
  /** Meters from the start of the path. The node goes there with the next picture or step. */
  distance: number;
  /** How far it is, from 0 to 1. */
  progress: number;
  /** Called when it comes to the end. With a `loop` it never does. */
  onFinish(listener: () => void): Unsubscribe;
}
