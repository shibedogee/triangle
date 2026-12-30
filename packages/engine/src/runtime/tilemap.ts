import type { Rect, Vec2 } from '../math.ts';
import { NameError } from '../errors.ts';
import type { Shape, ShapeDef } from '../physics/types.ts';
import type { BlendMode, Frame, Texture } from '../render/types.ts';
import type { Affine } from './affine.ts';
import type { DrawList } from './draw-list.ts';
import { arrayOf, boolean, color, fraction, notNegative, object, oneOf, optional, pair, parseColor, type Place, positive, text } from './files/check.ts';
import { pictureInGrid } from './files/sheet-file.ts';
import {
  DIRECTIONS,
  type GridShape,
  type LooseTile,
  readTilemap,
  readTileset,
  rectangle,
  type TileChunk,
  type TileDef,
  type TilemapSource,
  type TilesetSource,
} from './files/tile-files.ts';
import type { Edge } from './lighting.ts';
import type { Node2D } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks, Visual } from './parts.ts';
import { MeshBuilder, packColor } from './quads.ts';
import { Signal, type Unsubscribe } from './signal.ts';
import { checkBlend } from './sprite.ts';
import { joinOutlines, type TileOutline } from './tile-outlines.ts';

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
  /** Values that were given to it in the asset editor or in Tiled. */
  readonly properties: Readonly<Record<string, string | number | boolean>>;
}

/** How a tile is placed: first mirrored, then turned. */
export interface TilePlacement {
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  /** Turns it clockwise, by 0 to 3 quarters. */
  readonly turns?: 0 | 1 | 2 | 3;
}

export interface TilemapDef {
  /** The map file, from the editor or from Tiled. */
  readonly map?: string;
  /** Which layer of a map from Tiled. Default the first one with tiles. */
  readonly layer?: string;
  /** The tiles, for a map that a script fills. */
  readonly tileset?: string;
  /** Width and height of a tile in meters. Default from its pixels and `pixelsPerMeter`. */
  readonly tileSize?: readonly [width: number, height: number];
  /** Default that of the map file, or `square`. */
  readonly shape?: GridShape;
  /** Whether bodies collide with solid tiles. Default true. */
  readonly collides?: boolean;
  /** The collision category of solid tiles. Default "Default". */
  readonly category?: string;
  /** Categories that solid tiles touch. Default all. */
  readonly collidesWith?: readonly string[];
  /** Of solid tiles. Default 0.4. */
  readonly friction?: number;
  /** Of solid tiles. Default 0. */
  readonly bounce?: number;
  /** `#RRGGBB`. Default white. */
  readonly tint?: string;
  /** 0 to 1. Default 1. */
  readonly alpha?: number;
  /** Default `normal`. */
  readonly blend?: BlendMode;
}

export const checkTilemap = object<TilemapDef>({
  map: optional(text),
  layer: optional(text),
  tileset: optional(text),
  tileSize: optional(pair(positive)),
  shape: optional(oneOf('square', 'isometric', 'hexagonal')),
  collides: optional(boolean),
  category: optional(text),
  collidesWith: optional(arrayOf(text)),
  friction: optional(notNegative),
  bounce: optional(notNegative),
  tint: optional(color),
  alpha: optional(fraction),
  blend: optional(checkBlend),
});

/** Cells on each side of a chunk. */
const SIZE = 32;

// The bits of a cell, next to the number of its tile. They are those of Tiled.
const FLIP_X = 0x80000000;
const FLIP_Y = 0x40000000;
const DIAGONAL = 0x20000000;
const NUMBER = 0x0fffffff;

/** A tileset that is ready to draw. */
interface Tileset {
  /** The number of its first tile, as `Tile.id` counts. */
  readonly first: number;
  readonly count: number;
  readonly source: TilesetSource;
  readonly texture: Texture;
  readonly normalMap: Texture | null;
}

/** What the map knows of a tile. */
interface TileInfo {
  readonly tile: Tile;
  readonly set: number;
  readonly frame: Frame;
  readonly def: TileDef;
  readonly animation: { readonly infos: readonly number[]; readonly fps: number } | null;
}

interface Chunk {
  /** Its place, counted in chunks. */
  readonly column: number;
  readonly row: number;
  readonly cells: Uint32Array;
  count: number;
  /** One for each tileset. */
  readonly meshes: MeshBuilder[];
  /** The moving tiles in it, and what they showed when it was last drawn. */
  moving: readonly TileInfo[];
  /** Null until it is drawn, and after it has changed. */
  movingKey: string | null;
  outlines: readonly TileOutline[] | null;
  shapes: Shape<Node2D>[];
}

const EMPTY_AREA: Rect = Object.freeze({ x: 0, y: 0, width: 0, height: 0 });

