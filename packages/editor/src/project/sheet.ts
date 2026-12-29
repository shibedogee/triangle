/** What the animation editor does to `.sheet` files: the frames of animations, and how an image is cut. Nothing here needs a page. */
import type { AnimationDef, SheetFile, SliceDef } from 'triangle/files';

/** A number of the grid, the name of a part, or a rectangle. */
export type Picture = AnimationDef['frames'][number];
export type Rect = Exclude<Picture, number | string>;
export type Grid = NonNullable<SheetFile['grid']>;
export type Slices = Readonly<Record<string, SliceDef>>;
export type AnimationEvent = NonNullable<AnimationDef['events']>[number];
export interface Size { readonly width: number; readonly height: number }

// Frames

/** A frame of an animation with all that belongs to it, so that it stays together when frames move. */
export interface Step { readonly picture: Picture; /** In seconds. */ readonly length: number; readonly events: readonly Omit<AnimationEvent, 'frame'>[] }

const isSame = (one: number, other: number): boolean => Math.abs(one - other) < 1e-4;

/** Pictures per second. Lengths that are all the same are a speed too. */
export function fpsOf({ fps = 10, durations }: AnimationDef): number {
  const [first] = durations ?? [];
  return first !== undefined && durations!.every((each) => isSame(each, first)) ? Number((1 / first).toPrecision(5)) : fps;
}

export function stepsOf(animation: AnimationDef): Step[] {
  const { frames, durations, events = [] } = animation;
  const usual = 1 / fpsOf(animation);
  return frames.map((picture, index) => ({ picture, length: durations?.[index] ?? usual, events: events.filter(({ frame }) => frame === index).map(({ frame: _frame, ...event }) => event) }));
}

/** The animation with these frames. Each has a length of its own only if they differ. */
export function withSteps(animation: AnimationDef, steps: readonly Step[]): AnimationDef {
  const { frames: _frames, fps: _fps, durations: _durations, events: _events, ...rest } = animation;
  const fps = fpsOf(animation);
  const [first] = steps;
  const isEven = steps.every(({ length }) => isSame(length, first!.length));
  const events = steps.flatMap((step, frame) => step.events.map((event) => ({ frame, ...event })));
  return {
    frames: steps.map(({ picture }) => picture),
    fps: isEven && !isSame(first!.length, 1 / fps) ? Number((1 / first!.length).toPrecision(5)) : fps,
    ...(!isEven && { durations: steps.map(({ length }) => Number(length.toFixed(4))) }),
    ...rest,
    ...(events.length > 0 && { events }),
  };
}

/** Makes all of it faster or slower. A frame that stays twice as long as the others still does. */
export function withFps(animation: AnimationDef, fps: number): AnimationDef {
  const old = fpsOf(animation);
  const steps = stepsOf(animation).map((step) => ({ ...step, length: Number((step.length * old).toFixed(3)) / fps }));
  const { durations: _old, ...rest } = animation;
  return withSteps({ ...rest, fps }, steps);
}

/** Frames after a change, and which of them are chosen then. */
export interface Changed { readonly steps: readonly Step[]; readonly chosen: readonly number[] }

const range = (from: number, count: number): number[] => Array.from({ length: count }, (_, index) => from + index);

/** The next one is chosen then. Null if none would be left, since an animation has at least one. */
export function removed(steps: readonly Step[], chosen: readonly number[]): Changed | null {
  const rest = steps.filter((_, index) => !chosen.includes(index));
  if (rest.length === 0) return null;
  return { steps: rest, chosen: [Math.min(Math.min(...chosen), rest.length - 1)] };
}

export function inserted(steps: readonly Step[], at: number, added: readonly Step[]): Changed {
  return { steps: steps.toSpliced(at, 0, ...added), chosen: range(at, added.length) };
}

/** Puts the chosen ones together before the one that is at `to` now. */
export function moved(steps: readonly Step[], chosen: readonly number[], to: number): Changed {
  const rest = steps.filter((_, index) => !chosen.includes(index));
  const at = to - chosen.filter((index) => index < to).length;
  return inserted(rest, at, chosen.toSorted((a, b) => a - b).map((index) => steps[index]!));
}

export function turnedAround(steps: readonly Step[], chosen: readonly number[]): Changed {
  const places = chosen.toSorted((a, b) => a - b);
  return { steps: steps.map((step, index) => { const at = places.indexOf(index); return at < 0 ? step : steps[places.at(-1 - at)!]!; }), chosen };
}

