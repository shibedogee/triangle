import { describe, expect, test } from 'vitest';
import type { Vec2 } from '../../src/math.ts';
import { Navigation } from '../../src/runtime/navigation.ts';

const places = (path: readonly Vec2[] | null) => path?.map(({ x, y }) => [x, y].map((value) => Math.round(value * 100) / 100));

/** A square of 4 points with a side of 4 m, and a shortcut from corner to corner over a fifth one. */
function square() {
  const points = Navigation.createPoints();
  points.add('a', 0, 0);
  points.add('b', 4, 0);
  points.add('c', 4, 4);
  points.add('d', 0, 4);
  points.add('middle', 2, 2);
  points.connect('a', 'b');
  points.connect('b', 'c');
  points.connect('c', 'd');
  points.connect('a', 'middle');
  points.connect('middle', 'c');
  return points;
}

describe("a map of a game's own points", () => {
  test('finds the shortest way from point to point', () => {
    const points = square();
    expect(points.findRoute('a', 'c')).toEqual(['a', 'middle', 'c']);
    expect(points.findRoute('a', 'd')).toEqual(['a', 'middle', 'c', 'd']);
    expect(points.findRoute('a', 'a')).toEqual(['a']);
    points.add('island', 9, 9);
    expect(points.findRoute('a', 'island')).toBeNull();
    expect(() => points.findRoute('a', 'z')).toThrow('There is no point "z"');
  });

  test('changes with its points and connections', () => {
    const points = square();
    points.setOpen('middle', false);
    expect(points.findRoute('a', 'c')).toEqual(['a', 'b', 'c']);
    points.setOpen('middle', true);
    points.setCost('middle', 9);
    expect(points.findRoute('a', 'c')).toEqual(['a', 'b', 'c']);
    points.setCost('middle', 1);
    points.moveTo('middle', 2, 30);
    expect(points.findRoute('a', 'c')).toEqual(['a', 'b', 'c']);
    points.moveTo('middle', 2, 2);
    points.disconnect('middle', 'c');
    expect(points.findRoute('a', 'c')).toEqual(['a', 'b', 'c']);
    points.connect('middle', 'c', { cost: 5 });
    expect(points.findRoute('a', 'c')).toEqual(['a', 'b', 'c']);
    points.remove('b');
    expect(points.findRoute('a', 'c')).toEqual(['a', 'middle', 'c']);
    expect(points.ids).toEqual(['a', 'c', 'd', 'middle']);
    expect(points.connectionsOf('a')).toEqual(['middle']);
    expect(points.placeOf('d')).toEqual({ x: 0, y: 4 });
    expect([points.has('b'), points.has('c')]).toEqual([false, true]);
    // A number that was free is used again without its old connections.
    points.add('new', 0, 1);
    expect(points.connectionsOf('new')).toEqual([]);
  });

  test('can have connections that go one way only', () => {
    const points = Navigation.createPoints();
    points.add(1, 0, 0);
    points.add(2, 3, 0);
    points.connect(1, 2, { oneWay: true });
    expect(points.findRoute(1, 2)).toEqual([1, 2]);
    expect(points.findRoute(2, 1)).toBeNull();
    expect(places(points.findPath(1, 0, 2, 0))).toEqual([[1, 0], [2, 0]]);
    expect(points.findPath(2, 0, 1, 0)).toBeNull();
  });

  test('leads from anywhere over the nearest places on its lines', () => {
    const points = square();
    // Not back to the corner, though that point is nearer than any other.
    expect(places(points.findPath(1.5, -1, 4, 5))).toEqual([[1.5, -1], [1.5, 0], [4, 0], [4, 4], [4, 5]]);
    expect(places(points.findPath(1, 0, 3, 0))).toEqual([[1, 0], [3, 0]]);
    expect(points.nearest(3.5, 0.5)).toBe('b');
    expect(Navigation.createPoints().findPath(0, 0, 1, 1)).toBeNull();
    const single = Navigation.createPoints();
    single.add('only', 2, 2);
    expect(places(single.findPath(0, 0, 4, 4))).toEqual([[0, 0], [2, 2], [4, 4]]);
  });

  test('refuses what makes no sense', () => {
    const points = square();
    expect(() => points.add('a', 1, 1)).toThrow('There is a point "a" already');
    expect(() => points.connect('a', 'a')).toThrow('to itself');
    expect(() => points.connect('a', 'b', { cost: 0 })).toThrow('above 0');
    expect(() => points.setCost('a', -1)).toThrow('above 0');
  });

  test('goes as near as it can if there is no way', () => {
    const points = square();
    points.disconnect('b', 'c');
    points.disconnect('middle', 'c');
    expect(points.findPath(0, 0, 4, 4)).toBeNull();
    expect(places(points.findPath(0, 0, 4, 4, { nearest: true }))).toEqual([[0, 0], [2, 2]]);
  });

  test('shares the ways to its goals, and works them out again after a change', () => {
    const points = square();
    const routes = points.routesTo(4, 5);
    expect(places(routes.pathFrom(1.5, -1))).toEqual(places(points.findPath(1.5, -1, 4, 5)));
    expect(routes.distanceFrom(4, 0)).toBeCloseTo(4);
    expect(places(routes.pathFrom(4, 3))).toEqual([[4, 3], [4, 4], [4, 5]]);
    const before = routes.changes;
    points.setOpen('c', false);
    expect(routes.changes).not.toBe(before);
    expect(places(routes.pathFrom(0, 0))).toEqual([[0, 0], [2, 2], [4, 5]]);
    points.setOpen('c', true);
    // Each goes to the goal that is nearest for it.
    routes.goals = [[0, 0], [4, 4]];
    expect(places(routes.pathFrom(0, 0.5))!.at(-1)).toEqual([0, 0]);
    expect(places(routes.pathFrom(4, 1))).toEqual([[4, 1], [4, 4]]);
    routes.goals = [];
    expect([routes.pathFrom(0, 0), routes.distanceFrom(0, 0)]).toEqual([null, Infinity]);
  });

  test('has no shared way against a line that goes one way only', () => {
    const points = Navigation.createPoints();
    points.add(1, 0, 0);
    points.add(2, 3, 0);
    points.add(3, 6, 0);
    points.connect(1, 2, { oneWay: true });
    points.connect(2, 3);
    expect(points.routesTo(6, 0).distanceFrom(1, 0)).toBeCloseTo(5);
    expect(points.routesTo(0, 0).pathFrom(6, 0)).toBeNull();
    expect(points.routesTo(1, 0).pathFrom(2, 0)).toBeNull();
  });
});
