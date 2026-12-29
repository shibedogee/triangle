import type { CategoryName } from './names.js';
import type { Node2D } from './node.js';
import type { Point, Rect, Vec2 } from './math.js';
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
  /** Whether to go diagonally. Only for grids. Default true, but never through the corner of a wall. */
  readonly diagonal?: boolean;
  /** Without a way, goes as near as possible instead of returning null. Default false. */
  readonly nearest?: boolean;
  /** Leaves out points that aren't needed to get around a corner. Only for grids. Default true. */
  readonly smooth?: boolean;
}

/** What every map of where characters can go has: a `NavGrid`, `NavPoints` and a `NavMesh`. */
export interface NavMap {
  /** Another number whenever the map has changed, so that you know when to look for a way again. */
  readonly changes: number;
  /**
   * The shortest way from one place to another as points in the world, or null if there is none. The
   * first point is the start and the last one the end. This is A*.
   */
  findPath(fromX: number, fromY: number, toX: number, toY: number, options?: PathOptions): Vec2[] | null;
  /**
   * The ways from everywhere to one place, which a whole crowd can share, for example with
   * `agent.follow`. This is Dijkstra's algorithm. Keep the result instead of asking each time.
   */
  routesTo(x: number, y: number, options?: PathOptions): RouteMap;
}

/**
 * The ways from everywhere on a map to one goal, or to the nearest of several. They are worked out once
 * when they are first needed, and again after the goals or the map have changed. Then each question is
 * answered at almost no cost, however many characters ask.
 */
export interface RouteMap {
  /** Where the ways lead. Everyone goes to the goal that is nearest by the way. Set a new list to change them. */
  get goals(): readonly Readonly<Vec2>[];
  set goals(goals: readonly Point[]);
  /** Another number whenever the goals or the map have changed. */
  readonly changes: number;
  /**
   * How long the way is from a place in the world, in meters. What is slow to cross counts for more.
   * Infinity if there is no way.
   */
  distanceFrom(x: number, y: number): number;
  /** The way from a place in the world, with that place first and the goal last. Null if there is none. */
  pathFrom(x: number, y: number): Vec2[] | null;
}

/** A map of square or hexagonal cells, such as the tiles of a tilemap. */
export interface NavGrid extends NavMap {
  /** Whether a place in the world can be walked on. */
  isOpen(x: number, y: number): boolean;
  /** Closes or opens the cell at a place in the world, for example for a door. */
  setOpen(x: number, y: number, open: boolean): void;
  /** Makes the cell at a place slower to cross. 1 is normal, and 3 is worth a detour. */
  setCost(x: number, y: number, cost: number): void;
  /** Looks at the static bodies again. What `setOpen` and `setCost` have said stays. */
  refresh(area?: Rect): void;
  /**
   * Whether nothing is in the way on the straight line of cells between two places. Both ends don't
   * count, so a character can stand in a closed cell. It is the same in both directions.
   */
  canSee(fromX: number, fromY: number, toX: number, toY: number): boolean;
  /** The middles of the cells on the straight line between two places, with both. This is Bresenham's line. */
  lineOfCells(fromX: number, fromY: number, toX: number, toY: number): Vec2[];
}

/** What a point of `NavPoints` is called: a word or a number of your own. */
export type PointId = string | number;

/** How two points are connected. */
export interface ConnectOptions {
  /** Only from the first point to the second, such as a ledge to jump down from. Default false. */
  readonly oneWay?: boolean;
  /** How slow it is: 1 is normal, and 3 is worth a detour. Default 1. */
  readonly cost?: number;
}

/**
 * A map of your own points and the lines between them, such as rooms and doors, streets, or platforms
 * and ladders. Ways only lead along the lines.
 */
export interface NavPoints extends NavMap {
  /** The names of all points. */
  readonly ids: PointId[];
  /** Whether there is a point with this name. */
  has(id: PointId): boolean;
  /** Adds a point at a place in the world. `cost` is as in `setCost`. */
  add(id: PointId, x: number, y: number, cost?: number): void;
  /** Takes a point out, with its connections. */
  remove(id: PointId): void;
  /** The place of a point in the world. */
  placeOf(id: PointId): Vec2;
  /** Puts a point somewhere else. It keeps its connections. */
  moveTo(id: PointId, x: number, y: number): void;
  /** Closes or opens a point, for example for a door. No way leads over a closed one. */
  setOpen(id: PointId, open: boolean): void;
  /** Whether ways can lead over a point. */
  isOpen(id: PointId): boolean;
  /** Makes the ways to and from a point slower. 1 is normal, and 3 is worth a detour. */
  setCost(id: PointId, cost: number): void;
  /** Connects two points, in both directions unless `oneWay` says otherwise. */
  connect(from: PointId, to: PointId, options?: ConnectOptions): void;
  /** Takes the connection between two points away, in both directions. */
  disconnect(from: PointId, to: PointId): void;
  /** The points that a point leads to. */
  connectionsOf(id: PointId): PointId[];
  /** The open point that is nearest to a place in the world, or null if there is none. */
  nearest(x: number, y: number): PointId | null;
  /** The names of the points from one to another by the shortest way, with both, or null without a way. */
  findRoute(from: PointId, to: PointId): PointId[] | null;
}

