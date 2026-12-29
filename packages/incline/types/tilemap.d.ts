import type { AssetPath, CategoryName } from './names.js';
import type { BlendMode } from './graphics.js';
import type { Color, Rect, Vec2 } from './math.js';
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
  /** Its number in the tileset, starting at 0. Further tilesets of a map go on counting. */
  readonly id: number;
  /** Whether bodies collide with it. */
  readonly solid: boolean;
  /** Whether it can be jumped through from below and stood on from above. */
  readonly oneWay: boolean;
  /** The terrain it belongs to, or null. */
  readonly terrain: string | null;
  /** Values that were given to it in the asset editor, in Tiled or in LDtk. */
  readonly properties: Readonly<Record<string, string | number | boolean>>;
}

/** How a tile is placed: first mirrored, then turned. */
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
  /** Which layer of a map from Tiled. Default the first one with tiles. */
  readonly layer?: string;
  /** The tiles, for a map that a script fills. Lights use the normal map that the file names. */
  readonly tileset?: AssetPath;
  /** Width and height of a tile in meters. Default from its pixels and `pixelsPerMeter`. */
  readonly tileSize?: readonly [width: number, height: number];
  /**
   * Default that of the map file, or `square`. Hexagons point up, and every second row, starting
   * with row 1, is shifted to the right.
   */
  readonly shape?: 'square' | 'isometric' | 'hexagonal';
  /** Whether solid tiles get a static body, which is `node.body`. Default true. */
  readonly collides?: boolean;
  /** The collision category of solid tiles. Default "Default". */
  readonly category?: CategoryName;
  /** Categories that solid tiles touch. Default all. */
  readonly collidesWith?: readonly CategoryName[];
  /** Of solid tiles. Default 0.4. */
  readonly friction?: number;
  /** Of solid tiles. 0 is no bounce, 1 a full one. Default 0. */
  readonly bounce?: number;
  /** `#RRGGBB`. Default white, which leaves the tiles as they are. */
  readonly tint?: string;
  /** 0 to 1. Default 1. */
  readonly alpha?: number;
  /** Default `normal`. */
  readonly blend?: BlendMode;
}

/**
 * A grid of tiles. The node is at the top left corner of the cell (0, 0), and in an isometric map
 * at its upper corner. Its colliders follow when tiles change, at the next physics step. Lights use the
 * normal map of the tileset, if it has one.
 *
 * A map that was imported from LDtk can have further tiles that lie on top of each other or beside the
 * grid. They are only seen: nothing collides with them, and `get`, `area` and `forEach` don't know them.
 * `bounds` includes them, and `clear` takes them away too.
 */
export interface Tilemap {
  /** The form of the grid. */
  readonly shape: 'square' | 'isometric' | 'hexagonal';
  /** Width and height of a tile in meters. */
  readonly tileSize: Readonly<Vec2>;
  /** The smallest part of the grid that holds all tiles, counted in cells. */
  readonly area: Rect;
  /** Around all tiles, in meters from the node, or null if the map is empty. */
  readonly bounds: Rect | null;
  /** Multiplied with the tiles. White, `0xffffff`, leaves them as they are. */
  tint: Color;
  /** 0 is invisible, 1 is solid. */
  alpha: number;
  /** How it is mixed with what is behind it. */
  blend: BlendMode;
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
