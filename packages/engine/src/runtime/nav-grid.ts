import type { Rect, Vec2 } from '../math.ts';
import type { GridShape } from './files/tile-files.ts';
import { checkCost, type NavMap, type PathOptions, RouteMap, type Ways } from './nav-map.ts';
import { Frontier } from './nav-search.ts';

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

/** Steps to the cells around one: column, row. The first 4 are straight. */
const AROUND = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]] as const;
/** The same for hexagons, in even and in odd rows. */
const HEXAGONS = [
  [[1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1]],
  [[1, 0], [1, 1], [0, 1], [-1, 0], [0, -1], [1, -1]],
] as const;

/** So far around a place that is closed it looks for one that is open, in cells. */
const NEAR = 8;

/** Where the middles of cells are in the world, and how far it is to those around them. */
interface Layout {
  placeOf(index: number): Vec2;
  /** By step. For hexagons first those of the even rows, then those of the odd ones. */
  readonly lengths: readonly number[];
}

/** A map of where characters can go, made of cells. */
export class NavGrid implements NavMap {
  readonly #source: NavSource;
  #version: number;
  #changes = 0;
  /** The cells that it covers. */
  #left = 0;
  #top = 0;
  #columns = 0;
  #rows = 0;
  /** 1 for each cell that can't be walked on, row by row. */
  #closed = new Uint8Array(0);
  /** How slow each cell is. Null as long as all are the same. */
  #costs: Float32Array | null = null;
  /** What scripts decided, by column and row. It stays after `refresh`. */
  readonly #decided = new Map<string, { readonly column: number; readonly row: number; open?: boolean; cost?: number }>();
  #lowestCost = 1;
  readonly #frontier = new Frontier();

  constructor(source: NavSource) {
    this.#source = source;
    this.#version = source.version();
    this.#read();
  }

  /** Another number whenever the map has changed. */
  get changes(): number {
    this.#update();
    return this.#changes;
  }

