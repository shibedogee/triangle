/** Makes nodes of entities, and values for scripts of their fields. */
import type { NodeDef } from 'triangle/files';
import type { Entity, EntityDef, Field, TileRect } from './format.ts';

export interface Units {
  readonly pixelsPerMeter: number;
}

export interface Pictures {
  /** The path of the image of a tileset, or null if there is none. */
  readonly imageOf: (tileset: number) => string | null;
}

interface FieldOptions extends Units {
  /** Pixels of a cell, which points are counted in. */
  readonly gridSize: number;
  /** Where the node of each entity is in its scene. */
  readonly paths: ReadonlyMap<string, string>;
  readonly pictures: Pictures;
}

interface EntityOptions extends FieldOptions {
  /** The prefab that takes the place of the entity. */
  readonly prefab: { readonly path: string; readonly tags: readonly string[] } | null;
}

/** The fields that have a value, or null if there are none. */
export function fieldsOf(fields: readonly Field[], options: FieldOptions): Record<string, unknown> | null {
  const values: Record<string, unknown> = {};
  for (const { __identifier, __type, __value } of fields) {
    if (__value === null || __value === undefined) continue;
    const type = __type.replace(/^Array<(.*)>$/, '$1');
    values[__identifier] = Array.isArray(__value) ? __value.map((each) => valueOf(type, each, options)) : valueOf(type, __value, options);
  }
  return Object.keys(values).length === 0 ? null : values;
}

function valueOf(type: string, value: unknown, { gridSize, pixelsPerMeter, paths, pictures }: FieldOptions): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (type === 'Point') {
    // The middle of the cell, in meters like the position of the node.
    const { cx, cy } = value as { readonly cx: number; readonly cy: number };
    return { x: ((cx + 0.5) * gridSize) / pixelsPerMeter, y: ((cy + 0.5) * gridSize) / pixelsPerMeter };
  }
  if (type === 'EntityRef') return paths.get((value as { readonly entityIid: string }).entityIid) ?? null;
  if (type === 'Tile') {
    const { tilesetUid, x, y, w: width, h: height } = value as TileRect;
    return { texture: pictures.imageOf(tilesetUid), frame: { x, y, width, height } };
  }
  return value;
}

export function entityNode(entity: Entity, name: string, def: EntityDef | undefined, options: EntityOptions): NodeDef {
  const { pixelsPerMeter, prefab } = options;
  const { __identifier, __tags, px, width, height, fieldInstances } = entity;
  const canGrow = def?.resizableX === true || def?.resizableY === true;
  const size = canGrow ? { width: width / pixelsPerMeter, height: height / pixelsPerMeter } : null;
  const properties = { ...size, ...fieldsOf(fieldInstances, options) };
  const node: NodeDef = {
    name,
    tags: [...new Set([...(prefab?.tags ?? []), __identifier, ...__tags])],
    position: [px[0] / pixelsPerMeter, px[1] / pixelsPerMeter],
    ...(Object.keys(properties).length > 0 && { properties }),
  };
  if (prefab !== null) return { ...node, prefab: prefab.path };
  const sprite = spriteOf(entity, def, options);
  return { ...node, ...(sprite !== null && { sprite }) };
}

/** The picture of an entity as LDtk shows it. */
function spriteOf({ __tile, __pivot, width, height }: Entity, def: EntityDef | undefined, { pictures, pixelsPerMeter }: EntityOptions): NodeDef['sprite'] | null {
  const texture = __tile === null ? null : pictures.imageOf(__tile.tilesetUid);
  if (__tile === null || texture === null || __tile.w <= 0 || __tile.h <= 0) return null;
  const { x, y, w, h } = __tile;
  const inMeters = (wide: number, high: number) => [wide / pixelsPerMeter, high / pixelsPerMeter] as const;
  const { tileRenderMode: mode = 'FitInside', tileOpacity = 1, nineSliceBorders = [] } = def ?? {};
  const common = { texture, frame: { x, y, width: w, height: h }, anchor: __pivot, ...(tileOpacity !== 1 && { alpha: tileOpacity }) };
  /** The part of the picture that is left when it is larger than the entity. */
  const cropped = (scale: number): NodeDef['sprite'] => {
    const [wide, high] = [Math.min(w, width / scale), Math.min(h, height / scale)];
    const frame = { x: x + (w - wide) * __pivot[0], y: y + (h - high) * __pivot[1], width: wide, height: high };
    return { ...common, frame, size: inMeters(wide * scale, high * scale) };
  };
  switch (mode) {
    case 'Stretch': return { ...common, size: inMeters(width, height) };
    case 'Repeat': return { ...common, size: inMeters(width, height), fit: 'tile' };
    case 'NineSlice': {
      const [top = 0, right = 0, bottom = 0, left = 0] = nineSliceBorders;
      return { ...common, size: inMeters(width, height), fit: 'nineTile', edges: { left, top, right, bottom } };
    }
    case 'Cover': return cropped(Math.max(width / w, height / h));
    case 'FullSizeCropped': return cropped(1);
    case 'FullSizeUncropped': return { ...common, size: inMeters(w, h) };
    default: {
      const scale = Math.min(width / w, height / h);
      return { ...common, size: inMeters(w * scale, h * scale) };
    }
  }
}