/** Turns mirrored and turned tiles into the bits that Tiled uses for them. */
function bitsOf({ flipX = false, flipY = false, turns = 0 }: TilePlacement): number {
  // The matrix (a, b, c, d) for where the right side and the lower side of the tile go.
  let [a, b, c, d] = [flipX ? -1 : 1, 0, 0, flipY ? -1 : 1];
  for (let turn = 0; turn < turns; turn++) [a, b, c, d] = [-b, a, -d, c];
  const isDiagonal = a === 0;
  const signX = isDiagonal ? c : a;
  const signY = isDiagonal ? b : d;
  return ((isDiagonal ? DIAGONAL : 0) | (signX < 0 ? FLIP_X : 0) | (signY < 0 ? FLIP_Y : 0)) >>> 0;
}

/** Where the right side and the lower side of a tile with these bits go. */
function matrixOf(cell: number): readonly [a: number, b: number, c: number, d: number] {
  const signX = (cell & FLIP_X) !== 0 ? -1 : 1;
  const signY = (cell & FLIP_Y) !== 0 ? -1 : 1;
  return (cell & DIAGONAL) !== 0 ? [0, signY, signX, 0] : [signX, 0, 0, signY];
}

const wrap = (value: number): number => ((value % SIZE) + SIZE) % SIZE;
const chunkKey = (column: number, row: number): number => (row + 0x100000) * 0x200000 + (column + 0x100000);

/**
 * A grid of tiles. The node is at the top left corner of the cell (0, 0), and in an isometric map
 * at its upper corner. Its colliders follow when tiles change, at the next physics step.
 */
export class Tilemap implements Visual, PartHooks {
  readonly shape: GridShape;
  /** Width and height of a tile in meters. */
  readonly tileSize: Readonly<Vec2>;
  tint = 0xffffff;
  alpha = 1;
  blend: BlendMode = 'normal';
  readonly #owner: NodeState;
  readonly #sets: readonly Tileset[];
  /** By `Tile.id`. Made when a tile is first needed. */
  readonly #infos: (TileInfo | undefined)[] = [];
  readonly #tileCount: number;
  readonly #chunks = new Map<number, Chunk>();
  /** Meters per pixel of the tiles. */
  readonly #scaleX: number;
  readonly #scaleY: number;
  /** What the shapes of solid tiles have in common, or null if there are none. */
  readonly #material: Omit<ShapeDef, 'kind'> | null;
  readonly #changed = new Signal<readonly [column: number, row: number, tile: Tile | null]>();
  /** Chunks whose colliders are not up to date. */
  readonly #outdated = new Set<Chunk>();
  /** The tiles that fit for a terrain, with the sides that they join. */
  readonly #terrains = new Map<string, readonly { readonly id: number; readonly joins: number }[]>();
  #loose: readonly LooseTile[] = [];
  readonly #looseMesh = new MeshBuilder(true, true);
  #looseMoving: readonly TileInfo[] = [];
  #looseKey: string | null = null;
  #time = 0;

