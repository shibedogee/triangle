import type { Vec2 } from '../math.ts';
import type { Ways } from './nav-map.ts';
import { Frontier } from './nav-search.ts';

/** Convex polygons that lie side by side. Where they share a side, one can go from one to the other. */
export interface MeshShape {
  /** In meters. */
  readonly points: readonly (readonly [x: number, y: number])[];
  /** Each as the numbers of its points, all around. */
  readonly polygons: readonly (readonly number[])[];
}

export interface MeshPathOptions {
  /** Without a way, goes as near as possible. */
  readonly nearest?: boolean;
  /** So far beside the mesh the end can be, in meters. The way then ends at the edge of the mesh. */
  readonly reach?: number;
}

/** A place on the mesh, in the units of the mesh. */
interface Spot extends Vec2 {
  readonly polygon: number;
  /** How far it is from what was asked for. */
  readonly distance: number;
}

/** What can be seen from a corner: other corners, and how far they are. */
interface Links {
  readonly to: number[];
  readonly length: number[];
}

/** The mesh is in whole millimeters, in which it can be compared without mistakes from rounding. */
const PER_METER = 1000;
/** Nearer than this is the same place. */
const EXACT = 0.01;

/**
 * Finds the shortest ways over a mesh. Such a way is straight, apart from the corners of walls that
 * it goes around. So the search goes from corner to corner, and not from polygon to polygon: what a
 * corner sees is looked up once, by following its view through the sides that polygons share.
 */
export class MeshPaths {
  readonly #x: number[];
  readonly #y: number[];
  readonly #polygons: readonly number[][];
  /** By polygon and side, the polygon on the other side, or -1. */
  readonly #beside: readonly number[][];
  /** Around each polygon: left, top, right, bottom. */
  readonly #boxes: Float64Array;
  /** Polygons with the same number are connected. */
  readonly #islands: Int32Array;
  /** The points before and after each one along the edge of the mesh. -1 if a way never bends there. */
  readonly #before: Int32Array;
  readonly #after: Int32Array;
  /** One of the polygons around each point. */
  readonly #home: Int32Array;
  readonly #links: (Links | undefined)[];
  readonly #frontier = new Frontier();
  /** The last view in which a point was seen. */
  readonly #seen: Uint32Array;
  #views = 0;

