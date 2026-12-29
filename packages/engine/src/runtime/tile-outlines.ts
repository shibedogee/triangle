import type { Vec2 } from '../math.ts';

/** A line around tiles that lie next to each other. Clockwise on screen, so what is solid is inside. */
export interface TileOutline {
  readonly points: readonly Vec2[];
  /** False if it goes on in another part of the map. */
  readonly loop: boolean;
}

interface Side {
  readonly from: Vec2;
  readonly to: Vec2;
}

const keyOf = ({ x, y }: Vec2): string => `${Math.round(x * 8192)},${Math.round(y * 8192)}`;

/**
 * Joins the outlines of tiles into those of whole areas. A body that slides over tiles would get
 * stuck at the seams between them otherwise. Each outline goes clockwise. `around` has the tiles
 * next to these: where they touch, nothing is needed either.
 */
export function joinOutlines(tiles: Iterable<readonly Vec2[]>, around: Iterable<readonly Vec2[]>): TileOutline[] {
  const sides = new Map<string, Side>();
  // Where two tiles touch, the side of one goes the other way as that of the other.
  const visit = (outline: readonly Vec2[], isOwn: boolean): void => {
    outline.forEach((from, index) => {
      const to = outline[(index + 1) % outline.length]!;
      const start = keyOf(from);
      const end = keyOf(to);
      if (start !== end && !sides.delete(`${end} ${start}`) && isOwn) sides.set(`${start} ${end}`, { from, to });
    });
  };
  for (const outline of tiles) visit(outline, true);
  for (const outline of around) visit(outline, false);

  const leaving = new Map<string, Side[]>();
  const arriving = new Map<string, number>();
  for (const side of sides.values()) {
    const start = keyOf(side.from);
    const list = leaving.get(start);
    if (list === undefined) leaving.set(start, [side]);
    else list.push(side);
    const end = keyOf(side.to);
    arriving.set(end, (arriving.get(end) ?? 0) + 1);
  }

  const outlines: TileOutline[] = [];
  const follow = (first: Side): void => {
    const points = [first.from];
    const start = keyOf(first.from);
    let side = first;
    for (;;) {
      points.push(side.to);
      const end = keyOf(side.to);
      const list = leaving.get(end) ?? [];
      const next = end === start && !leaving.has(start) ? undefined : take(list, side);
      if (list.length === 0) leaving.delete(end);
      if (next === undefined) break;
      side = next;
    }
    const loop = keyOf(points.at(-1)!) === start;
    if (loop) points.pop();
    outlines.push({ points: straighten(points, loop), loop });
  };
  // First those that begin where nothing arrives, because the others are closed.
  for (const [start, list] of [...leaving]) {
    while (list.length > (arriving.get(start) ?? 0)) {
      const side = list.pop()!;
      if (list.length === 0) leaving.delete(start);
      follow(side);
    }
  }
  for (const [start, list] of [...leaving]) {
    while (list.length > 0) {
      const side = list.pop()!;
      if (list.length === 0) leaving.delete(start);
      follow(side);
    }
  }
  return outlines;
}

/** Where tiles touch at a corner only, turning right as far as possible stays at the same tile. */
function take(list: Side[], { from, to }: Side): Side | undefined {
  let best = -1;
  let bestTurn = -Infinity;
  list.forEach((side, index) => {
    const ax = to.x - from.x;
    const ay = to.y - from.y;
    const bx = side.to.x - side.from.x;
    const by = side.to.y - side.from.y;
    const turn = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
    if (turn > bestTurn) {
      best = index;
      bestTurn = turn;
    }
  });
  return best < 0 ? undefined : list.splice(best, 1)[0];
}

/** Leaves out points in the middle of a straight line. */
function straighten(points: readonly Vec2[], loop: boolean): Vec2[] {
  return points.filter((point, index) => {
    const before = points[index - 1] ?? (loop ? points.at(-1) : undefined);
    const after = points[index + 1] ?? (loop ? points[0] : undefined);
    if (before === undefined || after === undefined) return true;
    const cross = (point.x - before.x) * (after.y - point.y) - (point.y - before.y) * (after.x - point.x);
    return Math.abs(cross) > 1e-9;
  });
}