  /** Looks at everything again. */
  #read(): void {
    const { x, y, width, height } = this.#source.area();
    this.#left = x;
    this.#top = y;
    this.#columns = width;
    this.#rows = height;
    this.#closed = new Uint8Array(width * height);
    this.#costs = null;
    this.#source.readWalls({ x, y, width, height }, this.#close);
    this.#decide();
  }

  readonly #close = (column: number, row: number): void => {
    const index = this.#indexOf(column, row);
    if (index >= 0) this.#closed[index] = 1;
  };

  /** Puts what scripts decided over what was read. */
  #decide(): void {
    this.#changes += 1;
    for (const { column, row, open, cost } of this.#decided.values()) {
      const index = this.#indexOf(column, row);
      if (index < 0) continue;
      if (open !== undefined) this.#closed[index] = open ? 0 : 1;
      if (cost !== undefined) (this.#costs ??= new Float32Array(this.#closed.length).fill(1))[index] = cost;
    }
  }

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
    return index >= 0 && this.#closed[index] === 0;
  }

  #costOf(column: number, row: number): number {
    return this.#costs === null ? 1 : (this.#costs[this.#indexOf(column, row)] ?? 1);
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
    this.#settle(x, y, { open });
  }

  /** Makes the cell at a place slower to cross. 1 is normal, and 3 is worth a detour. */
  setCost(x: number, y: number, cost: number): void {
    this.#settle(x, y, { cost: checkCost(cost, 'To close a cell use setOpen') });
    this.#lowestCost = Math.min(this.#lowestCost, cost);
  }

  #settle(x: number, y: number, what: { open?: boolean; cost?: number }): void {
    this.#update();
    const { x: column, y: row } = this.#cellAt(x, y);
    const key = `${column},${row}`;
    this.#decided.set(key, { ...this.#decided.get(key), column, row, ...what });
    const index = this.#indexOf(column, row);
    if (index < 0) return;
    this.#changes += 1;
    if (what.open !== undefined) this.#closed[index] = what.open ? 0 : 1;
    if (what.cost !== undefined) (this.#costs ??= new Float32Array(this.#closed.length).fill(1))[index] = what.cost;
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
      for (let column = left; column <= right; column++) this.#closed[this.#indexOf(column, row)] = 0;
    }
    this.#source.readWalls({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, this.#close);
    this.#decide();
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

    const layout = this.#layout();
    const goal = this.#source.centerOf(to.x, to.y);
    const lowest = this.#lowestCost;
    const rest = (index: number): number => {
      const { x, y } = layout.placeOf(index);
      return Math.hypot(x - goal.x, y - goal.y) * lowest;
    };
    const frontier = this.#frontier;
    frontier.begin(this.#closed.length);
    const first = this.#indexOf(start.x, start.y);
    frontier.reach(first, 0, -1, rest(first));
    const goalIndex = goalIsOpen ? this.#indexOf(to.x, to.y) : -1;
    const best = this.#explore(frontier, layout, diagonal, goalIndex, rest);
    if (best !== goalIndex && !nearest) return null;
    const cells = frontier.trace(best);
    return this.#pointsOf(layout, cells, cells.map((cell) => frontier.costOf(cell)), {
      from: { x: fromX, y: fromY },
      startsInside: start === from,
      to: best === goalIndex ? { x: toX, y: toY } : null,
      smooth,
    });
  }

  /** The ways from everywhere to one place, which a whole crowd can share. */
  routesTo(x: number, y: number, options: PathOptions = {}): RouteMap {
    return new RouteMap(this, [{ x, y }], (goals) => this.#waysTo(goals, options));
  }

  #waysTo(goals: readonly Vec2[], { diagonal = true, smooth = true }: PathOptions): Ways {
    const layout = this.#layout();
    const frontier = new Frontier();
    frontier.begin(this.#closed.length);
    /** What was asked for, by the cell in which it is. It isn't in the way if it is in a wall. */
    const ends = new Map<number, Vec2 | null>();
    for (const goal of goals) {
      const cell = this.#cellAt(goal.x, goal.y);
      const open = this.#openNear(cell);
      if (open === null) continue;
      const index = this.#indexOf(open.x, open.y);
      if (frontier.reach(index, 0, -1, 0)) ends.set(index, open === cell ? goal : null);
    }
    this.#explore(frontier, layout, diagonal, -1, () => 0);
    const startAt = (x: number, y: number) => {
      const from = this.#cellAt(x, y);
      const start = this.#openNear(from);
      const index = start === null ? -1 : this.#indexOf(start.x, start.y);
      return index < 0 || frontier.costOf(index) === Infinity ? null : { index, startsInside: start === from };
    };
    return {
      distanceFrom: (x, y) => {
        const start = startAt(x, y);
        return start === null ? Infinity : frontier.costOf(start.index);
      },
      pathFrom: (x, y) => {
        const start = startAt(x, y);
        if (start === null) return null;
        const cells = frontier.trace(start.index).reverse();
        const whole = frontier.costOf(start.index);
        return this.#pointsOf(layout, cells, cells.map((cell) => whole - frontier.costOf(cell)), {
          from: { x, y }, startsInside: start.startsInside, to: ends.get(cells.at(-1)!)!, smooth,
        });
      },
    };
  }

  /** The points of a way through these cells. `costs` is what it costs to get to each of them. */
  #pointsOf(
    layout: Layout,
    cells: readonly number[],
    costs: number[],
    { from, startsInside, to, smooth }: { from: Vec2; startsInside: boolean; to: Vec2 | null; smooth: boolean },
  ): Vec2[] {
    if (cells.length === 1 && startsInside && to !== null) return [from, { x: to.x, y: to.y }];
    const points = cells.map((cell) => layout.placeOf(cell));
    if (to !== null) points[points.length - 1] = { x: to.x, y: to.y };
    if (startsInside) points[0] = from;
    else {
      points.unshift(from);
      costs.unshift(-Infinity);
    }
    return smooth ? this.#smooth(points, costs, startsInside ? 0 : 1) : points;
  }

  /** Where the cells are now: a tilemap can have moved. */
  #layout(): Layout {
    const { shape } = this.#source;
    const middle = (column: number, row: number): Vec2 => this.#source.centerOf(this.#left + column, this.#top + row);
    const [first, right, below, below2] = [middle(0, 0), middle(1, 0), middle(0, 1), middle(0, 2)];
    const column = { x: right.x - first.x, y: right.y - first.y };
    const row = { x: (below2.x - first.x) / 2, y: (below2.y - first.y) / 2 };
    // Every second row of hexagons is moved to the side.
    const aside = { x: below.x - first.x - row.x, y: below.y - first.y - row.y };
    const columns = this.#columns;
    const placeOf = (index: number): Vec2 => {
      const y = Math.floor(index / columns);
      const x = index - y * columns;
      const odd = y & 1;
      return {
        x: first.x + x * column.x + y * row.x + odd * aside.x,
        y: first.y + x * column.y + y * row.y + odd * aside.y,
      };
    };
    const steps = shape === 'hexagonal' ? HEXAGONS.map((around, odd) => around.map(([dx, dy]) => ({ dx, dy, odd }))).flat() : AROUND.map(([dx, dy]) => ({ dx, dy, odd: 0 }));
    const lengths = steps.map(({ dx, dy, odd }) => {
      const from = this.#source.centerOf(0, odd);
      const to = this.#source.centerOf(dx, odd + dy);
      return Math.hypot(to.x - from.x, to.y - from.y);
    });
    return { placeOf, lengths };
  }

  /**
   * Goes on from the cells that the frontier has reached, until it comes to `goal`. Returns that cell,
   * or without a way there the one from which the least is left.
   */
  #explore(frontier: Frontier, { lengths }: Layout, diagonal: boolean, goal: number, rest: (index: number) => number): number {
    const isHexagonal = this.#source.shape === 'hexagonal';
    const count = isHexagonal ? 6 : diagonal ? 8 : 4;
    const closed = this.#closed;
    const costs = this.#costs;
    const columns = this.#columns;
    const rows = this.#rows;
    let best = -1;
    let bestRest = Infinity;
    for (let index = frontier.next(); index >= 0; index = frontier.next()) {
      if (index === goal) return index;
      const left = rest(index);
      if (left < bestRest) {
        best = index;
        bestRest = left;
      }
      const y = Math.floor(index / columns);
      const x = index - y * columns;
      const odd = isHexagonal ? ((this.#top + y) & 1) : 0;
      const steps = isHexagonal ? HEXAGONS[odd as 0 | 1] : AROUND;
      const before = frontier.costOf(index);
      for (let step = 0; step < count; step++) {
        const [dx, dy] = steps[step]!;
        const column = x + dx;
        const row = y + dy;
        if (column < 0 || row < 0 || column >= columns || row >= rows) continue;
        const next = index + dy * columns + dx;
        if (closed[next] === 1) continue;
        // Not between two walls that touch at a corner, and not around the corner of one.
        if (step >= 4 && !isHexagonal && (closed[index + dx] === 1 || closed[index + dy * columns] === 1)) continue;
        const slow = costs === null ? 1 : (costs[index]! + costs[next]!) / 2;
        const cost = before + lengths[odd * 6 + step]! * slow;
        if (cost < frontier.costOf(next)) frontier.reach(next, cost, index, rest(next));
      }
    }
    return best;
  }

  // Sight

  /** The cells on the line between two, one step at a time, by Bresenham's algorithm. */
  #line(from: Vec2, to: Vec2): Vec2[] {
    if (this.#source.shape === 'hexagonal') return hexagonsBetween(from, to);
    const cells: Vec2[] = [];
    const [dx, dy] = [Math.abs(to.x - from.x), Math.abs(to.y - from.y)];
    const [stepX, stepY] = [Math.sign(to.x - from.x), Math.sign(to.y - from.y)];
    let { x, y } = from;
    let error = dx - dy;
    for (;;) {
      cells.push({ x, y });
      if (x === to.x && y === to.y) return cells;
      const twice = 2 * error;
      if (twice > -dy) {
        error -= dy;
        x += stepX;
      }
      if (twice < dx) {
        error += dx;
        y += stepY;
      }
    }
  }

  /** The middle of each cell on the straight line between two places, with those of both ends. */
  lineOfCells(fromX: number, fromY: number, toX: number, toY: number): Vec2[] {
    return this.#line(this.#cellAt(fromX, fromY), this.#cellAt(toX, toY)).map(({ x, y }) => this.#source.centerOf(x, y));
  }

  /**
   * Whether no closed cell is on the straight line between two places. The cells of both ends don't
   * count, so a wall can be seen too. It is the same in both directions.
   */
  canSee(fromX: number, fromY: number, toX: number, toY: number): boolean {
    this.#update();
    const from = this.#cellAt(fromX, fromY);
    const to = this.#cellAt(toX, toY);
    if (this.#indexOf(from.x, from.y) < 0 || this.#indexOf(to.x, to.y) < 0) return false;
    // The line there and the one back can go through other cells, so it is always the same one.
    const isForward = from.y < to.y || (from.y === to.y && from.x <= to.x);
    const cells = isForward ? this.#line(from, to) : this.#line(to, from);
    const isHexagonal = this.#source.shape === 'hexagonal';
    for (let index = 1; index < cells.length; index++) {
      const [before, cell] = [cells[index - 1]!, cells[index]!];
      if (index < cells.length - 1 && !this.#isOpen(cell.x, cell.y)) return false;
      const isDiagonal = !isHexagonal && before.x !== cell.x && before.y !== cell.y;
      if (isDiagonal && !this.#isOpen(before.x, cell.y) && !this.#isOpen(cell.x, before.y)) return false;
    }
    return true;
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

/** The hexagons on the line between two. Counted along three axes, they are rounded like numbers. */
function hexagonsBetween(from: Vec2, to: Vec2): Vec2[] {
  const axes = ({ x, y }: Vec2): Vec2 => ({ x: x - (y - (y & 1)) / 2, y });
  const [a, b] = [axes(from), axes(to)];
  const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y), Math.abs(b.x + b.y - a.x - a.y));
  return Array.from({ length: steps + 1 }, (_, step) => {
    const part = steps === 0 ? 0 : step / steps;
    // A little aside, so that it never goes exactly between two.
    const x = a.x + (b.x - a.x) * part + 1e-6;
    const y = a.y + (b.y - a.y) * part + 2e-6;
    let [column, row] = [Math.round(x), Math.round(y)];
    const third = Math.round(-x - y);
    const [offX, offY, offThird] = [Math.abs(column - x), Math.abs(row - y), Math.abs(third + x + y)];
    if (offX > offY && offX > offThird) column = -row - third;
    else if (offY > offThird) row = -column - third;
    return { x: column + (row - (row & 1)) / 2, y: row };
  });
}
