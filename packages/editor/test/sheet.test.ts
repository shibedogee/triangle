import { describe, expect, test } from 'vitest';
import type { AnimationDef, SheetFile } from 'triangle/files';
import { readFile } from 'triangle/files';
import {
  cellsOf, edgesAt, findParts, fpsOf, gridToParts, inserted, isEmpty, moved, neighborsOf, pixelsOf, removed, type Rect, rowsOf, stepsOf, suggestGrids, turnedAround, withCount, withCutAt,
  withEdgesAt, withFps, withoutGrid, withPartCut, withPartRenamed, withPartsMoved, withSameSize, withSlices, withSteps,
} from '../src/project/sheet.ts';

const walk: AnimationDef = { frames: [0, 1, 2, 3], fps: 10, events: [{ frame: 1, play: 'step.wav' }, { frame: 3, call: 'onStep' }] };
const change = (animation: AnimationDef, run: (steps: ReturnType<typeof stepsOf>) => ReturnType<typeof removed>): AnimationDef => withSteps(animation, run(stepsOf(animation))!.steps);
/** The engine has to accept what comes out. */
const check = (sheet: SheetFile): SheetFile => { readFile('a.sheet', 'sheet', JSON.stringify(sheet)); return sheet; };

describe('the frames of an animation', () => {
  test('that are taken out take their events along, and the others keep theirs', () => {
    expect(change(walk, (steps) => removed(steps, [0, 1]))).toEqual({ frames: [2, 3], fps: 10, events: [{ frame: 1, call: 'onStep' }] });
    expect(removed(stepsOf(walk), [1])!.chosen).toEqual([1]);
    expect(removed(stepsOf(walk), [3])!.chosen).toEqual([2]);
  });

  test('can’t be none', () => {
    expect(removed(stepsOf(walk), [0, 1, 2, 3])).toBeNull();
  });

  test('move together, to before the one at a place', () => {
    const to = (chosen: number[], place: number) => { const { steps, chosen: now } = moved(stepsOf(walk), chosen, place); return [steps.map(({ picture }) => picture), now]; };
    expect(to([0, 2], 4)).toEqual([[1, 3, 0, 2], [2, 3]]);
    expect(to([2, 3], 0)).toEqual([[2, 3, 0, 1], [0, 1]]);
    expect(to([1], 1)).toEqual([[0, 1, 2, 3], [1]]);
    expect(to([1], 2)).toEqual([[0, 1, 2, 3], [1]]);
    expect(change(walk, (steps) => moved(steps, [1], 4)).events).toEqual([{ frame: 2, call: 'onStep' }, { frame: 3, play: 'step.wav' }]);
  });

  test('come in at a place, with a length each if the others have one', () => {
    const uneven = { frames: [0, 1], durations: [0.1, 0.4] };
    const next = change(uneven, (steps) => inserted(steps, 1, [{ picture: 7, length: 0.2, events: [] }]));
    expect(next).toEqual({ frames: [0, 7, 1], fps: 10, durations: [0.1, 0.2, 0.4] });
    check({ format: 1, grid: { width: 8, height: 8 }, animations: { next } });
  });

  test('turn around in their places', () => {
    expect(turnedAround(stepsOf(walk), [1, 3]).steps.map(({ picture }) => picture)).toEqual([0, 3, 2, 1]);
  });

  test('have a length of their own only where they differ', () => {
    const steps = stepsOf(walk);
    const longer = withSteps(walk, steps.with(2, { ...steps[2]!, length: 0.5 }));
    expect(longer.durations).toEqual([0.1, 0.1, 0.5, 0.1]);
    expect(withSteps(longer, stepsOf(longer).with(2, { ...steps[2]!, length: 0.1 }))).toEqual({ ...walk });
    // All of them as long is a speed.
    expect(withSteps(walk, steps.map((step) => ({ ...step, length: 0.25 })))).toEqual({ ...walk, fps: 4 });
    expect(fpsOf({ frames: [0, 1], durations: [0.05, 0.05] })).toBe(20);
  });

  test('stay as long compared to each other when all of it gets faster, also back and forth', () => {
    let now: AnimationDef = { frames: [0, 1, 2], fps: 10, durations: [0.1, 0.1, 0.25] };
    for (const fps of [11, 12, 13, 24, 7, 20]) now = withFps(now, fps);
    expect(now).toEqual({ frames: [0, 1, 2], fps: 20, durations: [0.05, 0.05, 0.125] });
    expect(withFps(now, 10).durations).toEqual([0.1, 0.1, 0.25]);
    expect(withFps({ frames: [0, 1], fps: 3 }, 7)).toEqual({ frames: [0, 1], fps: 7 });
  });
});

