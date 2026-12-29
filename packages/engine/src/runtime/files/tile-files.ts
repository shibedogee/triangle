import { arrayOf, boolean, type Check, integer, notNegative, number, object, oneOf, optional, pair, Place, positive, record, text } from './check.ts';
import { relativePath } from './paths.ts';
import { checkGrid, type GridDef } from './sheet-file.ts';

export type GridShape = 'square' | 'isometric' | 'hexagonal';

/** The directions from a tile to those around it, clockwise. Tiled has the same order. */
export const DIRECTIONS = [
  'top',
  'topRight',
  'right',
  'bottomRight',
  'bottom',
  'bottomLeft',
  'left',
  'topLeft',
] as const;
export type Direction = (typeof DIRECTIONS)[number];

type TileValue = string | number | boolean;

/** What there is to know about a tile that isn't only a picture. */
export interface TileDef {
  /** Whether bodies collide with it. */
  readonly solid?: boolean;
  /** Like `solid`, but it can be jumped through from below. */
  readonly oneWay?: boolean;
  /** The outline of a solid tile in pixels from its top left corner, for slopes. Default all of it. */
  readonly outline?: readonly (readonly [x: number, y: number])[];
  /** The terrain it belongs to. */
  readonly terrain?: string;
  /** On which sides and corners the terrain goes on. */
  readonly joins?: readonly Direction[];
  /** Shows these tiles one after the other. */
  readonly animation?: TileAnimation;
  /** Anything that scripts want to know. */
  readonly properties?: Readonly<Record<string, TileValue>>;
}

export interface TileAnimation {
  readonly frames: readonly number[];
  /** Tiles per second. Default 10. */
  readonly fps?: number;
}

/** What a `.tileset` file holds, as JSON. */
export interface TilesetFile {
  readonly format: 1;
  /** Path of the image, relative to this file. */
  readonly image: string;
  /**
   * Path of an image whose colors say which way the tiles face, for lights, relative to this file. It
   * is laid out like the other image, and can have another size. Green is up.
   */
  readonly normalMap?: string;
  /** Where the tiles are in the image. They are counted row by row, starting at 0. */
  readonly grid: GridDef;
  /** By the number of the tile. */
  readonly tiles?: Readonly<Record<string, TileDef>>;
}

/**
 * What a `.tilemap` file holds, as JSON. A cell is 0 when it is empty, and otherwise the number of
 * its tile plus 1. Bits 31, 30 and 29 mirror the tile left to right, top to bottom, and along the
 * diagonal, the last one first. That is how Tiled writes them.
 */
export interface TilemapFile {
  readonly format: 1;
  /** Path of the tileset, relative to this file. */
  readonly tileset: string;
  readonly shape?: GridShape;
  /** Width and height of a tile in meters. Default from its pixels. */
  readonly tileSize?: readonly [width: number, height: number];
  readonly chunks: readonly TileChunk[];
  /** Tiles that lie anywhere above the grid, the lowest first. Nothing collides with them. */
  readonly loose?: readonly LooseTile[];
}

/**
 * A tile with the bits of a cell, and where the top left corner of its picture is, in pixels of the
 * tileset from the corner of the map. The last number is its alpha, 1 if it is left out.
 */
export type LooseTile = readonly [cell: number, x: number, y: number, alpha?: number];

/** A rectangle full of cells. */
export interface TileChunk {
  readonly column: number;
  readonly row: number;
  /** Cells in a row. */
  readonly width: number;
  /** Row by row. */
  readonly cells: readonly number[];
}

const whole = integer(-Infinity, Infinity);
const count = integer(0, Infinity);

const checkValue: Check = (value, at) => {
  if (!['string', 'number', 'boolean'].includes(typeof value)) at.fail('must be a text, a number, true or false');
};

const checkTileset = object<TilesetFile>({
  format: oneOf(1),
  image: text,
  normalMap: optional(text),
  grid: checkGrid,
  tiles: optional(
    record(
      object<TileDef>({
        solid: optional(boolean),
        oneWay: optional(boolean),
        outline: optional(arrayOf(pair(number), 3)),
        terrain: optional(text),
        joins: optional(arrayOf(oneOf(...DIRECTIONS))),
        animation: optional(object<TileAnimation>({ frames: arrayOf(count, 1), fps: optional(positive) })),
        properties: optional(record(checkValue)),
      }),
    ),
  ),
});

const checkLoose: Check = (value, at) => {
  const isRow = Array.isArray(value) && (value.length === 3 || value.length === 4) && value.every(Number.isFinite);
  if (!isRow || value[0] < 1) at.fail('must be [cell, x, y] or [cell, x, y, alpha]');
};

const checkTilemapFile = object<TilemapFile>({
  format: oneOf(1),
  tileset: text,
  shape: optional(oneOf('square', 'isometric', 'hexagonal')),
  tileSize: optional(pair(positive)),
  chunks: arrayOf(object<TileChunk>({ column: whole, row: whole, width: integer(1, Infinity), cells: arrayOf(notNegative) })),
  loose: optional(arrayOf(checkLoose)),
});

