import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { categoriesOf, COLORS, commonName, daysLeft, freeColor, isDeleted, isOver, listed, numbered } from '../src/launcher/list.ts';
import { cropOf, moved, partOf, zoomed } from '../src/launcher/crop.ts';
import { APART, LONGEST, QUIET, Refresher } from '../src/launcher/refresher.ts';
import type { ProjectInfo } from '../src/project/store.ts';

const DAY = 86_400_000;
const info = (name: string, opened: number, more: Partial<ProjectInfo> = {}): ProjectInfo => ({ id: `${name} ${opened}`, name, kind: 'browser', opened, renderer: 'auto', ...more });
const [red, blue] = [{ name: 'Tests', color: '#FF0000' }, { name: 'Jams', color: '#0000FF' }];

describe('the list of projects', () => {
  const all = [info('Lamp 10', 1, { category: red }), info('lamp 2', 3), info('Boat', 2, { category: blue }), info('Zoo', 4, { category: red })];
  const names = (look: Partial<Parameters<typeof listed>[1]>): string[] => listed(all, { text: '', category: null, sort: 'opened', ...look }).map(({ name }) => name);

  test('begins with the one that was used last', () => expect(names({})).toEqual(['Zoo', 'lamp 2', 'Boat', 'Lamp 10']));
  test('is sorted by name as people would', () => expect(names({ sort: 'name' })).toEqual(['Boat', 'lamp 2', 'Lamp 10', 'Zoo']));
  test('is sorted by category, and those without one come last', () => expect(names({ sort: 'category' })).toEqual(['Boat', 'Zoo', 'Lamp 10', 'lamp 2']));
  test('shows one category, or what has none', () => {
    expect(names({ category: 'Tests' })).toEqual(['Zoo', 'Lamp 10']);
    expect(names({ category: '' })).toEqual(['lamp 2']);
  });
  test('finds every word in the name or the category', () => {
    expect(names({ text: ' LAMP ' })).toEqual(['lamp 2', 'Lamp 10']);
    expect(names({ text: 'test lamp' })).toEqual(['Lamp 10']);
    expect(names({ text: 'ship' })).toEqual([]);
  });
});

describe('categories', () => {
  test('are those that projects have, by name, with how many have them', () => {
    expect(categoriesOf([info('a', 1, { category: red }), info('b', 2), info('c', 3, { category: blue }), info('d', 4, { category: red })])).toEqual([{ ...blue, count: 1 }, { ...red, count: 2 }]);
  });
  test('get a color that no other has, as long as there is one', () => {
    expect(freeColor([])).toBe(COLORS[0]);
    expect(freeColor([{ name: 'a', color: COLORS[0]! }, { name: 'b', color: COLORS[2]! }])).toBe(COLORS[1]);
    const every = COLORS.map((color, index) => ({ name: String(index), color }));
    expect(freeColor([...every, { name: 'again', color: COLORS[0]! }])).toBe(COLORS[1]);
  });
});

describe('names for several projects', () => {
  test('are numbered at the end, or where the # is', () => {
    expect(numbered('Platformer', 3)).toEqual(['Platformer 1', 'Platformer 2', 'Platformer 3']);
    expect(numbered('Jam #: draft', 2)).toEqual(['Jam 1: draft', 'Jam 2: draft']);
    expect(numbered('Level ##', 10).at(0)).toBe('Level 01');
    expect(numbered('Level ##', 10).at(-1)).toBe('Level 10');
  });
  test('stay as they are typed for one alone', () => expect(numbered(' C# game ', 1)).toEqual(['C# game']));
  test('begin with what the old ones have in common', () => {
    expect(commonName(['My game', 'My game 2', 'My game 13'])).toBe('My game');
    expect(commonName(['My game', 'Lights'])).toBe('');
  });
});

describe('deleted projects', () => {
  const now = 100 * DAY;
  test('are kept for 30 days', () => {
    expect(isOver(info('a', 1, { deleted: now - 29.9 * DAY }), now)).toBe(false);
    expect(isOver(info('a', 1, { deleted: now - 30.1 * DAY }), now)).toBe(true);
    expect(isOver(info('a', 1), now)).toBe(false);
    expect(daysLeft(info('a', 1, { deleted: now - 0.5 * DAY }), now)).toBe(30);
    expect(daysLeft(info('a', 1, { deleted: now - 29.5 * DAY }), now)).toBe(1);
  });
  test('are back once they are used again, such as in another window', () => {
    const used = info('a', now, { deleted: now - 40 * DAY });
    expect(isDeleted(used)).toBe(false);
    expect(isOver(used, now + 90 * DAY)).toBe(false);
  });
});

