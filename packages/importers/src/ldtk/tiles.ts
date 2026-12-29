/** Puts the tiles of a layer into a map. */
import type { LooseTile, TileChunk } from 'triangle/files';
import type { TileInstance } from './format.ts';

const FLIP_X = 0x80000000;
const FLIP_Y = 0x40000000;
/** Cells on each side of a chunk, as the editor writes them. */
const SIZE = 16;

const mod = (value: number, by: number): number => ((value % by) + by) % by;

/** Cells as the chunks of a file, without the empty ones. */
export function toChunks(cells: Iterable<readonly [column: number, row: number, cell: number]>): TileChunk[] {
  const chunks = new Map<string, { column: number; row: number; width: number; cells: number[] }>();
  for (const [column, row, cell] of cells) {
    const [left, top] = [column - mod(column, SIZE), row - mod(row, SIZE)];
    const key = `${left},${top}`;
    let chunk = chunks.get(key);
    if (chunk === undefined) chunks.set(key, (chunk = { column: left, row: top, width: SIZE, cells: new Array<number>(SIZE * SIZE).fill(0) }));
    chunk.cells[(row - top) * SIZE + column - left] = cell;
  }
  return [...chunks.values()].sort((a, b) => a.row - b.row || a.column - b.column);
}

export interface PlacedTiles {
  readonly chunks: readonly TileChunk[];
  readonly loose: readonly LooseTile[];
  /** Where the grid starts, in pixels of the layer. */
  readonly offset: readonly [x: number, y: number];
}

export interface PlaceOptions {
  /** Pixels of a tile, and of a cell of the layer. */
  readonly tileSize: number;
  readonly gridSize: number;
  readonly pivot: readonly [x: number, y: number];
  /** The number of a tile in the image, or -1. */
  readonly idOf: (x: number, y: number) => number;
}

/**
 * LDtk can put many tiles on top of each other, beside the grid too. The lowest ones that fit go into
 * the grid, where they can be painted over. The others lie above it, in the same order.
 */
export function placeTiles(tiles: readonly TileInstance[], { tileSize, gridSize, pivot, idOf }: PlaceOptions): PlacedTiles {
  const placed = tiles.flatMap(({ px, src, f, a = 1 }) => {
    const id = idOf(...src);
    if (id < 0) return [];
    const [flipX, flipY] = [(f & 1) !== 0, (f & 2) !== 0];
    const room = gridSize - tileSize;
    return [{
      cell: ((id + 1) | (flipX ? FLIP_X : 0) | (flipY ? FLIP_Y : 0)) >>> 0,
      x: px[0] + (flipX ? 1 - pivot[0] : pivot[0]) * room,
      y: px[1] + (flipY ? 1 - pivot[1] : pivot[1]) * room,
      alpha: a,
    }];
  });
  const offset = [mostCommon(placed.map(({ x }) => mod(x, tileSize))), mostCommon(placed.map(({ y }) => mod(y, tileSize)))] as const;
  const cells = new Map<string, readonly [number, number, number]>();
  /** Cells that have something in them already. */
  const used = new Set<string>();
  const loose: LooseTile[] = [];
  for (const { cell, x: left, y: top, alpha } of placed) {
    const [x, y] = [left - offset[0], top - offset[1]];
    const [column, row] = [Math.floor(x / tileSize), Math.floor(y / tileSize)];
    const isOnGrid = mod(x, tileSize) === 0 && mod(y, tileSize) === 0;
    const key = `${column},${row}`;
    if (isOnGrid && alpha === 1 && !used.has(key)) cells.set(key, [column, row, cell]);
    else loose.push(alpha === 1 ? [cell, x, y] : [cell, x, y, alpha]);
    for (let down = row; down * tileSize < y + tileSize; down++) {
      for (let across = column; across * tileSize < x + tileSize; across++) used.add(`${across},${down}`);
    }
  }
  return { chunks: toChunks(cells.values()), loose, offset };
}

function mostCommon(values: readonly number[]): number {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort(([a, one], [b, other]) => other - one || a - b)[0]?.[0] ?? 0;
}