/** A tileset, whatever program made the file. */
export interface TilesetSource {
  /** Path of the image. */
  readonly image: string;
  /** Path of its normal map. */
  readonly normalMap: string | null;
  readonly grid: GridDef;
  readonly tiles: ReadonlyMap<number, TileDef>;
}

/** A map, whatever program made the file. */
export interface TilemapSource {
  readonly shape: GridShape;
  /** Pixels of a cell, if the file says it, and otherwise those of a tile. */
  readonly cellPixels: readonly [width: number, height: number] | null;
  readonly tileSize: readonly [width: number, height: number] | null;
  /** `first` is the number of its first tile in cells. */
  readonly tilesets: readonly { readonly first: number; readonly source: TilesetSource }[];
  readonly chunks: readonly TileChunk[];
  readonly loose?: readonly LooseTile[];
}

/** Gives the parsed JSON of a file that is loaded. */
type ReadJson = (path: string) => unknown;

export function readTileset(json: unknown, file: string): TilesetSource {
  if (isTiled(json, 'tileset')) return readTiledSet(json, file, new Place(file));
  checkTileset(json, new Place(file));
  const { image, normalMap, grid, tiles = {} } = json as TilesetFile;
  return {
    image: relativePath(file, image),
    normalMap: normalMap === undefined ? null : relativePath(file, normalMap),
    grid,
    tiles: new Map(Object.entries(tiles).map(([id, tile]) => [Number(id), tile])),
  };
}

/** `layer` chooses one of the layers of a map from Tiled. By default it is the first with tiles. */
export function readTilemap(json: unknown, file: string, readJson: ReadJson, layer: string | null): TilemapSource {
  if (isTiled(json, 'map')) return readTiledMap(json, file, readJson, layer);
  const at: Place = new Place(file);
  checkTilemapFile(json, at);
  const { tileset, shape = 'square', tileSize = null, chunks, loose = [] } = json as TilemapFile;
  if (layer !== null) at.fail(`has only one layer, and none called "${layer}"`);
  const path = relativePath(file, tileset);
  const source = readTileset(readJson(path), path);
  return { shape, cellPixels: null, tileSize, tilesets: [{ first: 1, source }], chunks, loose };
}

// Files of the program Tiled, saved as JSON. Only what is used here is described.

interface TiledProperty {
  readonly name: string;
  readonly value: unknown;
}

interface TiledSet {
  readonly type?: string;
  readonly image?: string;
  readonly properties?: readonly TiledProperty[];
  readonly tilewidth: number;
  readonly tileheight: number;
  readonly spacing?: number;
  readonly margin?: number;
  readonly tiles?: readonly {
    readonly id: number;
    readonly properties?: readonly TiledProperty[];
    readonly animation?: readonly { readonly tileid: number; readonly duration: number }[];
    readonly objectgroup?: { readonly objects: readonly TiledObject[] };
  }[];
  readonly wangsets?: readonly {
    readonly colors: readonly { readonly name: string }[];
    readonly wangtiles: readonly { readonly tileid: number; readonly wangid: readonly number[] }[];
    readonly type?: string;
  }[];
}

interface TiledObject {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly polygon?: readonly { readonly x: number; readonly y: number }[];
}

interface TiledLayer {
  readonly type: string;
  readonly name: string;
  readonly width: number;
  readonly data?: readonly number[] | string;
  readonly compression?: string;
  readonly chunks?: readonly { x: number; y: number; width: number; data: readonly number[] | string }[];
  readonly layers?: readonly TiledLayer[];
}

interface TiledMap {
  readonly orientation: string;
  readonly tilewidth: number;
  readonly tileheight: number;
  readonly staggeraxis?: string;
  readonly staggerindex?: string;
  readonly layers: readonly TiledLayer[];
  readonly tilesets: readonly (TiledSet & { readonly firstgid: number; readonly source?: string })[];
}

function isTiled(json: unknown, type: 'map'): json is TiledMap;
function isTiled(json: unknown, type: 'tileset'): json is TiledSet;
function isTiled(json: unknown, type: string): boolean {
  if (typeof json !== 'object' || json === null || 'format' in json) return false;
  const file = json as { type?: unknown };
  return file.type === type || ('tilewidth' in json && (type === 'map') === 'layers' in json);
}

/** Tiled has no place for a normal map, so a property of the tileset with this name says it. */
export function normalMapOf(set: { readonly properties?: unknown }): string | null {
  const { properties = [] } = set as TiledSet;
  const value = Array.isArray(properties) ? properties.find(({ name }) => name === 'normalMap')?.value : undefined;
  // A property for a file that nobody has chosen yet is empty.
  return typeof value === 'string' && value !== '' ? value : null;
}

