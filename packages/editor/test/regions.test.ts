import { expect, test } from 'vitest';
import { addRegion, COLORS, regionsIn, renamed, rowsOf, snapped, withRegions } from '../src/project/regions.ts';

test('new regions get a name and a color that no other has', () => {
  const first = addRegion({ bus: 'Music' }, { from: 1.000004, to: 2 });
  expect(first).toEqual({ name: 'Region 1', def: { bus: 'Music', regions: { 'Region 1': { from: 1, to: 2, color: COLORS[0] } } } });
  const second = addRegion({ regions: { chorus: { from: 0, to: 1, color: COLORS[1] }, 'Region 1': { from: 1, to: 2 } } }, { from: 3, to: 4 });
  expect([second.name, second.def.regions!['Region 2']!.color]).toEqual(['Region 2', COLORS[0]]);
  const many = Object.fromEntries(COLORS.map((color, index) => [`${index}`, { from: 0, to: 1, color }]));
  expect(COLORS).toContain(addRegion({ regions: many }, { from: 0, to: 1 }).def.regions!['Region 1']!.color);
});

test('the last one that goes takes the list with it', () => {
  expect(withRegions({ bus: 'Music', regions: { a: { from: 0, to: 1 } } }, {})).toEqual({ bus: 'Music' });
});

test('a region keeps its place in the list with a new name', () => {
  expect(Object.keys(renamed({ a: { from: 0, to: 1 }, b: { from: 1, to: 2 }, c: { from: 2, to: 3 } }, 'b', 'chorus'))).toEqual(['a', 'chorus', 'c']);
});

test('regions that overlap get rows of their own, and others share them', () => {
  const { rows, count } = rowsOf({ c: { from: 4, to: 6 }, song: { from: 0, to: 9 }, a: { from: 0, to: 4 }, b: { from: 3, to: 5 } });
  expect(count).toBe(3);
  expect(Object.fromEntries(rows)).toEqual({ song: 0, a: 1, b: 2, c: 1 });
  expect(rowsOf({})).toEqual({ rows: new Map(), count: 0 });
});

test('what is cut off a clip moves its regions, and takes some away', () => {
  const regions = { before: { from: 0, to: 2 }, over: { from: 1, to: 3, event: 'x' }, inside: { from: 3, to: 4 }, end: { from: 4.5, to: 9 }, after: { from: 5, to: 6 } };
  expect(regionsIn(regions, { from: 2, to: 5 })).toEqual({ over: { from: 0, to: 1, event: 'x' }, inside: { from: 1, to: 2 }, end: { from: 2.5, to: 3 } });
});

test('a time goes to the nearest place that is close enough', () => {
  expect([snapped(1.04, [0, 1, 1.05], 0.1), snapped(1.4, [0, 1], 0.1), snapped(1, [], 1)]).toEqual([1.05, 1.4, 1]);
});