  constructor(
    owner: NodeState,
    sets: readonly Omit<Tileset, 'count'>[],
    { shape, tileSize, cellPixels }: Pick<TilemapSource, 'shape' | 'cellPixels'> & { readonly tileSize: Vec2 },
    material: Omit<ShapeDef, 'kind'> | null,
  ) {
    this.#owner = owner;
    this.shape = shape;
    this.tileSize = tileSize;
    this.#material = material;
    this.#sets = sets.map(({ first, source, texture, normalMap }) => {
      const { width, height, spacing = 0, margin = 0 } = source.grid;
      const columns = Math.max(Math.floor((texture.width - 2 * margin + spacing) / (width + spacing)), 1);
      const rows = Math.max(Math.floor((texture.height - 2 * margin + spacing) / (height + spacing)), 1);
      return { first, count: columns * rows, source, texture, normalMap };
    });
    this.#tileCount = this.#sets.reduce((most, { first, count }) => Math.max(most, first + count), 0);
    const { width, height } = this.#sets[0]!.source.grid;
    const [pixelsX, pixelsY] = cellPixels ?? [width, height];
    this.#scaleX = tileSize.x / pixelsX;
    this.#scaleY = tileSize.y / pixelsY;
    for (const { first, source } of this.#sets) {
      for (const [id, { terrain, joins = [] }] of source.tiles) {
        if (terrain === undefined) continue;
        const tiles = this.#terrains.get(terrain) ?? [];
        const bits = joins.reduce((sum, direction) => sum | (1 << DIRECTIONS.indexOf(direction)), 0);
        this.#terrains.set(terrain, [...tiles, { id: first + id, joins: bits }]);
      }
    }
  }

  /** Puts in what a file holds, without telling anyone. */
  load(chunks: readonly TileChunk[], loose: readonly LooseTile[] = []): void {
    for (const [cell] of loose) this.#assertTile((cell & NUMBER) - 1);
    this.#loose = loose;
    this.#looseKey = null;
    for (const { column, row, width, cells } of chunks) {
      cells.forEach((cell, index) => {
        const id = (cell & NUMBER) - 1;
        if (id < 0) return;
        this.#assertTile(id);
        this.#write(column + (index % width), row + Math.floor(index / width), cell >>> 0);
      });
    }
  }

  #assertTile(id: number): void {
    if (Number.isInteger(id) && id >= 0 && id < this.#tileCount) return;
    throw new RangeError(`There is no tile ${id}. The tileset has the tiles 0 to ${this.#tileCount - 1}`);
  }

  #info(id: number): TileInfo {
    const known = this.#infos[id];
    if (known !== undefined) return known;
    const index = this.#sets.findLastIndex(({ first }) => first <= id);
    const { first, source, texture } = this.#sets[index]!;
    const def = source.tiles.get(id - first) ?? {};
    const { solid = false, oneWay = false, terrain = null, properties = {}, animation } = def;
    const info: TileInfo = {
      tile: Object.freeze({ id, solid: solid || oneWay, oneWay, terrain, properties }),
      set: index,
      frame: pictureInGrid(id - first, source.grid, texture.width),
      def,
      animation:
        animation === undefined
          ? null
          : { infos: animation.frames.map((frame) => first + frame), fps: animation.fps ?? 10 },
    };
    this.#infos[id] = info;
    return info;
  }

  #read(column: number, row: number): number {
    const chunk = this.#chunks.get(chunkKey(Math.floor(column / SIZE), Math.floor(row / SIZE)));
    return chunk === undefined ? 0 : chunk.cells[wrap(row) * SIZE + wrap(column)]!;
  }

  /** Returns whether anything changed. */
  #write(column: number, row: number, cell: number): boolean {
    if (!Number.isInteger(column) || !Number.isInteger(row)) {
      throw new RangeError(`A cell needs whole numbers, not (${column}, ${row})`);
    }
    const chunkColumn = Math.floor(column / SIZE);
    const chunkRow = Math.floor(row / SIZE);
    const key = chunkKey(chunkColumn, chunkRow);
    let chunk = this.#chunks.get(key);
    if (chunk === undefined) {
      if (cell === 0) return false;
      chunk = {
        column: chunkColumn,
        row: chunkRow,
        cells: new Uint32Array(SIZE * SIZE),
        count: 0,
        meshes: [],
        moving: [],
        movingKey: null,
        outlines: null,
        shapes: [],
      };
      this.#chunks.set(key, chunk);
    }
    const x = wrap(column);
    const y = wrap(row);
    const index = y * SIZE + x;
    const before = chunk.cells[index]!;
    if (before === cell) return false;
    chunk.cells[index] = cell;
    chunk.count += (cell === 0 ? 0 : 1) - (before === 0 ? 0 : 1);
    chunk.movingKey = null;
    if (!this.#isSolid(before) && !this.#isSolid(cell)) return true;
    this.#outdate(chunk);
    // The outlines of a chunk end where the next one goes on.
    for (const [atEdge, dx, dy] of [[x === 0, -1, 0], [x === SIZE - 1, 1, 0], [y === 0, 0, -1], [y === SIZE - 1, 0, 1]] as const) {
      const next = atEdge ? this.#chunks.get(chunkKey(chunkColumn + dx, chunkRow + dy)) : undefined;
      if (next !== undefined) this.#outdate(next);
    }
    return true;
  }

  #outdate(chunk: Chunk): void {
    chunk.outlines = null;
    this.#outdated.add(chunk);
  }

  #isSolid(cell: number): boolean {
    return cell !== 0 && this.#info((cell & NUMBER) - 1).tile.solid;
  }

  #tileOf(cell: number): Tile | null {
    return cell === 0 ? null : this.#info((cell & NUMBER) - 1).tile;
  }

  /** The smallest part of the grid that holds all tiles, counted in cells. */
  get area(): Rect {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    this.#visit((_, column, row) => {
      left = Math.min(left, column);
      top = Math.min(top, row);
      right = Math.max(right, column + 1);
      bottom = Math.max(bottom, row + 1);
    });
    return left > right ? EMPTY_AREA : { x: left, y: top, width: right - left, height: bottom - top };
  }

  /** Around all tiles, in meters from the node. */
  get bounds(): Rect | null {
    if (this.#loose.length === 0) return this.#gridBounds();
    this.#buildLoose();
    const loose = this.#looseMesh.bounds!;
    const grid = this.#gridBounds() ?? loose;
    const [x, y] = [Math.min(loose.x, grid.x), Math.min(loose.y, grid.y)];
    return {
      x, y,
      width: Math.max(loose.x + loose.width, grid.x + grid.width) - x,
      height: Math.max(loose.y + loose.height, grid.y + grid.height) - y,
    };
  }

  #gridBounds(): Rect | null {
    const { x, y, width, height } = this.area;
    if (width === 0) return null;
    // The corners of the area are also those of the picture, whatever the shape of the grid.
    const corners = [[x, y], [x + width - 1, y], [x, y + height - 1], [x + width - 1, y + height - 1]] as const;
    const places = corners.map(([column, row]) => this.#centerOf(column, row));
    if (height > 1 && this.shape === 'hexagonal') {
      places.push(this.#centerOf(x, y + 1), this.#centerOf(x + width - 1, y + 1));
    }
    const left = Math.min(...places.map((place) => place.x)) - this.tileSize.x / 2;
    const top = Math.min(...places.map((place) => place.y)) - this.tileSize.y / 2;
    const right = Math.max(...places.map((place) => place.x)) + this.tileSize.x / 2;
    const bottom = Math.max(...places.map((place) => place.y)) + this.tileSize.y / 2;
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  /** The tile in a cell, or null if it is empty. */
  get(column: number, row: number): Tile | null {
    return this.#tileOf(this.#read(column, row));
  }

  /** Puts a tile in a cell. Null empties it. */
  set(column: number, row: number, tile: number | null, placement: TilePlacement = {}): void {
    if (tile !== null) this.#assertTile(tile);
    this.#put(column, row, tile === null ? 0 : (((tile + 1) | bitsOf(placement)) >>> 0));
  }

  #put(column: number, row: number, cell: number): void {
    if (this.#write(column, row, cell)) this.#changed.emit([column, row, this.#tileOf(cell)]);
  }

  /** Puts the same tile in all cells of a rectangle, which is counted in cells. */
  fill(area: Rect, tile: number | null): void {
    for (let row = area.y; row < area.y + area.height; row++) {
      for (let column = area.x; column < area.x + area.width; column++) this.set(column, row, tile);
    }
  }

  /**
   * Puts a terrain in these cells and picks the edges and corners that fit, there and around them.
   * Null takes the terrain away.
   */
  paint(cells: readonly Cell[], terrain: string | null): void {
    const tiles = terrain === null ? [] : this.#terrains.get(terrain);
    if (tiles === undefined) {
      const known = [...this.#terrains.keys()].join(', ') || 'none';
      throw new NameError(`There is no terrain "${terrain}" in the tileset. Its terrains are: ${known}`, 'terrain', terrain!, this.#terrains.keys());
    }
    const [any] = tiles;
    for (const { column, row } of cells) this.#put(column, row, any === undefined ? 0 : any.id + 1);
    const around = new Map<string, Cell>();
    for (const { column, row } of cells) {
      for (let y = row - 1; y <= row + 1; y++) {
        for (let x = column - 1; x <= column + 1; x++) around.set(`${x},${y}`, { column: x, row: y });
      }
    }
    for (const { column, row } of around.values()) this.#fit(column, row);
  }

  /** Picks the tile whose sides and corners go on where the terrain does. */
  #fit(column: number, row: number): void {
    const terrain = this.get(column, row)?.terrain ?? null;
    if (terrain === null) return;
    const wanted = this.#joinsOf(column, row, terrain);
    let best = Infinity;
    let fitting: number[] = [];
    for (const { id, joins } of this.#terrains.get(terrain)!) {
      const wrong = joins ^ wanted;
      let score = 0;
      // A wrong side looks worse than a wrong corner.
      for (let bit = 0; bit < 8; bit++) if ((wrong & (1 << bit)) !== 0) score += bit % 2 === 0 ? 10 : 1;
      if (score < best) {
        best = score;
        fitting = [];
      }
      if (score === best) fitting.push(id);
    }
    // The same cell always gets the same of several tiles that fit.
    const choice = Math.abs(Math.imul(column, 73856093) ^ Math.imul(row, 19349663)) % fitting.length;
    this.#put(column, row, fitting[choice]! + 1);
  }

  /** On which sides and corners a terrain goes on, as bits in the order of `DIRECTIONS`. */
  #joinsOf(column: number, row: number, terrain: string): number {
    const has = (x: number, y: number): boolean => this.get(x, y)?.terrain === terrain;
    if (this.shape === 'hexagonal') {
      const [right, bottomRight, bottomLeft, left, topLeft, topRight] = this.neighbors(column, row);
      const order = [null, topRight!, right!, bottomRight!, null, bottomLeft!, left!, topLeft!];
      return order.reduce((sum, cell, bit) => (cell !== null && has(cell.column, cell.row) ? sum | (1 << bit) : sum), 0);
    }
    const top = has(column, row - 1);
    const right = has(column + 1, row);
    const bottom = has(column, row + 1);
    const left = has(column - 1, row);
    // A corner only counts where both sides next to it go on.
    const joins = [
      top,
      top && right && has(column + 1, row - 1),
      right,
      right && bottom && has(column + 1, row + 1),
      bottom,
      bottom && left && has(column - 1, row + 1),
      left,
      left && top && has(column - 1, row - 1),
    ];
    return joins.reduce((sum, joined, bit) => (joined ? sum | (1 << bit) : sum), 0);
  }

  /** Empties the whole map. */
  clear(): void {
    this.#loose = [];
    const cells: Cell[] = [];
    this.#visit((_, column, row) => cells.push({ column, row }));
    for (const { column, row } of cells) this.#put(column, row, 0);
  }

  /** The middle of a cell, in meters from the node. */
  #centerOf(column: number, row: number): Vec2 {
    const { x: width, y: height } = this.tileSize;
    switch (this.shape) {
      case 'square':
        return { x: (column + 0.5) * width, y: (row + 0.5) * height };
      case 'isometric':
        return { x: ((column - row) * width) / 2, y: ((column + row + 1) * height) / 2 };
      case 'hexagonal':
        return { x: (column + 0.5 + (wrap(row) % 2) / 2) * width, y: (row * 0.75 + 0.5) * height };
    }
  }

  /** The middle of a cell in the world. */
  centerOf(column: number, row: number): Vec2 {
    const { x, y } = this.#centerOf(column, row);
    return this.#owner.node2D.toWorld(x, y);
  }

  /** The cell at a point in the world. */
  cellAt(x: number, y: number): Cell {
    if (this.shape === 'hexagonal') {
      const local = this.#owner.node2D.toLocal(x, y);
      return this.#hexagonAt(local.x / this.tileSize.x, local.y / this.tileSize.y);
    }
    const at = this.toGrid(x, y);
    return { column: Math.floor(at.x), row: Math.floor(at.y) };
  }

  /** Counts cells, with the place in the cell after the point. For the engine, and not for hexagons. */
  toGrid(x: number, y: number): Vec2 {
    const local = this.#owner.node2D.toLocal(x, y);
    const across = local.x / this.tileSize.x;
    const down = local.y / this.tileSize.y;
    return this.shape === 'isometric' ? { x: down + across, y: down - across } : { x: across, y: down };
  }

  /** Of the cells around a point, the one whose middle is nearest. `across` and `down` count tiles. */
  #hexagonAt(across: number, down: number): Cell {
    const guess = Math.floor((down - 0.125) / 0.75);
    let nearest: Cell = { column: 0, row: 0 };
    let best = Infinity;
    for (let row = guess - 1; row <= guess + 1; row++) {
      const shift = 0.5 + (wrap(row) % 2) / 2;
      const column = Math.round(across - shift);
      const dx = across - shift - column;
      // In a regular hexagon that stands on a corner, the height is 2 / √3 of the width.
      const dy = ((down - (row * 0.75 + 0.5)) * 2) / Math.sqrt(3);
      const distance = dx * dx + dy * dy;
      if (distance >= best) continue;
      best = distance;
      nearest = { column, row };
    }
    return nearest;
  }

  /** The cells next to one, clockwise from the right: 4 for squares, 6 for hexagons. */
  neighbors(column: number, row: number): Cell[] {
    const cell = (dx: number, dy: number): Cell => ({ column: column + dx, row: row + dy });
    if (this.shape !== 'hexagonal') return [cell(1, 0), cell(0, 1), cell(-1, 0), cell(0, -1)];
    const shift = wrap(row) % 2;
    return [cell(1, 0), cell(shift, 1), cell(shift - 1, 1), cell(-1, 0), cell(shift - 1, -1), cell(shift, -1)];
  }

  #visit(visit: (cell: number, column: number, row: number) => void): void {
    for (const { column, row, cells, count } of [...this.#chunks.values()]) {
      if (count === 0) continue;
      cells.forEach((cell, index) => {
        if (cell !== 0) visit(cell, column * SIZE + (index % SIZE), row * SIZE + Math.floor(index / SIZE));
      });
    }
  }

  /** Calls the function for every cell that isn't empty. */
  forEach(visit: (tile: Tile, column: number, row: number) => void): void {
    this.#visit((cell, column, row) => visit(this.#tileOf(cell)!, column, row));
  }

  /** Called after a cell has changed. */
  onChange(listener: (column: number, row: number, tile: Tile | null) => void): Unsubscribe {
    return this.#changed.on(([column, row, tile]) => listener(column, row, tile));
  }

  // Colliders and shadows

  /** The outline of a solid tile, in meters from the node, clockwise. Null if nothing is solid. */
  #outlineOf(column: number, row: number, withOneWay = false): Vec2[] | null {
    const cell = this.#read(column, row);
    if (cell === 0) return null;
    const { tile, def, frame } = this.#info((cell & NUMBER) - 1);
    if (!tile.solid || tile.oneWay !== withOneWay) return null;
    const { x, y } = this.#centerOf(column, row);
    const { x: width, y: height } = this.tileSize;
    if (def.outline === undefined && this.shape !== 'square') {
      const [w, h] = [width / 2, height / 2];
      const corners =
        this.shape === 'isometric'
          ? [[0, -h], [w, 0], [0, h], [-w, 0]]
          : [[0, -h], [w, -h / 2], [w, h / 2], [0, h], [-w, h / 2], [-w, -h / 2]];
      return corners.map(([dx, dy]) => ({ x: x + dx!, y: y + dy! }));
    }
    const pixels = def.outline ?? rectangle(0, 0, frame.width, frame.height);
    const [a, b, c, d] = matrixOf(cell);
    const place = this.#placeOf(x, y, frame);
    const points = pixels.map(([px, py]) => {
      const dx = (px - frame.width / 2) * this.#scaleX;
      const dy = (py - frame.height / 2) * this.#scaleY;
      return { x: place.x + a * dx + c * dy, y: place.y + b * dx + d * dy };
    });
    const area = points.reduce((sum, point, index) => {
      const next = points[(index + 1) % points.length]!;
      return sum + point.x * next.y - next.x * point.y;
    }, 0);
    return area < 0 ? points.reverse() : points;
  }

  /** The middle of a tile's picture. One that is higher than its cell stands on the ground of it. */
  #placeOf(x: number, y: number, { width, height }: Frame): Vec2 {
    const isSquare = this.shape === 'square';
    return {
      x: isSquare ? x - this.tileSize.x / 2 + (width * this.#scaleX) / 2 : x,
      y: y + this.tileSize.y / 2 - (height * this.#scaleY) / 2,
    };
  }

  #outlinesOf(chunk: Chunk): readonly TileOutline[] {
    if (chunk.outlines !== null) return chunk.outlines;
    const left = chunk.column * SIZE;
    const top = chunk.row * SIZE;
    const own: Vec2[][] = [];
    const around: Vec2[][] = [];
    const add = (list: Vec2[][], column: number, row: number): void => {
      const outline = this.#outlineOf(column, row);
      if (outline !== null) list.push(outline);
    };
    for (let row = -1; row <= SIZE; row++) {
      for (let column = -1; column <= SIZE; column++) {
        const isInside = row >= 0 && row < SIZE && column >= 0 && column < SIZE;
        add(isInside ? own : around, left + column, top + row);
      }
    }
    chunk.outlines = own.length === 0 ? [] : joinOutlines(own, around);
    return chunk.outlines;
  }

  /** Brings the colliders up to date. */
  #collide(): void {
    if (this.#outdated.size === 0) return;
    const { body } = this.#owner;
    if (this.#material === null || body === null || !body.alive) {
      if (this.#material === null) this.#outdated.clear();
      return;
    }
    for (const chunk of this.#outdated) {
      for (const shape of chunk.shapes) shape.destroy();
      chunk.shapes = [];
      const toPairs = (points: readonly Vec2[]): [number, number][] => points.map(({ x, y }) => [x, y]);
      for (const { points, loop } of this.#outlinesOf(chunk)) {
        chunk.shapes.push(body.addShape({ ...this.#material, kind: 'chain', points: toPairs(points), loop }));
      }
      for (const points of this.#oneWaysOf(chunk)) {
        chunk.shapes.push(body.addShape({ ...this.#material, kind: 'polygon', points: toPairs(points), oneWay: true }));
      }
      if (chunk.count === 0) this.#chunks.delete(chunkKey(chunk.column, chunk.row));
    }
    this.#outdated.clear();
  }

  /** The outlines of one-way tiles. In a square grid, a row of them is one platform. */
  #oneWaysOf(chunk: Chunk): Vec2[][] {
    const outlines: Vec2[][] = [];
    for (let row = chunk.row * SIZE; row < (chunk.row + 1) * SIZE; row++) {
      let before: Vec2[] | null = null;
      for (let column = chunk.column * SIZE; column < (chunk.column + 1) * SIZE; column++) {
        const outline = this.#outlineOf(column, row, true);
        const isBox = outline?.length === 4 && this.shape === 'square' && isUpright(outline);
        if (isBox && before !== null && before[1]!.y === outline[0]!.y && before[2]!.y === outline[3]!.y) {
          before[1] = outline[1]!;
          before[2] = outline[2]!;
        } else {
          if (outline !== null) outlines.push(outline);
          before = isBox ? outline : null;
        }
      }
    }
    return outlines;
  }

  /** What stops light, in the world. Light goes a little into the ground, so that its edge can be seen. */
  collectEdges(edges: Edge[], at: Readonly<Affine>): void {
    const depth = Math.min(this.tileSize.x, this.tileSize.y) / 2;
    const isMirrored = at.a * at.d - at.b * at.c < 0;
    const place = ({ x, y }: Vec2): Vec2 => ({ x: at.a * x + at.c * y + at.tx, y: at.b * x + at.d * y + at.ty });
    for (const chunk of this.#chunks.values()) {
      for (const { points, loop } of this.#outlinesOf(chunk)) {
        const placed = points.map(place);
        if (loop) placed.push(placed[0]!);
        for (let i = 1; i < placed.length; i++) {
          const { x: x1, y: y1 } = placed[i - 1]!;
          const { x: x2, y: y2 } = placed[i]!;
          edges.push({ x1, y1, x2, y2, from: isMirrored ? 'inside' : 'outside', depth });
        }
      }
    }
  }

  /** The collision category of solid tiles, or null if nothing collides with them. */
  get category(): string | null {
    return this.#material === null ? null : (this.#material.category ?? 'Default');
  }

  /**
   * The lines around everything solid, in meters from the node, clockwise. Those around holes go the
   * other way. Unlike the colliders, they don't end where another chunk begins.
   */
  solidOutlines(): readonly (readonly Vec2[])[] {
    const tiles: Vec2[][] = [];
    for (const { column: left, row: top, count } of this.#chunks.values()) {
      for (let cell = 0; count > 0 && cell < SIZE * SIZE; cell++) {
        const outline = this.#outlineOf(left * SIZE + (cell % SIZE), top * SIZE + Math.floor(cell / SIZE));
        if (outline !== null) tiles.push(outline);
      }
    }
    return joinOutlines(tiles, []).map(({ points }) => points);
  }

  /** Whether one of the shapes of the node's body belongs to the tiles. */
  owns(shape: Shape<Node2D>): boolean {
    for (const { shapes } of this.#chunks.values()) if (shapes.includes(shape)) return true;
    return false;
  }

  enter(): void {
    const { tree, body } = this.#owner;
    // A script can add a tilemap to a node that is in the scene already.
    if (this.#material !== null && body === null) tree?.createBody(this.#owner);
    this.#collide();
  }

  step(): void {
    this.#collide();
  }

  /** Gives all solid tiles to the body that the node has now, in place of an earlier one. */
  collideAnew(): void {
    for (const chunk of this.#chunks.values()) {
      chunk.shapes = [];
      this.#outdated.add(chunk);
    }
    this.#collide();
  }

  // Pictures

  tick(dt: number): void {
    this.#time += dt;
  }

  draw(list: DrawList, at: Readonly<Affine>, z: number): void {
    if (this.alpha <= 0) return;
    const { eye } = list;
    // What the camera sees, as a circle around the middle of the picture, seen from the node.
    const determinant = at.a * at.d - at.b * at.c;
    if (Math.abs(determinant) < 1e-12) return;
    const dx = eye.x - at.tx;
    const dy = eye.y - at.ty;
    const x = (at.d * dx - at.c * dy) / determinant;
    const y = (at.a * dy - at.b * dx) / determinant;
    const scale = Math.min(Math.hypot(at.a, at.b), Math.hypot(at.c, at.d));
    const reach = Math.hypot(eye.width, eye.height) / 2 / Math.max(scale, 1e-6);
    // Tiles can be larger than their cells.
    const size = Math.hypot(this.tileSize.x, this.tileSize.y) * (SIZE / 2 + 4);
    for (const chunk of [...this.#chunks.values()].sort((one, other) => one.row - other.row || one.column - other.column)) {
      if (chunk.count === 0) continue;
      const middle = this.#centerOf((chunk.column + 0.5) * SIZE, (chunk.row + 0.5) * SIZE);
      if (Math.abs(middle.x - x) > reach + size || Math.abs(middle.y - y) > reach + size) continue;
      this.#build(chunk);
      chunk.meshes.forEach((mesh, index) =>
        list.mesh(mesh, at, z, this.tint, this.alpha, this.blend, this.#sets[index]!.normalMap),
      );
    }
    if (this.#loose.length === 0) return;
    this.#buildLoose();
    const { minX, minY, maxX, maxY } = this.#looseMesh;
    if (x + reach < minX || x - reach > maxX || y + reach < minY || y - reach > maxY) return;
    list.mesh(this.#looseMesh, at, z, this.tint, this.alpha, this.blend, this.#sets[0]!.normalMap);
  }

  /** The tile that one with an animation shows now. */
  #shownBy({ tile, animation }: TileInfo): number {
    if (animation === null) return tile.id;
    return animation.infos[Math.floor(this.#time * animation.fps + 1e-6) % animation.infos.length]!;
  }

  #keyOf(moving: readonly TileInfo[]): string {
    return moving.map((info) => this.#shownBy(info)).join();
  }

  #build(chunk: Chunk): void {
    if (this.#keyOf(chunk.moving) === chunk.movingKey) return;
    const { cells, meshes } = chunk;
    const moving = new Set<TileInfo>();
    this.#sets.forEach(({ texture }, index) => (meshes[index] ??= new MeshBuilder(true, false)).begin(texture));
    for (let index = 0; index < cells.length; index++) {
      const cell = cells[index]!;
      if (cell === 0) continue;
      const info = this.#info((cell & NUMBER) - 1);
      if (info.animation !== null) moving.add(info);
      const { set, frame } = info.animation === null ? info : this.#info(this.#shownBy(info));
      const center = this.#centerOf(chunk.column * SIZE + (index % SIZE), chunk.row * SIZE + Math.floor(index / SIZE));
      const { x, y } = this.#placeOf(center.x, center.y, frame);
      const width = frame.width * this.#scaleX;
      const height = frame.height * this.#scaleY;
      const [a, b, c, d] = matrixOf(cell);
      meshes[set]!.quad(
        a * width, b * width, c * height, d * height,
        x - (a * width + c * height) / 2,
        y - (b * width + d * height) / 2,
        frame,
      );
    }
    for (const mesh of meshes) mesh.end();
    chunk.moving = [...moving];
    chunk.movingKey = this.#keyOf(chunk.moving);
  }

  /** They are one mesh, because only that keeps the order in which they lie on each other. */
  #buildLoose(): void {
    if (this.#keyOf(this.#looseMoving) === this.#looseKey) return;
    const mesh = this.#looseMesh.begin(this.#sets[0]!.texture);
    const moving = new Set<TileInfo>();
    for (const [cell, left, top, alpha = 1] of this.#loose) {
      const info = this.#info((cell & NUMBER) - 1);
      if (info.animation !== null) moving.add(info);
      const { frame } = info.animation === null ? info : this.#info(this.#shownBy(info));
      const [scaleX, scaleY] = [this.#scaleX, this.#scaleY];
      const { width, height } = frame;
      const [a, b, c, d] = matrixOf(cell);
      mesh.quad(
        a * width * scaleX, b * width * scaleY, c * height * scaleX, d * height * scaleY,
        // A mirrored side goes back from its far end.
        (left + Math.max(-a * width, -c * height, 0)) * scaleX,
        (top + Math.max(-b * width, -d * height, 0)) * scaleY,
        frame,
        packColor(0xffffff, alpha),
      );
    }
    mesh.end();
    this.#looseMoving = [...moving];
    this.#looseKey = this.#keyOf(this.#looseMoving);
  }
}

/** Whether an outline goes around a rectangle that isn't turned, from its top left corner. */
function isUpright([one, two, three, four]: readonly Vec2[]): boolean {
  return one!.y === two!.y && two!.x === three!.x && three!.y === four!.y && four!.x === one!.x && one!.x < two!.x;
}

export function makeTilemap(def: TilemapDef, owner: NodeState, at: Place, { assets, project }: NodeContext): Tilemap {
  const { map, tileset, layer = null } = def;
  let source: TilemapSource;
  if (map !== undefined) {
    const path = assets.resolve(map);
    source = readTilemap(assets.json(path), path, (name) => assets.json(name), layer);
  } else if (tileset !== undefined) {
    const path = assets.resolve(tileset);
    const set = readTileset(assets.json(path), path);
    source = { shape: 'square', cellPixels: null, tileSize: null, tilesets: [{ first: 1, source: set }], chunks: [] };
  } else return at.fail('needs a "map" or a "tileset"');

  const [first] = source.tilesets;
  if (first === undefined) return at.fail('has a map without a tileset');
  const { width, height } = first.source.grid;
  const [pixelsX, pixelsY] = source.cellPixels ?? [width, height];
  const { pixelsPerMeter } = project.world;
  const [x, y] = def.tileSize ?? source.tileSize ?? [pixelsX / pixelsPerMeter, pixelsY / pixelsPerMeter];
  const { friction, bounce, category, collidesWith } = def;
  const material = {
    ...(friction === undefined ? {} : { friction }),
    ...(bounce === undefined ? {} : { bounce }),
    ...(category === undefined ? {} : { category }),
    ...(collidesWith === undefined ? {} : { collidesWith }),
  };
  const tilemap = new Tilemap(
    owner,
    // The first tile of a file has the number 1 in its cells, because 0 is empty.
    source.tilesets.map(({ first, source: set }) => ({
      first: first - 1,
      source: set,
      texture: assets.texture(set.image),
      normalMap: set.normalMap === null ? null : assets.texture(set.normalMap),
    })),
    { shape: def.shape ?? source.shape, tileSize: { x, y }, cellPixels: source.cellPixels },
    def.collides === false ? null : material,
  );
  tilemap.load(source.chunks, source.loose);
  tilemap.tint = parseColor(def.tint ?? '#ffffff');
  tilemap.alpha = def.alpha ?? 1;
  tilemap.blend = def.blend ?? 'normal';
  // Its solid tiles need a body. One that the node has can move, such as a platform made of tiles.
  if (def.collides !== false) owner.bodyDef ??= { type: 'static', shapes: [] };
  return tilemap;
}