/** A mesh as the editor keeps it in the file. */
export interface BakedMesh {
  /** The corners of all polygons, in meters from the node. */
  readonly points: readonly (readonly [x: number, y: number])[];
  /** Convex polygons, as the numbers of their corners. */
  readonly polygons: readonly (readonly number[])[];
  /** Stands for everything that it was baked from, so that the editor sees when that has changed. */
  readonly from?: string;
}

/** What a navigation mesh is made from. */
export interface NavMeshDef {
  /** The corners of the area to walk in, in meters from the node. */
  readonly area: readonly (readonly [x: number, y: number])[];
  /** Keeps ways this many meters away from walls and from the edge of the area. Default 0.3. */
  readonly clearance?: number;
  /** Shapes of these categories are in the way. Only those of static bodies count. Default all. */
  readonly blockedBy?: readonly CategoryName[];
  /** The mesh that the editor has made. Without it, the game makes one when it first needs it. */
  readonly baked?: BakedMesh;
}

/**
 * An area to walk in, without what is in the way: static bodies and solid tiles, but no triggers and
 * nothing that lets characters through from one side. It is made of a few large polygons, so ways over
 * it are found quickly, and they are straight in every direction.
 *
 * The editor bakes it, so nothing has to be worked out when the game starts. It doesn't notice by itself
 * when walls change while the game runs: call `bake`.
 */
export interface NavMesh extends NavMap {
  /** The corners of the area to walk in, in meters from the node. Another one counts from the next `bake`. */
  area: readonly (readonly [x: number, y: number])[];
  /** Keeps ways this many meters away from walls. Another value counts from the next `bake`. */
  clearance: number;
  /** Shapes of these categories are in the way, or null for all. Counts from the next `bake`. */
  blockedBy: readonly CategoryName[] | null;
  /** Makes the mesh again from the static bodies that are there now, such as after a wall has fallen. */
  bake(): void;
  /** The convex polygons that it is made of, in meters from the node, for example to draw them. */
  readonly polygons: readonly (readonly Vec2[])[];
  /** Whether a place in the world is on the mesh. */
  isOpen(x: number, y: number): boolean;
  /** The place on the mesh that is nearest to one in the world, or null if the mesh is empty. */
  nearest(x: number, y: number): Vec2 | null;
  /** Any place on the mesh, for characters that wander about. Null if the mesh is empty. */
  randomPlace(): Vec2 | null;
}

/** Makes maps for finding a way. */
export declare const Navigation: {
  /** Makes a map from the static bodies of the running scene. */
  createGrid(options: NavGridOptions): NavGrid;
  /** Makes a map from a tilemap. Solid tiles are in the way. It follows when tiles change. */
  fromTilemap(tilemap: Tilemap): NavGrid;
  /** Makes an empty map for your own points. */
  createPoints(): NavPoints;
};

/** What an agent is made from. */
export interface AgentDef {
  /** m/s. Default 3. */
  readonly speed?: number;
  /** How near is near enough, in meters. Default 0.1. */
  readonly arriveDistance?: number;
  /** The node that it goes after from the start, by its name, or by its place in the scene as in `Level/Player`. */
  readonly chase?: string;
}

/**
 * Walks its node to a place by itself, around what is in the way. With a `Mover` or a body it
 * moves that, otherwise the node.
 */
export interface Agent {
  /**
   * The map that it uses: a grid, points or a navigation mesh. If it is null, it takes the navigation
   * mesh of the scene that it stands on or that is nearest. Without one it goes straight ahead.
   */
  map: NavMap | null;
  /** m/s. */
  speed: number;
  /** How near is near enough, in meters. */
  arriveDistance: number;
  /**
   * Goes to a place. The promise gives true on arrival, false if it can't or was sent elsewhere. When the
   * map changes on the way, it looks for another way.
   */
  goTo(x: number, y: number): Promise<boolean>;
  /** Goes after a node, and looks for a new way as it moves. Goes on until `stop`, `goTo` or `follow`. */
  chase(target: Node2D): void;
  /**
   * Goes where these routes lead, like everyone else who shares them. When their goals move, or it is
   * pushed away from there, it sets out again. Goes on until `stop`, `goTo` or `chase`.
   */
  follow(routes: RouteMap): void;
  /** Stays where it is. */
  stop(): void;
  /** Whether it is on its way. */
  readonly moving: boolean;
  /** The points it still has to pass. */
  readonly path: readonly Readonly<Vec2>[];
  /** Called when it arrives. When it chases a node, each time it catches up with it. */
  onArrive(listener: () => void): Unsubscribe;
}