/** An image with something in each of these rectangles. */
function draw(width: number, height: number, rects: readonly (readonly [number, number, number, number])[], back: readonly number[] = [0, 0, 0, 0]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index++) data.set(back, index * 4);
  for (const [left, top, wide, high] of rects) for (let y = top; y < top + high; y++) for (let x = left; x < left + wide; x++) data.set([200, 40 + ((x * 7 + y * 13) % 60), 60, 255], (y * width + x) * 4);
  return pixelsOf(data, width, height);
}
/** Someone in the middle of each cell, a little different each time. */
const people = (columns: number, rows: number, size: number, count = columns * rows, step = size, start = 0) =>
  Array.from({ length: count }, (_, index): [number, number, number, number] => [start + (index % columns) * step + Math.round(size * 0.2) + (index % 3), start + Math.floor(index / columns) * step + Math.round(size * 0.15), Math.round(size * 0.5), Math.round(size * 0.8)]);

describe('the size of frames', () => {
  test('is found by cutting through nothing', () => {
    expect(suggestGrids(draw(128, 32, people(4, 1, 32)))[0]).toEqual({ width: 32, height: 32 });
    expect(suggestGrids(draw(192, 144, people(4, 3, 48)))[0]).toEqual({ width: 48, height: 48 });
    // The last row isn't full.
    expect(suggestGrids(draw(128, 96, people(4, 3, 32, 10)))[0]).toEqual({ width: 32, height: 32 });
    // On a background of one color.
    expect(suggestGrids(draw(128, 64, people(4, 2, 32), [255, 0, 255, 255]))[0]).toEqual({ width: 32, height: 32 });
  });

  test('is right for frames that aren’t square', () => {
    expect(suggestGrids(draw(96, 40, [0, 1, 2, 3].map((index) => [index * 24 + 5, 2, 14, 36])))[0]).toEqual({ width: 24, height: 40 });
  });

  test('counts the space between tiles', () => {
    const tiles = Array.from({ length: 12 }, (_, index): [number, number, number, number] => [1 + (index % 4) * 17, 1 + Math.floor(index / 4) * 17, 16, 16]);
    expect(suggestGrids(draw(4 * 17 + 1, 3 * 17 + 1, tiles))[0]).toEqual({ width: 16, height: 16, spacing: 1, margin: 1 });
  });

  test('is seen where colors change if tiles fill the image', () => {
    const data = new Uint8ClampedArray(64 * 48 * 4);
    for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) { const tile = Math.floor(x / 16) * 3 + Math.floor(y / 16) * 5; data.set([(tile * 60) % 256, (tile * 90) % 256, (x + y) % 7, 255], (y * 64 + x) * 4); }
    expect(suggestGrids(pixelsOf(data, 64, 48))[0]).toEqual({ width: 16, height: 16 });
  });

  test('is not made up for one picture', () => {
    expect(suggestGrids(draw(40, 40, [[4, 4, 32, 32]]))).toEqual([]);
    expect(suggestGrids(draw(37, 53, [[2, 3, 30, 47]]))).toEqual([]);
    // A crate and a platform with a pixel of space around them.
    expect(suggestGrids(draw(32, 32, [[1, 1, 30, 30]]))).toEqual([]);
    expect(suggestGrids(draw(128, 16, [[1, 1, 126, 14]]))).toEqual([]);
  });

  test('is that of a row of squares if they touch each other a little', () => {
    const row = [0, 1, 2, 3].flatMap((index): [number, number, number, number][] => [[index * 32 + 6, 2, 20, 28], [index * 32, 14, 32, 3]]);
    expect(suggestGrids(draw(128, 32, row))[0]).toEqual({ width: 32, height: 32 });
  });

  test('follows the number of columns, and a cut that is dragged', () => {
    const image = { width: 130, height: 64 };
    expect(withCount({ width: 10, height: 64, spacing: 2 }, 'width', 4, image)).toEqual({ width: 31, height: 64, spacing: 2 });
    expect(withCutAt({ width: 32, height: 64 }, 'width', 3, 99)).toEqual({ width: 33, height: 64 });
    expect(withCutAt({ width: 32, height: 64, margin: 4 }, 'width', 1, 0).width).toBe(1);
  });
});

