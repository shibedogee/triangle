import type { CategoryName } from './names.js';
import type { Node2D } from './node.js';
import type { Rect, Vec2 } from './math.js';
import type { Tilemap } from './tilemap.js';
import type { Unsubscribe } from './events.js';

/** What a `NavGrid` is made from. */
export interface NavGridOptions {
  /** The part of the world to cover. */
  readonly area: Rect;
  /** Meters per cell. Smaller is more exact and slower. */
  readonly cellSize: number;
  /** Bodies of these categories are in the way. Only static ones count. Default all. */
  readonly blockedBy?: readonly CategoryName[];
  /** Keeps paths this many meters away from walls. Default 0. */
  readonly clearance?: number;
}

/** How to look for a path. */
export interface PathOptions {
  /** Whether to go diagonally. Default true, but never through the corner of a wall. */
  readonly diagonal?: boolean;
  /** Without a way, goes as near as possible instead of returning null. Default false. */
  readonly nearest?: boolean;
  /** Leaves out points that aren't needed to get around a corner. Default true. */
  readonly smooth?: boolean;
}

/** A map of where characters can go. */
export interface NavGrid {
  /**
   * The way from one place to another as points in the world, or null if there is none. The first
   * point is the start and the last one the end.
   */
  findPath(fromX: number, fromY: number, toX: number, toY: number, options?: PathOptions): Vec2[] | null;
  /** Whether a place in the world can be walked on. */
  isOpen(x: number, y: number): boolean;
  /** Closes or opens the cell at a place in the world, for example for a door. */
  setOpen(x: number, y: number, open: boolean): void;
  /** Makes the cell at a place slower to cross. 1 is normal, and 3 is worth a detour. */
  setCost(x: number, y: number, cost: number): void;
  /** Looks at the static bodies again. */
  refresh(area?: Rect): void;
}

/** Makes maps for finding a way. */
export declare const Navigation: {
  /** Makes a map from the static bodies of the running scene. */
  createGrid(options: NavGridOptions): NavGrid;
  /** Makes a map from a tilemap. Solid tiles are in the way. It follows when tiles change. */
  fromTilemap(tilemap: Tilemap): NavGrid;
};

/** What an agent is made from. */
export interface AgentDef {
  /** m/s. Default 3. */
  readonly speed?: number;
  /** How near is near enough, in meters. Default 0.1. */
  readonly arriveDistance?: number;
}

/**
 * Walks its node to a place by itself, around what is in the way. With a `Mover` or a body it
 * moves that, otherwise the node.
 */
export interface Agent {
  /** The map that it uses. Without one it goes straight ahead. */
  grid: NavGrid | null;
  /** m/s. */
  speed: number;
  /** How near is near enough, in meters. */
  arriveDistance: number;
  /** Goes to a place. The promise gives true on arrival, false if it can't or was sent elsewhere. */
  goTo(x: number, y: number): Promise<boolean>;
  /** Goes after a node, and looks for a new way as it moves. Goes on until `stop` or `goTo`. */
  chase(target: Node2D): void;
  /** Stays where it is. */
  stop(): void;
  /** Whether it is on its way. */
  readonly moving: boolean;
  /** The points it still has to pass. */
  readonly path: readonly Readonly<Vec2>[];
  /** Called when it arrives. When it chases a node, each time it catches up with it. */
  onArrive(listener: () => void): Unsubscribe;
}