// Cuts of the same size

export const columnsIn = ({ width, spacing = 0, margin = 0 }: Grid, image: Size): number => Math.max(Math.floor((image.width - 2 * margin + spacing) / (width + spacing)), 0);
export const rowsIn = ({ height, spacing = 0, margin = 0 }: Grid, image: Size): number => Math.max(Math.floor((image.height - 2 * margin + spacing) / (height + spacing)), 0);

const MOST = 5000;

/** All pictures of a grid, by their numbers. */
export function cellsOf(grid: Grid, image: Size): Rect[] {
  const { width, height, spacing = 0, margin = 0 } = grid;
  const columns = columnsIn(grid, image);
  return Array.from({ length: Math.min(columns * rowsIn(grid, image), MOST) }, (_, index) => ({ x: margin + (index % columns) * (width + spacing), y: margin + Math.floor(index / columns) * (height + spacing), width, height }));
}

/** The grid with so many pictures beside or below each other. */
export function withCount(grid: Grid, side: 'width' | 'height', count: number, image: Size): Grid {
  const { spacing = 0, margin = 0 } = grid;
  return { ...grid, [side]: Math.max(Math.floor((image[side] - 2 * margin + spacing) / Math.max(count, 1)) - spacing, 1) };
}

/** The grid after its cut behind so many pictures was dragged to a pixel. */
export function withCutAt(grid: Grid, side: 'width' | 'height', count: number, to: number): Grid {
  const { spacing = 0, margin = 0 } = grid;
  return { ...grid, [side]: Math.max(Math.round((to - margin + spacing) / count) - spacing, 1) };
}