describe('pictures of different sizes', () => {
  test('are found by the space between them, and those of a row have the same height', () => {
    expect(findParts(draw(100, 60, [[2, 5, 10, 20], [20, 8, 30, 17], [60, 2, 8, 23], [4, 40, 50, 12]]))).toEqual([
      { x: 2, y: 2, width: 10, height: 23 }, { x: 20, y: 2, width: 30, height: 23 }, { x: 60, y: 2, width: 8, height: 23 }, { x: 4, y: 40, width: 50, height: 12 },
    ]);
  });

  test('stay whole where only a line is free inside', () => {
    expect(findParts(draw(40, 40, [[5, 2, 20, 6], [5, 9, 20, 25], [26, 9, 3, 3]]))).toHaveLength(2);
  });

  test('take what is held out along, but not a small picture that stands alone', () => {
    const widths = findParts(draw(160, 32, [[4, 2, 14, 28], [30, 2, 14, 28], [58, 10, 3, 8], [63, 2, 14, 28], [90, 2, 14, 28], [106, 10, 2, 8], [130, 12, 4, 4]])).map(({ x, width }) => [x, width]);
    expect(widths).toEqual([[4, 14], [30, 14], [58, 19], [90, 18], [130, 4]]);
  });

  test('keep names, and give their pixels to animations when they go', () => {
    const sheet: SheetFile = { format: 1, slices: { a: { x: 0, y: 0, width: 8, height: 8, anchor: [0.5, 1] }, b: { x: 8, y: 0, width: 8, height: 8 } }, animations: { go: { frames: ['a', 'b', 0] } } };
    expect(check(withSlices(sheet, { b: sheet.slices!.b! })).animations!.go!.frames).toEqual([{ x: 0, y: 0, width: 8, height: 8 }, 'b', 0]);
    expect(withSlices(sheet, {}).slices).toBeUndefined();
    expect(withPartRenamed(sheet, 'b', 'c').animations!.go!.frames).toEqual(['a', 'c', 0]);
  });

  test('come from a grid, and animations go on showing the same', () => {
    const image = { width: 32, height: 16 };
    const sheet: SheetFile = { format: 1, grid: { width: 8, height: 8 }, animations: { go: { frames: [0, 5, 7] } } };
    const next = check(gridToParts(sheet, image, false, (rect) => rect.y === 0));
    expect(next.grid).toBeUndefined();
    // Only pictures with something in them, and those that are shown.
    expect(Object.keys(next.slices!)).toHaveLength(6);
    const rects = (one: SheetFile): Rect[] => one.animations!.go!.frames.map((frame) => (typeof frame === 'object' ? frame : typeof frame === 'string' ? one.slices![frame]! : cellsOf(one.grid!, image)[frame]!));
    expect(rects(next)).toEqual(rects(sheet));
    expect(rects(check(withoutGrid(sheet, image)))).toEqual(rects(sheet));
  });

  const row = { a: { x: 0, y: 0, width: 10, height: 20 }, b: { x: 10, y: 0, width: 10, height: 20 }, c: { x: 10, y: 20, width: 10, height: 20 } };
  const image = { width: 40, height: 40 };

  test('share a cut where they touch', () => {
    const [edge] = edgesAt(row, { x: 9, y: 10 }, 2);
    const both = [edge!, ...neighborsOf(row, edge!)];
    expect(both.map(({ name }) => name).sort()).toEqual(['a', 'b']);
    const next = withEdgesAt(row, both, 14, image);
    expect(next.a).toEqual({ x: 0, y: 0, width: 14, height: 20 });
    expect(next.b).toEqual({ x: 14, y: 0, width: 6, height: 20 });
    expect(next.c).toEqual(row.c);
    // Neither of them can vanish.
    expect(withEdgesAt(row, both, 90, image).b!.width).toBe(1);
    expect(withEdgesAt(row, both, -5, image).a!.width).toBe(1);
  });

  test('have corners, and nothing to hold in the middle', () => {
    expect(edgesAt(row, { x: 5, y: 10 }, 2)).toEqual([]);
    expect(edgesAt(row, { x: 19, y: 39 }, 2)).toEqual([{ name: 'c', side: 'right' }, { name: 'c', side: 'bottom' }]);
    expect(edgesAt(row, { x: 30, y: 39 }, 2)).toEqual([]);
    expect(edgesAt(row, { x: 11, y: 5 }, 2, 'b')).toEqual([{ name: 'b', side: 'left' }]);
  });

  test('can be moved, cut in two and made as large as each other', () => {
    expect(withPartsMoved(row, ['b', 'c'], 100, 5, image)).toEqual({ a: row.a, b: { ...row.b, x: 30 }, c: { ...row.c, x: 30 } });
    expect(withPartCut(row, 'a', 'x', 4)).toEqual({ a: { ...row.a, width: 4 }, 'part 1': { ...row.a, x: 4, width: 6 }, b: row.b, c: row.c });
    expect(withPartCut(row, 'a', 'y', 0)).toBe(row);
    const uneven = { a: { x: 4, y: 10, width: 6, height: 10 }, b: { x: 20, y: 6, width: 10, height: 14 } };
    expect(withSameSize(uneven, ['a', 'b'], image)).toEqual({ a: { x: 2, y: 6, width: 10, height: 14 }, b: uneven.b });
  });

  test('are read row by row', () => {
    const list = [[20, 1], [0, 0], [0, 30], [10, 3]].map(([x, y]) => ({ rect: { x: x!, y: y!, width: 8, height: 20 } }));
    expect(rowsOf(list).map((each) => each.map(({ rect }) => rect.x))).toEqual([[0, 10, 20], [0]]);
    expect(isEmpty(draw(16, 8, [[9, 1, 3, 3]]), { x: 0, y: 0, width: 8, height: 8 })).toBe(true);
  });
});