describe('the cropper', () => {
  // A frame of 16:9.
  test('fills the frame at first, from the middle', () => {
    expect(partOf(cropOf(400, 400))).toEqual({ x: 0, y: 87.5, width: 400, height: 225 });
    const wide = partOf(cropOf(1600, 270));
    expect(wide).toEqual({ x: 560, y: 0, width: 480, height: 270 });
  });
  test('moves only as far as the image goes', () => {
    const crop = cropOf(400, 400);
    expect(partOf(moved(crop, 50, 50))).toEqual({ x: 0, y: 137.5, width: 400, height: 225 });
    expect(partOf(moved(crop, 0, 9999)).y).toBe(175);
    expect(partOf(moved(crop, 0, -9999)).y).toBe(0);
  });
  test('zooms around a place, which stays where it is', () => {
    const crop = zoomed(cropOf(1600, 900), 2, 0.25, 0.75);
    const { x, y, width, height } = partOf(crop);
    expect(width).toBe(800);
    expect(x + width * 0.25).toBeCloseTo(400);
    expect(y + height * 0.75).toBeCloseTo(675);
  });
  test('zooms out until all of the image is there, which is then in the middle', () => {
    const { x, y, width, height } = partOf(zoomed(cropOf(400, 400), 0.01));
    expect(height).toBeCloseTo(400);
    expect(y).toBeCloseTo(0);
    expect(width).toBeCloseTo(400 * 16 / 9);
    expect(x + width / 2).toBeCloseTo(200);
  });
  test('zooms in at most eight times', () => expect(partOf(zoomed(cropOf(1600, 900), 99)).width).toBe(200));
});

describe('the picture of a project that is edited', () => {
  let taken = 0;
  let refresher: Refresher;
  beforeEach(() => {
    vi.useFakeTimers();
    taken = 0;
    refresher = new Refresher(async () => { taken += 1; });
  });
  afterEach(() => { refresher.stop(); vi.useRealTimers(); });

  test('is not made again without a change', async () => {
    await vi.advanceTimersByTimeAsync(3 * LONGEST);
    await refresher.finish();
    expect(taken).toBe(0);
  });
  test('is made shortly after a change, once it is quiet', async () => {
    await vi.advanceTimersByTimeAsync(APART);
    refresher.changed();
    await vi.advanceTimersByTimeAsync(QUIET - 1);
    refresher.changed();
    await vi.advanceTimersByTimeAsync(QUIET - 1);
    expect(taken).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(taken).toBe(1);
  });
  test('is made seldom, though there are many pauses', async () => {
    for (let time = 0; time < 5 * APART; time += 1.5 * QUIET) {
      refresher.changed();
      await vi.advanceTimersByTimeAsync(1.5 * QUIET);
    }
    expect(taken).toBeLessThanOrEqual(5);
    expect(taken).toBeGreaterThan(2);
  });
  test('is made each hour while changes never stop', async () => {
    for (let time = 0; time < 2.5 * LONGEST; time += 5000) {
      refresher.changed();
      await vi.advanceTimersByTimeAsync(5000);
    }
    expect(taken).toBe(2);
  });
  test('waits while the game runs', async () => {
    refresher.pause(true);
    refresher.changed();
    await vi.advanceTimersByTimeAsync(LONGEST);
    expect(taken).toBe(0);
    refresher.pause(false);
    await vi.advanceTimersByTimeAsync(APART);
    expect(taken).toBe(1);
  });
  test('is made at once when the project is closed, but only after a change', async () => {
    refresher.changed();
    await refresher.finish();
    expect(taken).toBe(1);
    await refresher.finish();
    expect(taken).toBe(1);
  });
  test('is waited for when the project is closed while it is made', async () => {
    let done = (): void => {};
    let isDone = false;
    const slow = new Refresher(() => new Promise<void>((resolve) => { done = () => { isDone = true; resolve(); }; }));
    slow.changed();
    slow.hurry();
    await vi.advanceTimersByTimeAsync(0);
    const end = slow.finish();
    done();
    await end;
    expect(isDone).toBe(true);
  });
  test('is made at once when the page is hidden', async () => {
    refresher.hurry();
    refresher.changed();
    refresher.hurry();
    await vi.advanceTimersByTimeAsync(0);
    expect(taken).toBe(1);
  });
});
