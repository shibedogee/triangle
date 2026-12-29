/** What is read of the files of LDtk 1.0 and newer. Its JSON_DOC.md describes all of it. */

export interface LdtkProject {
  readonly jsonVersion: string;
  readonly defs: {
    readonly layers: readonly LayerDef[];
    readonly entities: readonly EntityDef[];
    readonly tilesets: readonly TilesetDef[];
  };
  /** Empty if there are several worlds. */
  readonly levels: readonly Level[];
  readonly worldLayout: WorldLayout | null;
  readonly worlds?: readonly World[];
}

export type WorldLayout = 'Free' | 'GridVania' | 'LinearHorizontal' | 'LinearVertical';

export interface World {
  readonly identifier: string;
  readonly worldLayout: WorldLayout | null;
  readonly levels: readonly Level[];
}

export interface LayerDef {
  readonly identifier: string;
  readonly type: 'IntGrid' | 'Entities' | 'Tiles' | 'AutoLayer';
  readonly uid: number;
  readonly gridSize: number;
  /** 0 moves with the world, and 1 stays with the camera. */
  readonly parallaxFactorX?: number;
  readonly parallaxFactorY?: number;
  /** Also makes it smaller by that. */
  readonly parallaxScaling?: boolean;
  readonly tilePivotX?: number;
  readonly tilePivotY?: number;
  readonly intGridValues: readonly { readonly value: number; readonly identifier: string | null; readonly color: string }[];
}

export interface EntityDef {
  readonly identifier: string;
  readonly uid: number;
  readonly resizableX?: boolean;
  readonly resizableY?: boolean;
  readonly tileRenderMode: 'Cover' | 'FitInside' | 'Repeat' | 'Stretch' | 'FullSizeCropped' | 'FullSizeUncropped' | 'NineSlice';
  readonly tileOpacity?: number;
  /** Top, right, bottom, left. */
  readonly nineSliceBorders?: readonly number[];
}

export interface TilesetDef {
  readonly identifier: string;
  readonly uid: number;
  /** Null for the icons that come with LDtk. */
  readonly relPath: string | null;
  readonly pxWid: number;
  readonly pxHei: number;
  readonly tileGridSize: number;
  readonly spacing: number;
  readonly padding: number;
  readonly customData?: readonly { readonly tileId: number; readonly data: string }[];
  readonly enumTags?: readonly { readonly enumValueId: string; readonly tileIds: readonly number[] }[];
}

/** A part of the image of a tileset, in pixels. */
export interface TileRect {
  readonly tilesetUid: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Level {
  readonly identifier: string;
  readonly iid: string;
  readonly worldX: number;
  readonly worldY: number;
  readonly worldDepth: number;
  readonly pxWid: number;
  readonly pxHei: number;
  readonly __bgColor: string;
  readonly bgRelPath: string | null;
  readonly bgPos?: string | null;
  readonly __bgPos: {
    readonly topLeftPx: readonly [number, number];
    readonly scale: readonly [number, number];
    readonly cropRect: readonly [x: number, y: number, width: number, height: number];
  } | null;
  readonly fieldInstances: readonly Field[];
  /** The front one first. Null if the level is in a file of its own. */
  readonly layerInstances: readonly Layer[] | null;
  readonly externalRelPath: string | null;
}

export interface Layer {
  readonly __identifier: string;
  readonly __type: LayerDef['type'];
  readonly __gridSize: number;
  readonly __cWid: number;
  readonly __opacity: number;
  readonly __pxTotalOffsetX: number;
  readonly __pxTotalOffsetY: number;
  readonly __tilesetDefUid: number | null;
  readonly overrideTilesetUid?: number | null;
  readonly layerDefUid: number;
  readonly visible: boolean;
  /** 0 is empty. */
  readonly intGridCsv: readonly number[];
  readonly autoLayerTiles: readonly TileInstance[];
  readonly gridTiles: readonly TileInstance[];
  readonly entityInstances: readonly Entity[];
}

/** The lowest one comes first. */
export interface TileInstance {
  readonly px: readonly [x: number, y: number];
  /** In the image of the tileset. */
  readonly src: readonly [x: number, y: number];
  /** 1 mirrors left to right, 2 top to bottom, and 3 both. */
  readonly f: number;
  readonly a?: number;
}

export interface Entity {
  readonly __identifier: string;
  readonly __pivot: readonly [x: number, y: number];
  readonly __tags: readonly string[];
  readonly __tile: TileRect | null;
  readonly defUid: number;
  readonly iid: string;
  readonly px: readonly [x: number, y: number];
  readonly width: number;
  readonly height: number;
  readonly fieldInstances: readonly Field[];
}

export interface Field {
  readonly __identifier: string;
  /** Such as `Int`, `Point`, `LocalEnum.Color` or `Array<EntityRef>`. */
  readonly __type: string;
  readonly __value: unknown;
}

export function readLdtkJson(data: Uint8Array): LdtkProject {
  let json: Partial<LdtkProject>;
  try {
    json = JSON.parse(new TextDecoder().decode(data)) as Partial<LdtkProject>;
  } catch (error) {
    throw new Error('It is no file of LDtk, or it is damaged', { cause: error });
  }
  if (typeof json?.jsonVersion !== 'string' || !Array.isArray(json.levels) || json.defs === undefined) {
    throw new Error('It is no file of LDtk');
  }
  if (Number.parseInt(json.jsonVersion, 10) < 1) {
    throw new Error(`It was saved by LDtk ${json.jsonVersion}. Open it in LDtk 1.0 or newer, and save it there`);
  }
  return json as LdtkProject;
}
