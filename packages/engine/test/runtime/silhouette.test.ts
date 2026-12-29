import { describe, expect, it } from 'vitest';
import { crossingOf, type Outline, signedArea } from '../../src/outline.ts';
import type { DrawItem, Texture } from '../../src/render/types.ts';
import { MeshBuilder } from '../../src/runtime/quads.ts';
import { findAreas, type Mask, traceMask } from '../../src/runtime/silhouette.ts';

/** A mask as text: # is solid. */
function drawn(text: string): Mask {
  const rows = text.trim().split('\n').map((row) => row.trim());
  return { width: rows[0]!.length, height: rows.length, isSolid: Uint8Array.from(rows.join(''), (letter) => (letter === '#' ? 1 : 0)) };
}
function round(size: number, isSolid: (fromMiddle: number) => boolean): Mask {
  const middle = size / 2 - 0.5;
  return { width: size, height: size, isSolid: Uint8Array.from({ length: size * size }, (_, i) => (isSolid(Math.hypot((i % size) - middle, Math.floor(i / size) - middle)) ? 1 : 0)) };
}
/** The corners, beginning with the one at the top left. */
function fromTop(outline: Outline): Outline {
  const first = outline.reduce((best, [x, y], i) => (y < outline[best]![1] || (y === outline[best]![1] && x < outline[best]![0]) ? i : best), 0);
  return [...outline.slice(first), ...outline.slice(0, first)];
}

describe('the outline of a picture', () => {
  it('has the exact corners of what is made of rectangles', () => {
    const [cup, ...others] = traceMask(drawn(`
      ##....##
      ##....##
      ##....##
      ########
      ########`), 8);
    expect(others).toEqual([]);
    expect(cup!.holes).toEqual([]);
    expect(fromTop(cup!.outline)).toEqual([[0, 0], [2, 0], [2, 3], [6, 3], [6, 0], [8, 0], [8, 5], [0, 5]]);
  });

  it('finds holes, and areas in holes', () => {
    const areas = traceMask(drawn(`
      #########..
      #.......#..
      #.#####.#..
      #.#...#.#.#
      #.#.#.#.#..
      #.#...#.#..
      #.#####.#..
      #.......#..
      #########..`), 1);
    expect(areas.map(({ outline }) => signedArea(outline))).toEqual([81, 25, 1, 1]);
    expect(areas.map(({ holes }) => holes.map(signedArea))).toEqual([[-49], [-9], [], []]);
  });

  it('has few corners when it is round', () => {
    for (const size of [16, 64, 128, 1000]) {
      const [disc] = traceMask(round(size, (distance) => distance < size / 2), size);
      expect(disc!.outline.length).toBeLessThan(26);
      expect(signedArea(disc!.outline) / (Math.PI * (size / 2) ** 2)).toBeCloseTo(1, 1);
      const [ring] = traceMask(round(size, (distance) => distance < size / 2 && distance > size / 4), size);
      expect(ring!.holes).toHaveLength(1);
      expect(-signedArea(ring!.holes[0]!) / (Math.PI * (size / 4) ** 2)).toBeCloseTo(1, 0);
    }
  });

  it('leaves out specks, and never crosses itself', () => {
    let seed = 1;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let share = 0.1; share < 1; share += 0.1) {
      const noise = { width: 60, height: 60, isSolid: Uint8Array.from({ length: 3600 }, () => (random() < share ? 1 : 0)) };
      for (const { outline, holes } of traceMask(noise, 60)) {
        expect(signedArea(outline)).toBeGreaterThanOrEqual(30);
        for (const each of [outline, ...holes]) expect(crossingOf(each)).toBeNull();
      }
    }
    const speck = drawn('##########.#\n##########..'.padEnd(12));
    expect(traceMask(speck, 12)).toHaveLength(1);
    expect(traceMask({ width: 3, height: 3, isSolid: new Uint8Array(9) }, 3)).toEqual([]);
  });
});

describe('where a node has something to see', () => {
  const texture = { width: 4, height: 2 } as Texture;
  /** Only its left half is solid. */
  const half = drawn('##..\n##..');
  const sprite = (more: object): DrawItem =>
    ({ texture, frame: null, a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0, width: 2, height: 1, anchorX: 0.5, anchorY: 1, flipX: false, flipY: false, tint: 0, alpha: 1, z: 0, ...more }) as DrawItem;
  const outlineOf = (items: readonly DrawItem[], mask: Mask | null): Outline => {
    const areas = findAreas(items, () => mask);
    expect(areas).toHaveLength(1);
    return fromTop(areas[0]!.outline);
  };

  it('is in meters around it', () => {
    expect(outlineOf([sprite({})], null)).toEqual([[-1, -1], [1, -1], [1, 0], [-1, 0]]);
    expect(outlineOf([sprite({})], half)).toEqual([[-1, -1], [0, -1], [0, 0], [-1, 0]]);
    expect(outlineOf([sprite({ flipX: true })], half)).toEqual([[0, -1], [1, -1], [1, 0], [0, 0]]);
    expect(outlineOf([sprite({ frame: { x: 1, y: 0, width: 2, height: 2 } })], half)).toEqual([[-1, -1], [0, -1], [0, 0], [-1, 0]]);
    expect(findAreas([sprite({ frame: { x: 2, y: 0, width: 2, height: 2 } })], () => half)).toEqual([]);
  });

  it('joins tiles, also turned ones', () => {
    const mesh = new MeshBuilder(true, false).begin({ width: 4, height: 4 } as Texture);
    const all = { x: 0, y: 0, width: 4, height: 4 };
    // Two whole tiles, and one that is turned by a quarter, clockwise: its left half is at the top then.
    const tiles = { ...drawn('##..\n##..\n##..\n##..') };
    mesh.quad(2, 0, 0, 2, 0, 0, { ...all, width: 2 });
    mesh.quad(2, 0, 0, 2, 2, 0, { ...all, width: 2 });
    mesh.quad(0, 2, -2, 0, 6, 0, all);
    mesh.end();
    const item = { ...sprite({}), mesh } as unknown as DrawItem;
    delete (item as { anchorX?: number }).anchorX;
    expect(outlineOf([item], tiles)).toEqual([[0, 0], [6, 0], [6, 1], [4, 1], [4, 2], [0, 2]]);
  });

  it('is found on a large map, too', () => {
    const mesh = new MeshBuilder(true, false).begin({ width: 64, height: 64 } as Texture);
    const tile = { x: 0, y: 0, width: 64, height: 64 };
    for (let column = 0; column < 200; column++) mesh.quad(1, 0, 0, 1, column, 40, tile);
    for (let row = 0; row < 40; row++) mesh.quad(1, 0, 0, 1, 100, row, tile);
    mesh.end();
    const item = { mesh } as unknown as DrawItem;
    expect(outlineOf([item], null)).toEqual([[100, 0], [101, 0], [101, 40], [200, 40], [200, 41], [0, 41], [0, 40], [100, 40]]);
  });
});
