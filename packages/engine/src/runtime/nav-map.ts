import { type Point, toVec2, type Vec2 } from '../math.ts';

/** How to look for a path. */
export interface PathOptions {
  /** Whether to go diagonally. Only for grids. Default true, but never through the corner of a wall. */
  readonly diagonal?: boolean;
  /** Without a way, goes as near as possible instead of returning null. Default false. */
  readonly nearest?: boolean;
  /** Leaves out points that aren't needed to get around a corner. Only for grids. Default true. */
  readonly smooth?: boolean;
}

/** A map of where characters can go: a grid, a game's own points, or a navigation mesh. */
export interface NavMap {
  /** Another number whenever the map has changed, so that ways can be looked up again. */
  readonly changes: number;
  /**
   * The shortest way from one place to another as points in the world, or null if there is none. The
   * first point is the start and the last one the end.
   */
  findPath(fromX: number, fromY: number, toX: number, toY: number, options?: PathOptions): Vec2[] | null;
  /** The ways from everywhere to one place, which a whole crowd can share. */
  routesTo(x: number, y: number, options?: PathOptions): RouteMap;
}

/** All ways to some goals, once they are worked out. */
export interface Ways {
  distanceFrom(x: number, y: number): number;
  pathFrom(x: number, y: number): Vec2[] | null;
}

/**
 * The ways from everywhere on a map to one goal, or to the nearest of several. They are worked out
 * once, with Dijkstra's algorithm, and then a whole crowd can ask for them at almost no cost.
 */
export class RouteMap {
  readonly #map: Pick<NavMap, 'changes'>;
  readonly #work: (goals: readonly Vec2[]) => Ways;
  #goals: readonly Readonly<Vec2>[];
  #ways: Ways | null = null;
  /** The state of the map for which the ways were worked out. */
  #workedOut = -1;
  #moves = 0;

  constructor(map: Pick<NavMap, 'changes'>, goals: readonly Point[], work: (goals: readonly Vec2[]) => Ways) {
    this.#map = map;
    this.#work = work;
    this.#goals = goals.map(toVec2);
  }

  /** Where the ways lead. Each starts out for the goal that is nearest by the way. */
  get goals(): readonly Readonly<Vec2>[] {
    return this.#goals;
  }

  set goals(goals: readonly Point[]) {
    this.#goals = goals.map(toVec2);
    this.#ways = null;
    this.#moves += 1;
  }

  /** Another number whenever the goals or the map have changed. */
  get changes(): number {
    return this.#map.changes + this.#moves;
  }

  get #now(): Ways {
    const { changes } = this.#map;
    if (this.#ways === null || this.#workedOut !== changes) {
      this.#ways = this.#work(this.#goals);
      this.#workedOut = changes;
    }
    return this.#ways;
  }

  /** How long the way is from a place in the world, in meters. What is slow to cross counts for more. Infinity without a way. */
  distanceFrom(x: number, y: number): number {
    return this.#now.distanceFrom(x, y);
  }

  /** The way from a place in the world, with that place first and the goal last. Null if there is none. */
  pathFrom(x: number, y: number): Vec2[] | null {
    return this.#now.pathFrom(x, y);
  }
}

/** Throws an error unless a cost makes sense. */
export function checkCost(cost: number, instead: string): number {
  if (cost > 0 && cost < Infinity) return cost;
  throw new RangeError(`A cost must be above 0, not ${cost}. ${instead}`);
}
