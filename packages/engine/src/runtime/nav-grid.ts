import type { Rect, Vec2 } from '../math.ts';
import type { GridShape } from './files/tile-files.ts';

/** How to look for a path. */
export interface PathOptions {
  /** Whether to go diagonally. Default true, but never through the corner of a wall. */
  readonly diagonal?: boolean;
  /** Without a way, goes as near as possible instead of returning null. Default false. */
  readonly nearest?: boolean;
  /** Leaves out points that aren't needed to get around a corner. Default true. */
  readonly smooth?: boolean;
}

/** Where the cells of a grid are in the world, and what is in them. */
export interface NavSource {
  readonly shape: GridShape;
  /** The cells that it covers now. */
  area(): Rect;
  /** Counted in cells, with parts of cells after the point for squares. */
  toGrid(x: number, y: number): Vec2;
  centerOf(column: number, row: number): Vec2;
  /** Whether something is in the way there. Asked once for each cell, and again after `refresh`. */
  readWalls(cells: Rect, close: (column: number, row: number) => void): void;
  /** Changes when the walls have changed. */
  version(): number;
}

/** A cell that was reached, for the list of those to go on from. */
interface Open {
  readonly index: number;
  readonly score: number;
}

/** Steps to the cells around one: column, row. The first 4 are straight. */
const AROUND = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]] as const;
/** The same for hexagons, in even and in odd rows. */
const HEXAGONS = [
  [[1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1]],
  [[1, 0], [1, 1], [0, 1], [-1, 0], [0, -1], [1, -1]],
] as const;

/** So far around a place that is closed it looks for one that is open, in cells. */
const NEAR = 8;

/** A map of where characters can go. */
export class NavGrid {
  readonly #source: NavSource;
  #version: number;
  /** The cells that it covers. */
  #left = 0;
  #top = 0;
  #columns = 0;
  #rows = 0;
  #walls = new Uint8Array(0);
  /** What scripts decided, by column and row: open, closed, and how slow. It stays after `refresh`. */
  readonly #decided = new Map<string, boolean>();
  readonly #costs = new Map<string, number>();
  #lowestCost = 1;

  constructor(source: NavSource) {
    this.#source = source;
    this.#version = source.version();
    this.#read();
  }