function readTiledSet(set: TiledSet, file: string, at: Place): TilesetSource {
  const { image, tilewidth: width, tileheight: height, spacing = 0, margin = 0 } = set;
  if (image === undefined) return at.fail('is a collection of images. Use a tileset that is based on one image');
  const tiles = new Map<number, { -readonly [K in keyof TileDef]: TileDef[K] }>();
  const edit = (id: number): { -readonly [K in keyof TileDef]: TileDef[K] } => {
    const tile = tiles.get(id) ?? {};
    tiles.set(id, tile);
    return tile;
  };
  for (const { id, properties = [], animation, objectgroup } of set.tiles ?? []) {
    const tile = edit(id);
    const values = Object.fromEntries(properties.map(({ name, value }) => [name, value as TileValue]));
    tile.properties = values;
    if (values.solid === true) tile.solid = true;
    if (values.oneWay === true) tile.oneWay = true;
    if (animation !== undefined && animation.length > 0) {
      tile.animation = { frames: animation.map(({ tileid }) => tileid), fps: 1000 / animation[0]!.duration };
    }
    // A shape drawn in the collision editor makes the tile solid.
    const shape = objectgroup?.objects[0];
    if (shape !== undefined) {
      tile.solid = values.oneWay !== true;
      tile.outline =
        shape.polygon?.map(({ x, y }) => [shape.x + x, shape.y + y] as const) ??
        rectangle(shape.x, shape.y, shape.width, shape.height);
    }
  }
  for (const { colors, wangtiles, type } of set.wangsets ?? []) {
    for (const { tileid, wangid } of wangtiles) {
      const color = wangid.find((index) => index > 0);
      const terrain = color === undefined ? undefined : colors[color - 1]?.name;
      if (terrain === undefined) continue;
      const tile = edit(tileid);
      tile.terrain = terrain;
      const has = (index: number): boolean => wangid[(index + 8) % 8] === color;
      // A set of corners says nothing about sides, which go on when both of their corners do.
      tile.joins = DIRECTIONS.filter((_, index) =>
        type === 'corner' && index % 2 === 0 ? has(index - 1) && has(index + 1) : has(index),
      );
    }
  }
  const normalMap = normalMapOf(set);
  return {
    image: relativePath(file, image),
    normalMap: normalMap === null ? null : relativePath(file, normalMap),
    grid: { width, height, spacing, margin },
    tiles,
  };
}

export function rectangle(x: number, y: number, width: number, height: number): [number, number][] {
  return [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
}

function readTiledMap(map: TiledMap, file: string, readJson: ReadJson, wanted: string | null): TilemapSource {
  const at: Place = new Place(file);
  const shapes: Record<string, GridShape> = { orthogonal: 'square', isometric: 'isometric', hexagonal: 'hexagonal' };
  const shape = shapes[map.orientation];
  if (shape === undefined) return at.fail(`has the orientation "${map.orientation}", which Triangle can't show`);
  if (shape === 'hexagonal' && (map.staggeraxis !== 'y' || map.staggerindex !== 'odd')) {
    at.fail('must have the stagger axis Y and the stagger index Odd');
  }
  const layers = tileLayers(map.layers);
  const layer = wanted === null ? layers[0] : layers.find(({ name }) => name === wanted);
  if (layer === undefined) {
    const known = layers.map(({ name }) => name).join(', ') || 'none';
    return at.fail(wanted === null ? 'has no layer of tiles' : `has no layer "${wanted}". Its layers of tiles are: ${known}`);
  }
  if (layer.compression !== undefined && layer.compression !== '') {
    at.fail(`has compressed layers. Choose the tile layer format CSV or Base64 (uncompressed) in Tiled`);
  }
  const parts = layer.chunks ?? [{ x: 0, y: 0, width: layer.width, data: layer.data ?? [] }];
  return {
    shape,
    cellPixels: [map.tilewidth, map.tileheight],
    tileSize: null,
    tilesets: map.tilesets.map((set) => {
      if (set.source === undefined) return { first: set.firstgid, source: readTiledSet(set, file, at) };
      const path = relativePath(file, set.source);
      if (/\.tsx$/i.test(path)) {
        return at.fail(`uses ${set.source}. Export the tileset as JSON (.tsj), or embed it in the map`);
      }
      return { first: set.firstgid, source: readTileset(readJson(path), path) };
    }),
    chunks: parts.map(({ x, y, width, data }) => ({ column: x, row: y, width, cells: decode(data) })),
  };
}

/** Also those in groups. */
function tileLayers(layers: readonly TiledLayer[]): TiledLayer[] {
  return layers.flatMap((layer) =>
    layer.type === 'tilelayer' ? [layer] : layer.type === 'group' ? tileLayers(layer.layers ?? []) : [],
  );
}

function decode(data: readonly number[] | string): readonly number[] {
  if (typeof data !== 'string') return data;
  const bytes = Uint8Array.from(atob(data.trim()), (letter) => letter.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  return Array.from({ length: bytes.length >> 2 }, (_, index) => view.getUint32(index * 4, true));
}
