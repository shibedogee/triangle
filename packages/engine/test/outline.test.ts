import { describe, expect, it } from 'vitest';
import { crossingOf, cutHoles, type Outline, signedArea, splitConvex } from '../src/outline.ts';

const total = (outlines: readonly Outline[]): number => outlines.reduce((sum, each) => sum + Math.abs(signedArea(each)), 0);
const square = (x: number, y: number, size: number): Outline => [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];

describe('an outline', () => {
  it('is cut into few convex pieces', () => {
    const cup: Outline = [[0, 0], [1, 0], [1, 2], [5, 2], [5, 0], [6, 0], [6, 3], [0, 3]];
    const pieces = splitConvex(cup)!;
    expect(pieces).toHaveLength(3);
    expect(total(pieces)).toBeCloseTo(10, 9);
  });

  it('is cut where a round one has too many corners', () => {
    const round = Array.from({ length: 20 }, (_, i) => [Math.cos((i * Math.PI) / 10), Math.sin((i * Math.PI) / 10)] as const);
    const pieces = splitConvex(round)!;
    expect(pieces.length).toBeLessThanOrEqual(4);
    expect(Math.max(...pieces.map(({ length }) => length))).toBeLessThanOrEqual(8);
    expect(total(pieces)).toBeCloseTo(Math.abs(signedArea(round)), 9);
  });

  it('can be a comb, a spiral and a star, in either direction', () => {
    const comb = [...Array.from({ length: 10 }, (_, i) => [i, i % 2 === 0 ? 0 : 5] as const), [9, 6], [0, 6]] as const;
    const spiral: Outline = [[0, 0], [7, 0], [7, 7], [2, 7], [2, 3], [4, 3], [4, 5], [5, 5], [5, 2], [1, 2], [1, 8], [8, 8], [8, -1], [0, -1]];
    const star = Array.from({ length: 10 }, (_, i) => [Math.cos((i * Math.PI) / 5) * (1 + (i % 2)), Math.sin((i * Math.PI) / 5) * (1 + (i % 2))] as const);
    for (const outline of [comb, spiral, star]) {
      for (const each of [outline, outline.toReversed()]) {
        const pieces = splitConvex(each)!;
        expect(total(pieces)).toBeCloseTo(Math.abs(signedArea(outline)), 6);
        expect(pieces.length).toBeLessThan(outline.length - 2);
      }
    }
  });

  it('that crosses itself has no pieces', () => {
    const bow: Outline = [[0, 0], [1, 1], [1, 0], [0, 1]];
    expect(crossingOf(bow)).toEqual([0, 2]);
    expect(splitConvex(bow)).toBeNull();
    expect(crossingOf(square(0, 0, 1))).toBeNull();
  });

  it('with holes is cut into some without', () => {
    const outer = square(0, 0, 10);
    expect(cutHoles(outer, [])).toEqual([outer]);
    const one = cutHoles(outer, [square(3, 3, 4).toReversed()]);
    expect(one).toHaveLength(2);
    expect(total(one)).toBeCloseTo(84, 9);
    const three = cutHoles(outer, [square(1, 1, 2), square(5, 2, 3), square(2, 6, 2)].map((each) => each.toReversed()));
    expect(three.length).toBeLessThanOrEqual(5);
    expect(total(three)).toBeCloseTo(100 - 4 - 9 - 4, 9);
    for (const each of [...one, ...three]) {
      expect(new Set(each.map(String)).size).toBe(each.length);
      expect(crossingOf(each)).toBeNull();
      expect(splitConvex(each)).not.toBeNull();
    }
  });
});