  /** Looks at everything again. */
  #read(): void {
    const { x, y, width, height } = this.#source.area();
    this.#left = x;
    this.#top = y;
    this.#columns = width;
    this.#rows = height;
    this.#walls = new Uint8Array(width * height);
    this.#source.readWalls({ x, y, width, height }, this.#close);
  }

  readonly #close = (column: number, row: number): void => {
    const index = this.#indexOf(column, row);
    if (index >= 0) this.#walls[index] = 1;
  };

  #update(): void {
    const version = this.#source.version();
    if (version === this.#version) return;
    this.#version = version;
    this.#read();
  }

  #indexOf(column: number, row: number): number {
    const x = column - this.#left;
    const y = row - this.#top;
    return x < 0 || y < 0 || x >= this.#columns || y >= this.#rows ? -1 : y * this.#columns + x;
  }

  #isOpen(column: number, row: number): boolean {
    const index = this.#indexOf(column, row);
    if (index < 0) return false;
    const decided = this.#decided.size === 0 ? undefined : this.#decided.get(`${column},${row}`);
    return decided ?? this.#walls[index] === 0;
  }

  #costOf(column: number, row: number): number {
    return this.#costs.size === 0 ? 1 : (this.#costs.get(`${column},${row}`) ?? 1);
  }

  #cellAt(x: number, y: number): Vec2 {
    const at = this.#source.toGrid(x, y);
    return { x: Math.floor(at.x), y: Math.floor(at.y) };
  }

  /** Whether a place in the world can be walked on. Outside of the map nothing can. */
  isOpen(x: number, y: number): boolean {
    this.#update();
    const cell = this.#cellAt(x, y);
    return this.#isOpen(cell.x, cell.y);
  }

  /** Closes or opens the cell at a place in the world, for example for a door. */
  setOpen(x: number, y: number, open: boolean): void {
    const cell = this.#cellAt(x, y);
    this.#decided.set(`${cell.x},${cell.y}`, open);
  }

  /** Makes the cell at a place slower to cross. 1 is normal, and 3 is worth a detour. */
  setCost(x: number, y: number, cost: number): void {
    if (!(cost > 0)) throw new RangeError(`A cost must be above 0, not ${cost}. To close a cell use setOpen`);
    const cell = this.#cellAt(x, y);
    this.#costs.set(`${cell.x},${cell.y}`, cost);
    this.#lowestCost = Math.min(this.#lowestCost, cost);
  }

  /** Looks at what is in the way again, everywhere or in a part of the world. */
  refresh(area?: Rect): void {
    if (area === undefined) {
      this.#read();
      return;
    }
    const corners = [
      this.#cellAt(area.x, area.y),
      this.#cellAt(area.x + area.width, area.y),
      this.#cellAt(area.x, area.y + area.height),
      this.#cellAt(area.x + area.width, area.y + area.height),
    ];
    const left = Math.max(Math.min(...corners.map(({ x }) => x)), this.#left);
    const top = Math.max(Math.min(...corners.map(({ y }) => y)), this.#top);
    const right = Math.min(Math.max(...corners.map(({ x }) => x)), this.#left + this.#columns - 1);
    const bottom = Math.min(Math.max(...corners.map(({ y }) => y)), this.#top + this.#rows - 1);
    if (right < left || bottom < top) return;
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) this.#walls[this.#indexOf(column, row)] = 0;
    }
    this.#source.readWalls({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, this.#close);
  }

  /** The open cell that is nearest to one, or null if there is none around it. */
  #openNear(cell: Vec2): Vec2 | null {
    if (this.#isOpen(cell.x, cell.y)) return cell;
    for (let reach = 1; reach <= NEAR; reach++) {
      let best: Vec2 | null = null;
      let bestDistance = Infinity;
      for (let y = -reach; y <= reach; y++) {
        for (let x = -reach; x <= reach; x++) {
          if (Math.max(Math.abs(x), Math.abs(y)) !== reach || !this.#isOpen(cell.x + x, cell.y + y)) continue;
          const distance = x * x + y * y;
          if (distance < bestDistance) {
            best = { x: cell.x + x, y: cell.y + y };
            bestDistance = distance;
          }
        }
      }
      if (best !== null) return best;
    }
    return null;
  }

  /**
   * The way from one place to another as points in the world, with both places. Null if there is
   * none. Who stands a little inside of a wall is led out of it first.
   */
  findPath(fromX: number, fromY: number, toX: number, toY: number, options: PathOptions = {}): Vec2[] | null {
    this.#update();
    const { diagonal = true, nearest = false, smooth = true } = options;
    const from = this.#cellAt(fromX, fromY);
    const to = this.#cellAt(toX, toY);
    const start = this.#openNear(from);
    const goalIsOpen = this.#isOpen(to.x, to.y);
    if (start === null || (!goalIsOpen && !nearest)) return null;
    const found = this.#search(start, to, diagonal, nearest);
    if (found === null) return null;

    const { cells, costs } = found;
    if (cells.length === 1 && start === from && goalIsOpen) return [{ x: fromX, y: fromY }, { x: toX, y: toY }];
    const points = cells.map(({ x, y }) => this.#source.centerOf(x, y));
    const last = cells.at(-1)!;
    const arrives = last.x === to.x && last.y === to.y;
    if (arrives) points[points.length - 1] = { x: toX, y: toY };
    if (start === from) points[0] = { x: fromX, y: fromY };
    else {
      points.unshift({ x: fromX, y: fromY });
      costs.unshift(-Infinity);
    }
    return smooth ? this.#smooth(points, costs, start === from ? 0 : 1) : points;
  }

  /** Looks for the cheapest way with A*. */
  #search(
    start: Vec2,
    goal: Vec2,
    diagonal: boolean,
    nearest: boolean,
  ): { cells: Vec2[]; costs: number[] } | null {
    const size = this.#columns * this.#rows;
    const costs = new Float64Array(size).fill(Infinity);
    const before = new Int32Array(size).fill(-1);
    const isDone = new Uint8Array(size);
    const target = this.#source.centerOf(goal.x, goal.y);
    const { shape } = this.#source;
    const cellOf = (index: number): Vec2 => ({
      x: this.#left + (index % this.#columns),
      y: this.#top + Math.floor(index / this.#columns),
    });
    const rest = (at: Vec2): number => Math.hypot(at.x - target.x, at.y - target.y) * this.#lowestCost;
    const heap = new Heap();
    const first = this.#indexOf(start.x, start.y);
    const goalIndex = this.#indexOf(goal.x, goal.y);
    costs[first] = 0;
    let best = first;
    let bestRest = rest(this.#source.centerOf(start.x, start.y));
    heap.push({ index: first, score: bestRest });
    for (let next = heap.pop(); next !== undefined; next = heap.pop()) {
      const { index } = next;
      if (isDone[index]) continue;
      isDone[index] = 1;
      if (index === goalIndex) {
        best = index;
        break;
      }
      const cell = cellOf(index);
      const at = this.#source.centerOf(cell.x, cell.y);
      const left = rest(at);
      if (left < bestRest) {
        best = index;
        bestRest = left;
      }
      const steps = shape === 'hexagonal' ? HEXAGONS[Math.abs(cell.y % 2) as 0 | 1] : AROUND;
      const count = shape === 'hexagonal' ? 6 : diagonal ? 8 : 4;
      for (let step = 0; step < count; step++) {
        const [dx, dy] = steps[step]!;
        const column = cell.x + dx;
        const row = cell.y + dy;
        if (!this.#isOpen(column, row)) continue;
        // Not between two walls that touch at a corner, and not around the corner of one.
        if (step >= 4 && shape !== 'hexagonal' && !(this.#isOpen(column, cell.y) && this.#isOpen(cell.x, row))) continue;
        const neighbor = this.#indexOf(column, row);
        if (isDone[neighbor]) continue;
        const place = this.#source.centerOf(column, row);
        const way = Math.hypot(place.x - at.x, place.y - at.y);
        const cost = costs[index]! + (way * (this.#costOf(cell.x, cell.y) + this.#costOf(column, row))) / 2;
        if (cost >= costs[neighbor]!) continue;
        costs[neighbor] = cost;
        before[neighbor] = index;
        heap.push({ index: neighbor, score: cost + rest(place) });
      }
    }
    if (best !== goalIndex && !nearest) return null;
    const cells: Vec2[] = [];
    const reached: number[] = [];
    for (let index = best; index >= 0; index = before[index]!) {
      cells.unshift(cellOf(index));
      reached.unshift(costs[index]!);
    }
    return { cells, costs: reached };
  }

  /** Leaves out points when the straight line between two others is open and no slower. */
  #smooth(points: readonly Vec2[], costs: readonly number[], fixed: number): Vec2[] {
    const path = points.slice(0, fixed + 1);
    let at = fixed;
    while (at < points.length - 1) {
      let next = at + 1;
      // The straight line to a far point is open less often, so it stops at the first that isn't.
      for (let far = at + 2; far < points.length; far++) {
        const cost = this.#lineCost(points[at]!, points[far]!);
        // The ends are not in the middle of their cells, so the way was a little longer or shorter.
        if (cost > (costs[far]! - costs[at]!) * 1.05 + 1e-6 && cost > this.#wayOf(points, at, far) + 1e-6) break;
        next = far;
      }
      path.push(points[next]!);
      at = next;
    }
    return path;
  }

  #wayOf(points: readonly Vec2[], from: number, to: number): number {
    let way = 0;
    for (let index = from; index < to; index++) way += this.#lineCost(points[index]!, points[index + 1]!);
    return way;
  }

  /** What it costs to go in a straight line, or Infinity if something is in the way. */
  #lineCost(from: Vec2, to: Vec2): number {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length === 0) return 0;
    if (this.#source.shape === 'hexagonal') return this.#sampledCost(from, to, length);
    // Goes from cell to cell along the line.
    const a = this.#source.toGrid(from.x, from.y);
    const b = this.#source.toGrid(to.x, to.y);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const stepX = Math.sign(dx);
    const stepY = Math.sign(dy);
    let column = Math.floor(a.x);
    let row = Math.floor(a.y);
    // The part of the line at which it comes to the next column and to the next row.
    let nextX = stepX === 0 ? Infinity : (column + (stepX > 0 ? 1 : 0) - a.x) / dx;
    let nextY = stepY === 0 ? Infinity : (row + (stepY > 0 ? 1 : 0) - a.y) / dy;
    let done = 0;
    let cost = 0;
    for (;;) {
      if (!this.#isOpen(column, row)) return Infinity;
      const until = Math.min(nextX, nextY, 1);
      cost += (until - done) * length * this.#costOf(column, row);
      done = until;
      if (done >= 1) return cost;
      if (Math.abs(nextX - nextY) < 1e-9) {
        // Exactly over a corner, where both sides have to be open.
        if (!this.#isOpen(column + stepX, row) || !this.#isOpen(column, row + stepY)) return Infinity;
        column += stepX;
        row += stepY;
        nextX += stepX / dx;
        nextY += stepY / dy;
      } else if (nextX < nextY) {
        column += stepX;
        nextX += stepX / dx;
      } else {
        row += stepY;
        nextY += stepY / dy;
      }
    }
  }

  #sampledCost(from: Vec2, to: Vec2, length: number): number {
    const one = this.#source.centerOf(0, 0);
    const other = this.#source.centerOf(1, 0);
    const steps = Math.ceil((length / Math.hypot(other.x - one.x, other.y - one.y)) * 8);
    let cost = 0;
    for (let step = 0; step <= steps; step++) {
      const part = step / steps;
      const { x, y } = this.#cellAt(from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part);
      if (!this.#isOpen(x, y)) return Infinity;
      cost += this.#costOf(x, y);
    }
    return (cost / (steps + 1)) * length;
  }
}

/** Gives back the one with the lowest score first. */
class Heap {
  readonly #items: Open[] = [];

  push(item: Open): void {
    const items = this.#items;
    let index = items.length;
    items.push(item);
    while (index > 0) {
      const above = (index - 1) >> 1;
      if (items[above]!.score <= item.score) break;
      items[index] = items[above]!;
      index = above;
    }
    items[index] = item;
  }

  pop(): Open | undefined {
    const items = this.#items;
    const first = items[0];
    const last = items.pop();
    if (last === undefined || items.length === 0) return first;
    let index = 0;
    for (;;) {
      let below = 2 * index + 1;
      if (below >= items.length) break;
      if (below + 1 < items.length && items[below + 1]!.score < items[below]!.score) below += 1;
      if (items[below]!.score >= last.score) break;
      items[index] = items[below]!;
      index = below;
    }
    items[index] = last;
    return first;
  }
}