  constructor({ points, polygons }: MeshShape) {
    this.#x = points.map(([x]) => Math.round(x * PER_METER));
    this.#y = points.map(([, y]) => Math.round(y * PER_METER));
    this.#polygons = polygons.map((polygon) => (this.#areaOf(polygon) < 0 ? [...polygon].reverse() : [...polygon]));
    const sides = new Map<string, number>();
    this.#polygons.forEach((polygon, index) => polygon.forEach((from, at) => sides.set(`${from} ${polygon[(at + 1) % polygon.length]}`, index)));
    this.#beside = this.#polygons.map((polygon) => polygon.map((from, at) => sides.get(`${polygon[(at + 1) % polygon.length]} ${from}`) ?? -1));
    this.#split();

    const count = this.#x.length;
    this.#home = new Int32Array(count).fill(-1);
    this.#before = new Int32Array(count).fill(-1);
    this.#after = new Int32Array(count).fill(-1);
    this.#polygons.forEach((polygon, index) => polygon.forEach((from, at) => {
      this.#home[from] = index;
      if (this.#beside[index]![at] !== -1) return;
      const to = polygon[(at + 1) % polygon.length]!;
      this.#after[from] = to;
      this.#before[to] = from;
    }));
    for (let point = 0; point < count; point++) {
      const [before, after] = [this.#before[point]!, this.#after[point]!];
      // A way can only bend around walls that stick out into the mesh.
      if (before < 0 || after < 0 || this.#turn(before, point, after) >= 0) this.#before[point] = this.#after[point] = -1;
    }
    this.#links = new Array<Links | undefined>(count);
    this.#seen = new Uint32Array(count);
    this.#boxes = this.#makeBoxes();
    this.#islands = this.#makeIslands();
  }

  #areaOf(polygon: readonly number[]): number {
    return polygon.reduce((sum, from, at) => {
      const to = polygon[(at + 1) % polygon.length]!;
      return sum + this.#x[from]! * this.#y[to]! - this.#x[to]! * this.#y[from]!;
    }, 0);
  }

  #turn(a: number, b: number, c: number): number {
    return (this.#x[b]! - this.#x[a]!) * (this.#y[c]! - this.#y[b]!) - (this.#y[b]! - this.#y[a]!) * (this.#x[c]! - this.#x[b]!);
  }

  /**
   * Where walls touch at a corner, polygons share a point, but nobody fits through. So such a point
   * becomes several, one for each group of polygons that are connected around it.
   */
  #split(): void {
    const around = new Map<number, number[]>();
    this.#polygons.forEach((polygon, index) => polygon.forEach((point) => {
      const list = around.get(point);
      if (list === undefined) around.set(point, [index]);
      else list.push(index);
    }));
    for (const [point, polygons] of around) {
      const left = new Set(polygons);
      for (let group = 0; left.size > 0; group++) {
        const own = [left.values().next().value!];
        left.delete(own[0]!);
        for (const index of own) {
          const polygon = this.#polygons[index]!;
          const at = polygon.indexOf(point);
          for (const side of [at, (at + polygon.length - 1) % polygon.length]) {
            const other = this.#beside[index]![side]!;
            if (left.delete(other)) own.push(other);
          }
        }
        if (group === 0) continue;
        const copy = this.#x.push(this.#x[point]!) - 1;
        this.#y.push(this.#y[point]!);
        for (const index of own) this.#polygons[index]![this.#polygons[index]!.indexOf(point)] = copy;
      }
    }
  }

  #makeBoxes(): Float64Array {
    const boxes = new Float64Array(this.#polygons.length * 4);
    this.#polygons.forEach((polygon, index) => {
      const [xs, ys] = [polygon.map((point) => this.#x[point]!), polygon.map((point) => this.#y[point]!)];
      boxes.set([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], index * 4);
    });
    return boxes;
  }

  #makeIslands(): Int32Array {
    const islands = new Int32Array(this.#polygons.length).fill(-1);
    for (let first = 0; first < islands.length; first++) {
      if (islands[first] !== -1) continue;
      const list = [first];
      islands[first] = first;
      for (const index of list) {
        for (const other of this.#beside[index]!) {
          if (other === -1 || islands[other] !== -1) continue;
          islands[other] = first;
          list.push(other);
        }
      }
    }
    return islands;
  }

  // Places

  /** The place on the mesh that is nearest to a point, on all of it or on one island. */
  #spotAt(x: number, y: number, island = -1): Spot | null {
    let best: Spot | null = null;
    let least = Infinity;
    const boxes = this.#boxes;
    for (let index = 0; index < this.#polygons.length; index++) {
      if (island !== -1 && this.#islands[index] !== island) continue;
      const at = index * 4;
      const awayX = Math.max(boxes[at]! - x, x - boxes[at + 2]!, 0);
      const awayY = Math.max(boxes[at + 1]! - y, y - boxes[at + 3]!, 0);
      if (awayX * awayX + awayY * awayY >= least * least) continue;
      const polygon = this.#polygons[index]!;
      let isInside = true;
      for (let side = 0; side < polygon.length; side++) {
        const [a, b] = [polygon[side]!, polygon[(side + 1) % polygon.length]!];
        const [dx, dy] = [this.#x[b]! - this.#x[a]!, this.#y[b]! - this.#y[a]!];
        const [px, py] = [x - this.#x[a]!, y - this.#y[a]!];
        if (dx * py - dy * px >= 0) continue;
        isInside = false;
        const along = Math.min(Math.max((px * dx + py * dy) / (dx * dx + dy * dy), 0), 1);
        const place = { x: this.#x[a]! + dx * along, y: this.#y[a]! + dy * along };
        const distance = Math.hypot(place.x - x, place.y - y);
        if (distance < least) {
          least = distance;
          best = { ...place, polygon: index, distance };
        }
      }
      if (isInside) return { x, y, polygon: index, distance: 0 };
    }
    return best;
  }

  contains(x: number, y: number): boolean {
    return (this.#spotAt(x * PER_METER, y * PER_METER)?.distance ?? Infinity) <= EXACT;
  }

  /** The place on the mesh that is nearest to a point, or null if the mesh is empty. */
  nearest(x: number, y: number): Vec2 | null {
    const spot = this.#spotAt(x * PER_METER, y * PER_METER);
    return spot && { x: spot.x / PER_METER, y: spot.y / PER_METER };
  }

  /** A place on the mesh, equally likely everywhere. Both numbers are from 0 to 1. */
  placeAt(pick: number, second: number): Vec2 | null {
    const triangles = this.#polygons.flatMap((polygon) => polygon.slice(2).map((c, index) => [polygon[0]!, polygon[index + 1]!, c] as const));
    let left = pick * triangles.reduce((sum, triangle) => sum + this.#areaOf(triangle), 0);
    for (const triangle of triangles) {
      const size = this.#areaOf(triangle);
      if (left > size && triangle !== triangles.at(-1)) {
        left -= size;
        continue;
      }
      // Folding one half of a parallelogram over the other keeps it even.
      const [u, v] = [Math.min(left / size, 1), second];
      const [s, t] = u + v > 1 ? [1 - u, 1 - v] : [u, v];
      const [a, b, c] = triangle;
      const mix = (list: readonly number[]): number => (list[a]! + (list[b]! - list[a]!) * s + (list[c]! - list[a]!) * t) / PER_METER;
      return { x: mix(this.#x), y: mix(this.#y) };
    }
    return null;
  }

  // Views

  /** Whether a way can bend at a corner when it comes from or goes on in this direction. */
  #isTaut(corner: number, dx: number, dy: number): boolean {
    const [before, after] = [this.#before[corner]!, this.#after[corner]!];
    const [x, y] = [this.#x[corner]!, this.#y[corner]!];
    const one = dx * (this.#y[before]! - y) - dy * (this.#x[before]! - x);
    const other = dx * (this.#y[after]! - y) - dy * (this.#x[after]! - x);
    // Between the two sides of the wall it would run into it, or away from it.
    return !((one > 0 && other < 0) || (one < 0 && other > 0));
  }

  /**
   * Looks around from a place, and finds the corners at which a way from there can go on. Returns
   * which of the `aims` can be seen, by their index.
   */
  #look(x: number, y: number, polygon: number, found: (corner: number, length: number) => void, aims: readonly Spot[] = []): number[] {
    const view = (this.#views += 1);
    const seen: number[] = [];
    const see = (point: number): void => {
      if (this.#before[point] === -1 || this.#seen[point] === view) return;
      const [dx, dy] = [this.#x[point]! - x, this.#y[point]! - y];
      if ((dx === 0 && dy === 0) || !this.#isTaut(point, dx, dy)) return;
      this.#seen[point] = view;
      found(point, Math.hypot(dx, dy));
    };
    // A place on a side is in both polygons, and one at a corner in all around it.
    const starts = [polygon];
    for (const index of starts) {
      const corners = this.#polygons[index]!;
      corners.forEach((a, side) => {
        see(a);
        const other = this.#beside[index]![side]!;
        if (other !== -1 && !starts.includes(other) && this.#isOnSide(x, y, a, corners[(side + 1) % corners.length]!)) starts.push(other);
      });
      aims.forEach((aim, at) => { if (aim.polygon === index) seen.push(at); });
    }
    // Which polygon comes next, from where, and the left and the right end of what can be seen of it.
    const next: number[] = [];
    const goThrough = (index: number, from: number, ax: number, ay: number, bx: number, by: number): void => {
      const corners = this.#polygons[index]!;
      const beside = this.#beside[index]!;
      for (let side = 0; side < corners.length; side++) {
        const other = beside[side]!;
        if (other === -1 || other === from || (from === -1 && starts.includes(other))) continue;
        const [c, d] = [corners[side]!, corners[side + 1 === corners.length ? 0 : side + 1]!];
        let [cx, cy, dx, dy] = [this.#x[c]! - x, this.#y[c]! - y, this.#x[d]! - x, this.#y[d]! - y];
        if (cx * dy - cy * dx <= 0) continue;
        if (from !== -1) {
          if (ax * cy - ay * cx < 0) [cx, cy] = [ax, ay];
          if (dx * by - dy * bx < 0) [dx, dy] = [bx, by];
          if (cx * dy - cy * dx <= 0) continue;
        }
        next.push(other, index, cx, cy, dx, dy);
      }
    };
    for (const index of starts) goThrough(index, -1, 0, 0, 0, 0);
    while (next.length > 0) {
      const [index, from, ax, ay, bx, by] = next.splice(-6) as [number, number, number, number, number, number];
      // A little more than what is really seen, for places at the very edge.
      const [slackA, slackB] = [-EXACT * Math.hypot(ax, ay), -EXACT * Math.hypot(bx, by)];
      const isSeen = (px: number, py: number): boolean => ax * py - ay * px >= slackA && px * by - py * bx >= slackB;
      for (const point of this.#polygons[index]!) if (this.#before[point] !== -1 && isSeen(this.#x[point]! - x, this.#y[point]! - y)) see(point);
      aims.forEach((aim, at) => { if (aim.polygon === index && !seen.includes(at) && isSeen(aim.x - x, aim.y - y)) seen.push(at); });
      goThrough(index, from, ax, ay, bx, by);
    }
    return seen;
  }

  #isOnSide(x: number, y: number, a: number, b: number): boolean {
    const [ax, ay] = [this.#x[a]!, this.#y[a]!];
    const [dx, dy] = [this.#x[b]! - ax, this.#y[b]! - ay];
    const length = Math.hypot(dx, dy);
    const along = ((x - ax) * dx + (y - ay) * dy) / length;
    return Math.abs((x - ax) * dy - (y - ay) * dx) <= EXACT * length && along >= -EXACT && along <= length + EXACT;
  }

  /** The corners at which a way can go on from another corner. */
  #linksOf(corner: number): Links {
    let links = this.#links[corner];
    if (links === undefined) {
      const [x, y] = [this.#x[corner]!, this.#y[corner]!];
      const [to, length]: [number[], number[]] = [[], []];
      this.#look(x, y, this.#home[corner]!, (other, far) => {
        if (!this.#isTaut(corner, this.#x[other]! - x, this.#y[other]! - y)) return;
        to.push(other);
        length.push(far);
      });
      links = this.#links[corner] = { to, length };
    }
    return links;
  }

  // Ways

  #placesOf(from: Readonly<Vec2>, start: Spot, corners: readonly number[], end: Readonly<Vec2>): Vec2[] {
    const path: Vec2[] = [{ x: from.x, y: from.y }];
    const add = (x: number, y: number): void => void path.push({ x: x / PER_METER, y: y / PER_METER });
    if (start.distance > EXACT) add(start.x, start.y);
    for (const corner of corners) add(this.#x[corner]!, this.#y[corner]!);
    add(end.x, end.y);
    return path;
  }

  /** The shortest way with both ends, or null if there is none. Who stands beside the mesh goes onto it first. */
  findPath(from: Readonly<Vec2>, to: Readonly<Vec2>, { nearest = false, reach = 0 }: MeshPathOptions = {}): Vec2[] | null {
    const start = this.#spotAt(from.x * PER_METER, from.y * PER_METER);
    let end = this.#spotAt(to.x * PER_METER, to.y * PER_METER);
    if (start === null || end === null) return null;
    const island = this.#islands[start.polygon]!;
    if (end.distance > reach * PER_METER + EXACT || this.#islands[end.polygon] !== island) {
      if (!nearest) return null;
      end = this.#spotAt(to.x * PER_METER, to.y * PER_METER, island)!;
    }
    const goal = this.#x.length;
    const { x, y } = end;
    const rest = (corner: number): number => Math.hypot(this.#x[corner]! - x, this.#y[corner]! - y);
    const frontier = this.#frontier;
    frontier.begin(goal + 1);
    const isSeen = this.#look(start.x, start.y, start.polygon, (corner, length) => frontier.reach(corner, length, -1, rest(corner)), [end]).length > 0;
    if (isSeen) return this.#placesOf(from, start, [], end);
    /** From here the end can be seen. */
    const last = new Map<number, number>();
    this.#look(x, y, end.polygon, (corner, length) => void last.set(corner, length));
    for (let at = frontier.next(); at >= 0 && at !== goal; at = frontier.next()) {
      const cost = frontier.costOf(at);
      const { to: others, length } = this.#linksOf(at);
      for (let index = 0; index < others.length; index++) {
        const other = others[index]!;
        frontier.reach(other, cost + length[index]!, at, rest(other));
      }
      const more = last.get(at);
      if (more !== undefined) frontier.reach(goal, cost + more, at, 0);
    }
    return frontier.costOf(goal) === Infinity ? null : this.#placesOf(from, start, frontier.trace(goal).slice(0, -1), end);
  }

  /** All ways to some goals, each to the one that is nearest by the way. */
  waysTo(goals: readonly Readonly<Vec2>[]): Ways {
    const ends = goals.map(({ x, y }) => this.#spotAt(x * PER_METER, y * PER_METER)).filter((spot) => spot !== null);
    const frontier = new Frontier();
    frontier.begin(this.#x.length);
    /** Which goal can be seen from a corner. */
    const endAt = new Map<number, Spot>();
    for (const end of ends) {
      this.#look(end.x, end.y, end.polygon, (corner, length) => { if (frontier.reach(corner, length, -1, 0)) endAt.set(corner, end); });
    }
    for (let at = frontier.next(); at >= 0; at = frontier.next()) {
      const cost = frontier.costOf(at);
      const { to, length } = this.#linksOf(at);
      for (let index = 0; index < to.length; index++) frontier.reach(to[index]!, cost + length[index]!, at, 0);
    }
    const find = (from: Readonly<Vec2>) => {
      const start = this.#spotAt(from.x * PER_METER, from.y * PER_METER);
      if (start === null) return null;
      let [first, end, cost] = [-1, null as Spot | null, Infinity];
      const seen = this.#look(start.x, start.y, start.polygon, (corner, length) => {
        const total = length + frontier.costOf(corner);
        if (total < cost) [first, cost] = [corner, total];
      }, ends);
      for (const index of seen) {
        const length = Math.hypot(ends[index]!.x - start.x, ends[index]!.y - start.y);
        if (length <= cost) [first, end, cost] = [-1, ends[index]!, length];
      }
      return cost === Infinity ? null : { start, first, end, cost: cost + start.distance };
    };
    return {
      distanceFrom: (x, y) => (find({ x, y })?.cost ?? Infinity) / PER_METER,
      pathFrom: (x, y) => {
        const found = find({ x, y });
        if (found === null) return null;
        const corners = found.first === -1 ? [] : frontier.trace(found.first).reverse();
        return this.#placesOf({ x, y }, found.start, corners, found.end ?? endAt.get(corners.at(-1)!)!);
      },
    };
  }
}
