import type { AssetPath } from './names.js';
import type { Rect, Vec2 } from './math.js';
import type { Unsubscribe } from './events.js';

/** A place in the grid. Both can be negative. */
export interface Cell {
  /** Counts to the right. */
  readonly column: number;
  /** Counts down. */
  readonly row: number;
}

/** A tile of a tileset. */
export interface Tile {
  /** Its number in the tileset, starting at 0. */
  readonly id: number;
  /** Whether bodies collide with it. */
  readonly solid: boolean;
  /** The terrain it belongs to, or null. */
  readonly terrain: string | null;
  /** Values that were given to it in the asset editor or in Tiled. */
  readonly properties: Readonly<Record<string, string | number | boolean>>;
}

/** How a tile is placed. */
export interface TilePlacement {
  /** Mirrors it left to right. */
  readonly flipX?: boolean;
  /** Mirrors it top to bottom. */
  readonly flipY?: boolean;
  /** Turns it clockwise, by 0 to 3 quarters. */
  readonly turns?: 0 | 1 | 2 | 3;
}

/** What a tilemap is made from. */
export interface TilemapDef {
  /** The map file, from the editor or from Tiled. */
  readonly map?: AssetPath;
  /** The tiles, for a map that a script fills. */
  readonly tileset?: AssetPath;
  /** Width and height of a tile in meters. Default from its pixels and `pixelsPerMeter`. */
  readonly tileSize?: readonly [width: number, height: number];
  /** Default `square`. */
  readonly shape?: 'square' | 'isometric' | 'hexagonal';
  /** Whether solid tiles get a static body. Default true. */
  readonly collides?: boolean;
}

/** A grid of tiles. Its colliders follow when tiles change, at the next physics step. */
export interface Tilemap {
  /** The form of the grid. */
  readonly shape: 'square' | 'isometric' | 'hexagonal';
  /** Width and height of a tile in meters. */
  readonly tileSize: Readonly<Vec2>;
  /** The smallest part of the grid that holds all tiles, counted in cells. */
  readonly bounds: Rect;
  /** The tile in a cell, or null if it is empty. */
  get(column: number, row: number): Tile | null;
  /** Puts a tile in a cell. Null empties it. */
  set(column: number, row: number, tile: number | null, placement?: TilePlacement): void;
  /** Puts the same tile in all cells of a rectangle. */
  fill(area: Rect, tile: number | null): void;
  /**
   * Puts a terrain in these cells and picks the edges and corners that fit, there and around
   * them. Null takes the terrain away.
   */
  paint(cells: readonly Cell[], terrain: string | null): void;
  /** Empties the whole map. */
  clear(): void;
  /** The cell at a point in the world. */
  cellAt(x: number, y: number): Cell;
  /** The middle of a cell in the world. */
  centerOf(column: number, row: number): Vec2;
  /** The cells next to one: 4 for squares, 6 for hexagons. */
  neighbors(column: number, row: number): Cell[];
  /** Calls the function for every cell that isn't empty. */
  forEach(visit: (tile: Tile, column: number, row: number) => void): void;
  /** Called after a cell has changed. */
  onChange(listener: (column: number, row: number, tile: Tile | null) => void): Unsubscribe;
}
