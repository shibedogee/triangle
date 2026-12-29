import { describe, expect, test } from 'vitest';
import { Frontier } from '../../src/runtime/nav-search.ts';

/** Goes through a graph that is given as `from: { to: cost }`. */
function explore(graph: Readonly<Record<number, Readonly<Record<number, number>>>>, from: number, frontier = new Frontier()) {
  const order: number[] = [];
  frontier.begin(Object.keys(graph).length);
  frontier.reach(from, 0, -1, 0);
  for (let at = frontier.next(); at >= 0; at = frontier.next()) {
    order.push(at);
    for (const [to, cost] of Object.entries(graph[at]!)) frontier.reach(Number(to), frontier.costOf(at) + cost, at, 0);
  }
  return { order, frontier };
}

describe('the frontier of a search', () => {
  test('gives the cheapest place first, and remembers how each was reached', () => {
    const { order, frontier } = explore({ 0: { 1: 4, 2: 1 }, 1: { 3: 1 }, 2: { 1: 2, 3: 5 }, 3: {} }, 0);
    expect(order).toEqual([0, 2, 1, 3]);
    expect([0, 1, 2, 3].map((at) => frontier.costOf(at))).toEqual([0, 3, 1, 4]);
    expect(frontier.trace(3)).toEqual([0, 2, 1, 3]);
  });

  test('forgets everything when the next search begins', () => {
    const { frontier } = explore({ 0: { 1: 1 }, 1: {}, 2: {} }, 0);
    expect(explore({ 0: {}, 1: {}, 2: { 0: 1 } }, 2, frontier).order).toEqual([2, 0]);
    expect(frontier.costOf(1)).toBe(Infinity);
  });
});
