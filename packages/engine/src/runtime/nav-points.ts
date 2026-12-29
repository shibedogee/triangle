import type { Vec2 } from '../math.ts';
import { checkCost, type NavMap, type PathOptions, RouteMap, type Ways } from './nav-map.ts';
import { Frontier } from './nav-search.ts';

/** What a point is called: a word or a number of your own. */
export type PointId = string | number;

/** How two points are connected. */
export interface ConnectOptions {
  /** Only from the first point to the second, such as a ledge to jump down from. Default false. */
  readonly oneWay?: boolean;
  /** How slow it is: 1 is normal, and 3 is worth a detour. Default 1. */
  readonly cost?: number;
}

interface Point {
  readonly id: PointId;
  x: number;
  y: number;
  cost: number;
  open: boolean;
  /** The points that it leads to and those that lead to it, with the cost of the connection. */
  readonly leaving: Map<number, number>;
  readonly arriving: Map<number, number>;
}

/** The place on the lines between points that is nearest to a place in the world. */
interface Spot extends Vec2 {
  /** The ends of its line. Both are the same for a point without connections. */
  readonly a: number;
  readonly b: number;
  /** How far it is from `a` to `b`, from 0 to 1. */
  readonly along: number;
}

/** A place with what it costs to get there, or from there. */
type Step = readonly [place: number, cost: number];

const EXACT = 1e-9;

/** A map of points and the lines between them, such as rooms and doors, streets, or ladders. */
export class NavPoints implements NavMap {
  /** By number. The numbers of removed points are used again. */
  readonly #points: (Point | null)[] = [];
  readonly #numbers = new Map<PointId, number>();
  readonly #free: number[] = [];
  readonly #frontier = new Frontier();
  #changes = 0;
  /** The least that a meter costs anywhere. Null if it has to be looked up. */
  #lowest: number | null = null;

  /** Another number whenever the map has changed. */
  get changes(): number {
    return this.#changes;
  }