/** Puts rectangles in the order in which one reads: rows from the top, each from the left. */
export function rowsOf<T extends { readonly rect: Rect }>(list: readonly T[]): T[][] {
  const rows: { top: number; bottom: number; items: T[] }[] = [];
  for (const item of list.toSorted((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)) {
    const { y, height } = item.rect;
    // In a row, more than half of the lower one of two is beside the other.
    const row = rows.find(({ top, bottom }) => Math.min(bottom, y + height) - Math.max(top, y) > Math.min(bottom - top, height) / 2);
    if (row === undefined) rows.push({ top: y, bottom: y + height, items: [item] });
    else row.items.push(item);
  }
  return rows.map(({ items }) => items.toSorted((a, b) => a.rect.x - b.rect.x));
}

// What the pixels say

/** Where something is in an image, and for each line between two pixels how much of it a cut there would go through. */
export interface Pixels extends Size {
  /** 1 where something is. */
  readonly solid: Uint8Array;
  /** Nothing in it is see-through or looks like a background. */
  readonly isFull: boolean;
  readonly across: Lines;
  readonly down: Lines;
}
/** For each column or row of pixels, or the cut before it. */
interface Lines {
  readonly length: number;
  /** How many of its pixels are solid. */
  readonly ink: Uint32Array;
  /** How many solid pixels touch solid ones on the other side of the cut. */
  readonly cut: Uint32Array;
  /** How much the colors on both sides differ. */
  readonly change: Float64Array;
}

/** Takes the pixels as canvases give them, four bytes each. */
export function pixelsOf(data: Uint8ClampedArray, width: number, height: number): Pixels {
  const count = width * height;
  const solid = new Uint8Array(count);
  let seeThrough = 0;
  for (let index = 0; index < count; index++) if (data[index * 4 + 3]! > 25) solid[index] = 1; else seeThrough += 1;
  const differs = (one: number, other: number): number => Math.abs(data[one * 4]! - data[other * 4]!) + Math.abs(data[one * 4 + 1]! - data[other * 4 + 1]!) + Math.abs(data[one * 4 + 2]! - data[other * 4 + 2]!);
  // Without anything see-through, the color of all four corners is the background.
  const corners = [0, width - 1, count - width, count - 1];
  let isFull = seeThrough === 0;
  if (isFull && corners.every((corner) => differs(corner, 0) < 12)) {
    let left = 0;
    for (let index = 0; index < count; index++) if (differs(index, 0) >= 12) left += 1; else solid[index] = 0;
    isFull = left > count * 0.97 || left === 0;
    if (isFull) solid.fill(1);
  }
  const lines = (length: number): Lines => ({ length, ink: new Uint32Array(length), cut: new Uint32Array(length), change: new Float64Array(length) });
  const [across, down] = [lines(width), lines(height)];
  for (let y = 0, index = 0; y < height; y++) {
    for (let x = 0; x < width; x++, index++) {
      if (x > 0) across.change[x]! += differs(index, index - 1);
      if (y > 0) down.change[y]! += differs(index, index - width);
      if (solid[index] === 0) continue;
      across.ink[x]! += 1;
      down.ink[y]! += 1;
      if (x > 0) across.cut[x]! += solid[index - 1]!;
      if (y > 0) down.cut[y]! += solid[index - width]!;
    }
  }
  return { width, height, solid, isFull, across, down };
}

export function isEmpty({ solid, width, height }: Pixels, rect: Rect): boolean {
  for (let y = Math.max(rect.y, 0); y < Math.min(rect.y + rect.height, height); y++) for (let x = Math.max(rect.x, 0); x < Math.min(rect.x + rect.width, width); x++) if (solid[y * width + x] === 1) return false;
  return true;
}

const SMALLEST = 8;
const SQUARES = [16, 32, 64, 48, 24, 128, 96, 8];
const sum = (list: Iterable<number>): number => { let all = 0; for (const each of list) all += each; return all; };

/** The smallest size that cuts through nothing and leaves no gaps, or null. The whole length is one too. */
function cleanSize({ length, ink, cut }: Lines, spacing: number, margin: number): number | null {
  const inside = length - 2 * margin + spacing;
  const usual = sum(ink) / Math.max(ink.reduce((count, each) => count + (each > 0 ? 1 : 0), 0), 1);
  for (let count = Math.floor(inside / (SMALLEST + spacing)); count >= 1; count--) {
    if (inside % count !== 0) continue;
    const size = inside / count - spacing;
    const starts = range(0, count).map((index) => margin + index * (size + spacing));
    const hasInk = starts.map((start) => ink.subarray(start, start + size).some((each) => each > 0));
    // Only at the end, there can be empty ones.
    if (hasInk.lastIndexOf(true) !== hasInk.filter(Boolean).length - 1) continue;
    if (spacing === 0 && sum(starts.slice(1).map((start) => cut[start]!)) > usual * 0.04 * (count - 1)) continue;
    if (spacing === 0 && margin === 0) return size;
    const isGap = (from: number, to: number): boolean => ink.subarray(from, to).every((each) => each === 0);
    const areGapsFree = isGap(0, margin) && isGap(length - margin, length) && starts.slice(1).every((start) => isGap(start - spacing, start));
    // Between tiles that fill their place, gaps are certain. Around other pictures, there is always some space.
    const filled = starts.filter((start, index) => !hasInk[index] || (ink[start]! > 0 && ink[start + size - 1]! > 0)).length;
    if (areGapsFree && filled >= count * 0.6) return size;
  }
  return null;
}

/** Of images that are full of tiles, the size at whose cuts the colors change most. */
function tileSize({ across, down }: Pixels): number | null {
  let best: number | null = null;
  let most = 1.25;
  for (const size of SQUARES) {
    if (across.length % size !== 0 || down.length % size !== 0 || (across.length === size && down.length === size)) continue;
    const ratios = [across, down].filter(({ length }) => length > size).map(({ length, change }) => {
      const cuts = range(1, length / size - 1).map((index) => change[index * size]!);
      return sum(cuts) / cuts.length / Math.max(sum(change) / (length - 1), 1e-9);
    });
    const ratio = sum(ratios) / ratios.length;
    // Every other cut of a smaller size is one of a larger size too. So only a clear difference counts.
    if (ratio > most * 1.15) [best, most] = [size, ratio];
  }
  return best;
}

/** Sizes into which an image could be cut, the likeliest first. None if it looks like one picture. */
export function suggestGrids(pixels: Pixels): Grid[] {
  const { width, height, isFull } = pixels;
  const found: Grid[] = [];
  const add = (grid: Grid): void => {
    if (columnsIn(grid, pixels) * rowsIn(grid, pixels) >= 2 && !found.some((each) => each.width === grid.width && each.height === grid.height)) found.push(grid);
  };
  // A row of squares, if its cuts go through less than other places do, or between other colors.
  const { ink, cut, change } = pixels.across;
  const cuts = width > height && width % height === 0 && height >= SMALLEST ? range(1, width / height - 1).map((index) => index * height) : [];
  const average = (list: ArrayLike<number>, at: readonly number[]): number => sum(at.map((x) => list[x]!)) / at.length;
  const isStrip = cuts.length > 0 && (isFull ? average(change, cuts) > (sum(change) / width) * 1.25 : average(cut, cuts) < (sum(ink) / width) * 0.5);
  if (isFull) {
    const size = tileSize(pixels);
    if (size !== null) add({ width: size, height: size });
  } else {
    const plain = { width: cleanSize(pixels.across, 0, 0)!, height: cleanSize(pixels.down, 0, 0)! };
    if (plain.width < width || plain.height < height) add(plain);
    for (const [spacing, margin] of [[1, 0], [1, 1], [2, 0], [2, 2], [2, 1], [4, 0], [4, 4], [0, 1], [0, 2]] as const) {
      if (found.length > 0) break;
      const size = { width: cleanSize(pixels.across, spacing, margin), height: cleanSize(pixels.down, spacing, margin) };
      if (size.width !== null && size.height !== null) add({ width: size.width, height: size.height, ...(spacing > 0 && { spacing }), ...(margin > 0 && { margin }) });
    }
  }
  if (isStrip) add({ width: height, height });
  // Without any sign of frames, it is one picture. Otherwise these are for when the first guess is wrong.
  if (found.length === 0) return [];
  for (const size of SQUARES) if (found.length < 4 && width % size === 0 && height % size === 0) add({ width: size, height: size });
  return found.slice(0, 4);
}

/** Puts what is narrow, such as an arm that is held out, to the picture close beside it. All of them are in a row. */
function withLooseBits(row: readonly Rect[]): Rect[] {
  const usual = row.map(({ width }) => width).sort((a, b) => a - b)[Math.floor(row.length / 2)]!;
  const isBit = ({ width }: Rect): boolean => width < usual * 0.4;
  const gapTo = (left: Rect | undefined, right: Rect | undefined): number => (left && right ? right.x - left.x - left.width : Infinity);
  const result = [...row];
  for (let index = 0; index < result.length; index++) {
    if (!isBit(result[index]!)) continue;
    const [before, after] = [gapTo(result[index - 1], result[index]), gapTo(result[index], result[index + 1])];
    if (Math.min(before, after) > usual * 0.4) continue;
    const first = before <= after ? index - 1 : index;
    const [left, right] = [result[first]!, result[first + 1]!];
    result.splice(first, 2, { ...left, width: right.x + right.width - left.x });
    index = first - 1;
  }
  return result;
}

/** Finds the pictures of an image by the space between them. Those in a row have the same top and bottom, so that feet stay on the ground. */
export function findParts(pixels: Pixels): Rect[] {
  const { width, solid } = pixels;
  if (pixels.isFull) return [];
  /** The parts of a rectangle between empty lines, along one side. */
  const split = (rect: Rect, isAcross: boolean, gap: number): Rect[] => {
    const [from, length] = isAcross ? [rect.x, rect.width] : [rect.y, rect.height];
    const parts: [number, number][] = [];
    for (let line = from; line < from + length; line++) {
      const has = isAcross ? range(rect.y, rect.height).some((y) => solid[y * width + line] === 1) : solid.subarray(line * width + rect.x, line * width + rect.x + rect.width).includes(1);
      if (!has) continue;
      const last = parts.at(-1);
      if (last !== undefined && line - last[1] < gap) last[1] = line + 1;
      else parts.push([line, line + 1]);
    }
    return parts.map(([start, end]) => (isAcross ? { ...rect, x: start, width: end - start } : { ...rect, y: start, height: end - start }));
  };
  const whole = { x: 0, y: 0, width, height: pixels.height };
  const found = split(whole, false, 1).flatMap((row) => withLooseBits(split(row, true, 2)).flatMap((part) => {
    // Things that don't stand in rows. Small gaps are inside of a picture, such as below a hat.
    const wide = (each: Rect, side: 'width' | 'height'): number => Math.max(Math.ceil(each[side] * 0.12), 3);
    const below = split(part, false, wide(part, 'height'));
    return below.length < 2 ? [part] : below.flatMap((each) => split(each, true, wide(each, 'width')));
  }));
  return rowsOf(found.filter((rect) => rect.width * rect.height >= 9).map((rect) => ({ rect }))).flat().map(({ rect }) => rect);
}

// Cuts of different sizes

/** The parts with others in their place. Animations that show a part which is gone go on showing the same pixels. */
export function withSlices(sheet: SheetFile, slices: Slices): SheetFile {
  const { slices: old = {}, animations, ...rest } = sheet;
  const keep = (picture: Picture): Picture => {
    if (typeof picture !== 'string' || Object.hasOwn(slices, picture) || old[picture] === undefined) return picture;
    const { x, y, width, height } = old[picture];
    return { x, y, width, height };
  };
  return { ...rest, ...(Object.keys(slices).length > 0 && { slices }), ...(animations && { animations: mapFrames(animations, keep) }) };
}

const mapFrames = (animations: NonNullable<SheetFile['animations']>, change: (picture: Picture) => Picture): NonNullable<SheetFile['animations']> =>
  Object.fromEntries(Object.entries(animations).map(([name, each]) => [name, { ...each, frames: each.frames.map(change) }]));

export function withPartRenamed(sheet: SheetFile, from: string, to: string): SheetFile {
  const { slices = {}, animations } = sheet;
  return { ...sheet, slices: Object.fromEntries(Object.entries(slices).map(([name, slice]) => [name === from ? to : name, slice])), ...(animations && { animations: mapFrames(animations, (picture) => (picture === from ? to : picture)) }) };
}

/** Names for new parts, counted on from those that are there. */
export function partNames(count: number, taken: Iterable<string>): string[] {
  const names = new Set(taken);
  const result: string[] = [];
  for (let number = 1; result.length < count; number++) if (!names.has(`part ${number}`)) result.push(`part ${number}`);
  return result;
}

/** Makes a part of each picture of the grid, so that each cut can be moved alone. Animations show the parts then. */
export function gridToParts(sheet: SheetFile, image: Size, keepGrid: boolean, isUsed: (rect: Rect) => boolean): SheetFile {
  const { grid, slices = {}, animations, ...rest } = sheet;
  if (grid === undefined) return sheet;
  const shown = new Set(Object.values(animations ?? {}).flatMap(({ frames }) => frames));
  const cells = cellsOf(grid, image).map((rect, number) => ({ rect, number })).filter(({ rect, number }) => shown.has(number) || isUsed(rect));
  const names = new Map(partNames(cells.length, Object.keys(slices)).map((name, index) => [cells[index]!.number, name]));
  return {
    ...rest, ...(keepGrid && { grid }),
    slices: { ...slices, ...Object.fromEntries(cells.map(({ rect, number }) => [names.get(number)!, rect])) },
    ...(animations && { animations: mapFrames(animations, (picture) => (typeof picture === 'number' ? (names.get(picture) ?? picture) : picture)) }),
  };
}

/** Without a grid, numbers say nothing. So animations get the rectangles that they have shown. */
export function withoutGrid(sheet: SheetFile, image: Size): SheetFile {
  const { grid, animations, ...rest } = sheet;
  if (grid === undefined) return sheet;
  const cells = cellsOf(grid, image);
  return { ...rest, ...(animations && { animations: mapFrames(animations, (picture) => (typeof picture === 'number' ? (cells[picture] ?? picture) : picture)) }) };
}

export type Side = 'left' | 'right' | 'top' | 'bottom';
export interface Edge { readonly name: string; readonly side: Side }

const placeOf = ({ x, y, width, height }: Rect, side: Side): number => ({ left: x, right: x + width, top: y, bottom: y + height })[side];
const OPPOSITE: Readonly<Record<Side, Side>> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const isUpright = (side: Side): boolean => side === 'left' || side === 'right';

/** The edges near a point: at most one that stands and one that lies. Those of `first` come before others. */
export function edgesAt(slices: Slices, { x, y }: { readonly x: number; readonly y: number }, near: number, first: string | null = null): Edge[] {
  const found: Partial<Record<'x' | 'y', Edge & { far: number }>> = {};
  for (const [name, rect] of Object.entries(slices)) {
    if (x < rect.x - near || y < rect.y - near || x > rect.x + rect.width + near || y > rect.y + rect.height + near) continue;
    for (const side of ['left', 'right', 'top', 'bottom'] as const) {
      const axis = isUpright(side) ? 'x' : 'y';
      const far = Math.abs((axis === 'x' ? x : y) - placeOf(rect, side)) - (name === first ? near : 0);
      if (far <= (name === first ? 0 : near) && far < (found[axis]?.far ?? Infinity)) found[axis] = { name, side, far };
    }
  }
  const { x: standing, y: lying } = found;
  const list = [standing, lying].filter((each) => each !== undefined);
  // In a corner of one part, both of its edges. Otherwise the nearer one.
  if (list.length === 2 && standing!.name !== lying!.name) list.splice(standing!.far <= lying!.far ? 1 : 0, 1);
  return list.map(({ name, side }) => ({ name, side }));
}

/** The edges of other parts that lie at an edge, and move with it as one cut. */
export function neighborsOf(slices: Slices, { name, side }: Edge): Edge[] {
  const own = slices[name]!;
  const at = placeOf(own, side);
  const span = (rect: Rect): readonly [number, number] => (isUpright(side) ? [rect.y, rect.y + rect.height] : [rect.x, rect.x + rect.width]);
  const [from, to] = span(own);
  return Object.entries(slices).filter(([other, rect]) => {
    const [start, end] = span(rect);
    return other !== name && placeOf(rect, OPPOSITE[side]) === at && Math.min(to, end) > Math.max(from, start);
  }).map(([other]) => ({ name: other, side: OPPOSITE[side] }));
}

/** Moves edges to a line of pixels. No part gets smaller than a pixel, and none leaves the image. */
export function withEdgesAt(slices: Slices, edges: readonly Edge[], to: number, image: Size): Slices {
  let [least, most] = [0, edges.some(({ side }) => isUpright(side)) ? image.width : image.height];
  for (const { name, side } of edges) {
    const other = placeOf(slices[name]!, OPPOSITE[side]);
    if (side === 'left' || side === 'top') most = Math.min(most, other - 1);
    else least = Math.max(least, other + 1);
  }
  const at = Math.min(Math.max(Math.round(to), least), most);
  return { ...slices, ...Object.fromEntries(edges.map(({ name, side }) => {
    const slice = slices[name]!;
    const end = placeOf(slice, OPPOSITE[side]);
    return [name, { ...slice, ...(side === 'left' ? { x: at, width: end - at } : side === 'right' ? { width: at - slice.x } : side === 'top' ? { y: at, height: end - at } : { height: at - slice.y }) }];
  })) };
}

/** Moves parts as far as the image goes. */
export function withPartsMoved(slices: Slices, names: readonly string[], x: number, y: number, image: Size): Slices {
  const own = names.map((name) => slices[name]!);
  const limit = (by: number, from: number, to: number): number => Math.min(Math.max(Math.round(by), from), to);
  const right = limit(x, -Math.min(...own.map((each) => each.x)), Math.min(...own.map((each) => image.width - each.x - each.width)));
  const down = limit(y, -Math.min(...own.map((each) => each.y)), Math.min(...own.map((each) => image.height - each.y - each.height)));
  return { ...slices, ...Object.fromEntries(names.map((name) => [name, { ...slices[name]!, x: slices[name]!.x + right, y: slices[name]!.y + down }])) };
}

/** Cuts a part in two. The first one keeps its name. */
export function withPartCut(slices: Slices, name: string, side: 'x' | 'y', at: number): Slices {
  const { edges: _edges, ...slice } = slices[name]!;
  const long = side === 'x' ? 'width' : 'height';
  const first = at - slice[side];
  if (first < 1 || first >= slice[long]) return slices;
  const [added] = partNames(1, Object.keys(slices)) as [string];
  const list = Object.entries(slices).flatMap(([each, rect]) => (each !== name ? [[each, rect]] : [[name, { ...slice, [long]: first }], [added, { ...slice, [side]: at, [long]: slice[long] - first }]]));
  return Object.fromEntries(list) as Slices;
}

/** Makes parts as large as the largest of them. Each grows to both sides and upwards, so that nothing jumps in an animation. */
export function withSameSize(slices: Slices, names: readonly string[], image: Size): Slices {
  const own = names.map((name) => slices[name]!);
  const [width, height] = [Math.max(...own.map((each) => each.width)), Math.max(...own.map((each) => each.height))];
  const limit = (value: number, most: number): number => Math.min(Math.max(value, 0), most);
  return { ...slices, ...Object.fromEntries(names.map((name) => {
    const slice = slices[name]!;
    return [name, { ...slice, x: limit(Math.round(slice.x + (slice.width - width) / 2), image.width - width), y: limit(slice.y + slice.height - height, image.height - height), width, height }];
  })) };
}