  #change(): void {
    this.#changes += 1;
    this.#lowest = null;
  }

  #numberOf(id: PointId): number {
    const number = this.#numbers.get(id);
    if (number === undefined) throw new Error(`There is no point ${JSON.stringify(id)}`);
    return number;
  }

  #get(id: PointId): Point {
    return this.#points[this.#numberOf(id)]!;
  }

  /** The names of all points. */
  get ids(): PointId[] {
    return [...this.#numbers.keys()];
  }

  has(id: PointId): boolean {
    return this.#numbers.has(id);
  }

  /** Adds a point at a place in the world. `cost` is as in `setCost`. */
  add(id: PointId, x: number, y: number, cost = 1): void {
    if (this.has(id)) throw new Error(`There is a point ${JSON.stringify(id)} already`);
    checkCost(cost, 'To close a point use setOpen');
    const number = this.#free.pop() ?? this.#points.length;
    this.#points[number] = { id, x, y, cost, open: true, leaving: new Map(), arriving: new Map() };
    this.#numbers.set(id, number);
    this.#change();
  }

  /** Takes a point out, with its connections. */
  remove(id: PointId): void {
    const number = this.#numberOf(id);
    const { leaving, arriving } = this.#points[number]!;
    for (const to of leaving.keys()) this.#points[to]!.arriving.delete(number);
    for (const from of arriving.keys()) this.#points[from]!.leaving.delete(number);
    this.#points[number] = null;
    this.#numbers.delete(id);
    this.#free.push(number);
    this.#change();
  }

  /** The place of a point in the world. */
  placeOf(id: PointId): Vec2 {
    const { x, y } = this.#get(id);
    return { x, y };
  }

  /** Puts a point somewhere else. It keeps its connections. */
  moveTo(id: PointId, x: number, y: number): void {
    Object.assign(this.#get(id), { x, y });
    this.#change();
  }

  /** Closes or opens a point, for example for a door. No way leads over a closed one. */
  setOpen(id: PointId, open: boolean): void {
    this.#get(id).open = open;
    this.#change();
  }

  /** Whether ways can lead over a point. */
  isOpen(id: PointId): boolean {
    return this.#get(id).open;
  }

  /** Makes the ways to and from a point slower. 1 is normal, and 3 is worth a detour. */
  setCost(id: PointId, cost: number): void {
    this.#get(id).cost = checkCost(cost, 'To close a point use setOpen');
    this.#change();
  }

  /** Connects two points, in both directions unless `oneWay` says otherwise. */
  connect(from: PointId, to: PointId, { oneWay = false, cost = 1 }: ConnectOptions = {}): void {
    const [a, b] = [this.#numberOf(from), this.#numberOf(to)];
    if (a === b) throw new Error(`The point ${JSON.stringify(from)} can't be connected to itself`);
    checkCost(cost, 'To take the connection away use disconnect');
    const join = (one: number, other: number): void => {
      this.#points[one]!.leaving.set(other, cost);
      this.#points[other]!.arriving.set(one, cost);
    };
    join(a, b);
    if (!oneWay) join(b, a);
    this.#change();
  }

  /** Takes the connection between two points away, in both directions. */
  disconnect(from: PointId, to: PointId): void {
    const [a, b] = [this.#numberOf(from), this.#numberOf(to)];
    for (const [one, other] of [[a, b], [b, a]] as const) {
      this.#points[one]!.leaving.delete(other);
      this.#points[other]!.arriving.delete(one);
    }
    this.#change();
  }

  /** The points that a point leads to. */
  connectionsOf(id: PointId): PointId[] {
    return [...this.#get(id).leaving.keys()].map((number) => this.#points[number]!.id);
  }

  /** The open point that is nearest to a place in the world, or null if there is none. */
  nearest(x: number, y: number): PointId | null {
    let best: Point | null = null;
    let bestDistance = Infinity;
    for (const point of this.#points) {
      if (!point?.open) continue;
      const distance = Math.hypot(point.x - x, point.y - y);
      if (distance < bestDistance) [best, bestDistance] = [point, distance];
    }
    return best?.id ?? null;
  }

  // Ways

  /** What a connection costs, or Infinity if it doesn't go that way. */
  #costOf(from: number, to: number): number {
    const [a, b] = [this.#points[from]!, this.#points[to]!];
    const cost = a.leaving.get(to);
    if (cost === undefined || !a.open || !b.open) return Infinity;
    return Math.hypot(b.x - a.x, b.y - a.y) * cost * ((a.cost + b.cost) / 2);
  }

  get #lowestCost(): number {
    if (this.#lowest === null) {
      let [point, line] = [Infinity, Infinity];
      for (const each of this.#points) {
        if (each === null) continue;
        point = Math.min(point, each.cost);
        for (const cost of each.leaving.values()) line = Math.min(line, cost);
      }
      this.#lowest = point === Infinity || line === Infinity ? 0 : point * line;
    }
    return this.#lowest;
  }

  /** Goes through the map from what the frontier has reached so far. Stops at `goal`. */
  #explore(frontier: Frontier, goal: number, rest: (point: Readonly<Vec2>) => number, last: readonly Step[] = []): number {
    let nearest = -1;
    let nearestRest = Infinity;
    for (let at = frontier.next(); at >= 0; at = frontier.next()) {
      if (at === goal) break;
      const point = this.#points[at]!;
      const left = rest(point);
      if (left < nearestRest) [nearest, nearestRest] = [at, left];
      const cost = frontier.costOf(at);
      for (const to of point.leaving.keys()) {
        const more = this.#costOf(at, to);
        if (more < Infinity) frontier.reach(to, cost + more, at, rest(this.#points[to]!));
      }
      for (const [from, more] of last) if (from === at) frontier.reach(goal, cost + more, at, 0);
    }
    return nearest;
  }

  /** The names of the points from one to another by the shortest way, with both, or null. */
  findRoute(from: PointId, to: PointId): PointId[] | null {
    const [start, goal] = [this.#numberOf(from), this.#numberOf(to)];
    const end = this.#points[goal]!;
    if (!this.#points[start]!.open || !end.open) return null;
    const frontier = this.#frontier;
    frontier.begin(this.#points.length);
    const rest = ({ x, y }: Readonly<Vec2>): number => Math.hypot(end.x - x, end.y - y) * this.#lowestCost;
    frontier.reach(start, 0, -1, rest(this.#points[start]!));
    this.#explore(frontier, goal, rest);
    return frontier.costOf(goal) === Infinity ? null : frontier.trace(goal).map((number) => this.#points[number]!.id);
  }

  /** The place on the open lines and points that is nearest to a place in the world. */
  #spotAt(x: number, y: number): Spot | null {
    let best: Spot | null = null;
    let bestDistance = Infinity;
    const offer = (spot: Spot): void => {
      const distance = Math.hypot(spot.x - x, spot.y - y);
      if (distance < bestDistance) [best, bestDistance] = [spot, distance];
    };
    this.#points.forEach((point, a) => {
      if (!point?.open) return;
      for (const b of point.leaving.keys()) {
        const to = this.#points[b]!;
        // A line that goes both ways is looked at once.
        if (!to.open || (b < a && to.leaving.has(a))) continue;
        const [dx, dy] = [to.x - point.x, to.y - point.y];
        const along = Math.min(Math.max(((x - point.x) * dx + (y - point.y) * dy) / (dx * dx + dy * dy || 1), 0), 1);
        offer({ x: point.x + dx * along, y: point.y + dy * along, a, b, along });
      }
      offer({ x: point.x, y: point.y, a, b: a, along: 0 });
    });
    return best;
  }

  /** The points that one can get to from a spot, or with `isGoal` from which one can get to it. */
  #stepsAt({ a, b, along }: Spot, isGoal: boolean): Step[] {
    if (a === b) return [[a, 0]];
    const steps: Step[] = [];
    for (const [end, other, part] of [[a, b, along], [b, a, 1 - along]] as const) {
      // Whoever stands on a point can leave it by all of its lines.
      if (part < EXACT) steps.push([end, 0]);
      else {
        const cost = isGoal ? this.#costOf(end, other) : this.#costOf(other, end);
        if (cost < Infinity) steps.push([end, cost * part]);
      }
    }
    return steps;
  }

  /** What it costs from one spot to another on the same line, or Infinity. */
  #directCost(from: Spot, to: Spot): number {
    if (from.a !== to.a || from.b !== to.b) return Infinity;
    if (from.a === from.b || from.along === to.along) return 0;
    const [a, b] = from.along < to.along ? [from.a, from.b] : [from.b, from.a];
    return this.#costOf(a, b) * Math.abs(to.along - from.along);
  }

  #placesOf(from: Readonly<Vec2>, spot: Spot, numbers: readonly number[], end: readonly Readonly<Vec2>[]): Vec2[] {
    const path: Vec2[] = [{ x: from.x, y: from.y }];
    for (const { x, y } of [spot, ...numbers.map((number) => this.#points[number]!), ...end]) {
      const last = path.at(-1)!;
      if (Math.hypot(last.x - x, last.y - y) > EXACT) path.push({ x, y });
    }
    // The way is never only one point, even if it ends where it begins.
    return path.length === 1 ? [path[0]!, { ...path[0]! }] : path;
  }

  /**
   * The way from one place to another as points in the world, with both places. It goes to the
   * nearest place on a line first, and leaves the lines where they are nearest to the end.
   */
  findPath(fromX: number, fromY: number, toX: number, toY: number, { nearest = false }: PathOptions = {}): Vec2[] | null {
    const [start, end] = [this.#spotAt(fromX, fromY), this.#spotAt(toX, toY)];
    if (start === null || end === null) return null;
    const goal = this.#points.length;
    const frontier = this.#frontier;
    frontier.begin(goal + 1);
    const lowest = this.#lowestCost;
    const rest = ({ x, y }: Readonly<Vec2>): number => Math.hypot(end.x - x, end.y - y) * lowest;
    const direct = this.#directCost(start, end);
    if (direct < Infinity) frontier.reach(goal, direct, -1, 0);
    for (const [number, cost] of this.#stepsAt(start, false)) frontier.reach(number, cost, -1, rest(this.#points[number]!));
    const best = this.#explore(frontier, goal, rest, this.#stepsAt(end, true));
    const from = { x: fromX, y: fromY };
    if (frontier.costOf(goal) < Infinity) {
      return this.#placesOf(from, start, frontier.trace(goal).slice(0, -1), [end, { x: toX, y: toY }]);
    }
    return nearest ? this.#placesOf(from, start, best < 0 ? [] : frontier.trace(best), []) : null;
  }

  /** The ways from everywhere to one place, which a whole crowd can share. */
  routesTo(x: number, y: number, _options?: PathOptions): RouteMap {
    return new RouteMap(this, [{ x, y }], (goals) => this.#waysTo(goals));
  }

  #waysTo(goals: readonly Vec2[]): Ways {
    const frontier = new Frontier();
    frontier.begin(this.#points.length);
    const ends = goals.flatMap((goal) => {
      const spot = this.#spotAt(goal.x, goal.y);
      return spot === null ? [] : [{ goal, spot }];
    });
    /** Which goal comes after a point from which one can go straight to it. */
    const endAt = new Map<number, (typeof ends)[number]>();
    for (const end of ends) {
      for (const [number, cost] of this.#stepsAt(end.spot, true)) if (frontier.reach(number, cost, -1, 0)) endAt.set(number, end);
    }
    for (let at = frontier.next(); at >= 0; at = frontier.next()) {
      const cost = frontier.costOf(at);
      for (const from of this.#points[at]!.arriving.keys()) {
        const more = this.#costOf(from, at);
        if (more < Infinity) frontier.reach(from, cost + more, at, 0);
      }
    }
    const find = (x: number, y: number) => {
      const spot = this.#spotAt(x, y);
      if (spot === null) return null;
      let [first, end, cost] = [-1, null as (typeof ends)[number] | null, Infinity];
      for (const each of ends) {
        const direct = this.#directCost(spot, each.spot);
        if (direct < cost) [end, cost] = [each, direct];
      }
      for (const [number, more] of this.#stepsAt(spot, false)) {
        const total = more + frontier.costOf(number);
        if (total < cost) [first, end, cost] = [number, null, total];
      }
      return cost === Infinity ? null : { spot, first, end, cost };
    };
    return {
      distanceFrom: (x, y) => find(x, y)?.cost ?? Infinity,
      pathFrom: (x, y) => {
        const found = find(x, y);
        if (found === null) return null;
        const numbers = found.first < 0 ? [] : frontier.trace(found.first).reverse();
        const { spot, goal } = found.end ?? endAt.get(numbers.at(-1)!)!;
        return this.#placesOf({ x, y }, found.spot, numbers, [spot, goal]);
      },
    };
  }
}
