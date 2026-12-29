/** Makes an image with animations out of a file of Aseprite. */
import { AsepriteFile, type Tag, TilesetFlags, type UserData } from 'aseprite-io';
import type { AnimationDef, SheetFile, SliceDef, TileDef, TilesetFile } from 'triangle/files';
import { copyInto, emptyPicture, encodePng, type Picture } from '../png.ts';
import { type Imported, Names, type ReadFile, readObject, safeName } from '../types.ts';
import { flatten, isShown, tilesOf } from './flatten.ts';

export interface AsepriteOptions {
  /** The path of the image without its ending, such as `sprites/hero`. */
  readonly path: string;
  /** The folder for tilesets, such as `tiles/`. */
  readonly tiles: string;
  readonly read?: ReadFile;
}

export const isAseprite = (path: string): boolean => /\.(aseprite|ase)$/i.test(path);

/** Many graphics cards can't show larger images. */
const MOST_PIXELS = 8192;

/** What a layer or group is called whose colors say which way the picture faces. */
const NORMALS = /^normal[ _-]?maps?$|^normals$/i;

export async function importAseprite(data: Uint8Array, { path, tiles, read = () => null }: AsepriteOptions): Promise<Imported> {
  const file = readAseprite(data);
  const { width, height, frames, slices, tags, layers } = file;
  if (frames.length === 0 || width === 0 || height === 0) throw new Error('It has no picture');
  const files = new Map<string, Uint8Array<ArrayBuffer> | object>();
  const notes: string[] = [];

  const columns = columnsFor(frames.length, width, height);
  const draw = (shows: (layer: number) => boolean): Promise<Uint8Array<ArrayBuffer>> =>
    encodePng(gridOf(frames.map((_, frame) => flatten(file, frame, shows)), columns));
  const normals = layers.map((_, index) => normalsAround(file, index));
  const image = `${path}.png`;
  files.set(image, await draw((layer) => normals[layer] === undefined && isShown(file, layer)));
  if (normals.some((each) => each !== undefined)) {
    // In Aseprite they are mostly hidden, so as not to cover the picture. What is hidden inside of them stays hidden.
    files.set(`${path}_n.png`, await draw((layer) => layers[layer]!.kind.type === 'group' || (normals[layer] !== undefined && isShown(file, layer, normals[layer]))));
  }

  const sheetPath = `${path}.sheet`;
  const old = readObject<SheetFile>(read, sheetPath);
  if (frames.length > 1 || slices.length > 0 || tags.length > 0 || old !== null) {
    const placeOf = (frame: number): readonly [x: number, y: number] => [(frame % columns) * width, Math.floor(frame / columns) * height];
    files.set(sheetPath, sheetOf(file, placeOf, old));
  }

  const names = new Names();
  for (const [index, tileset] of file.tilesets.entries()) {
    const picture = tilesOf(file, index);
    if (picture === null || tileset.tileCount === 0) {
      notes.push(`The tileset "${tileset.name}" is in another file, which has to be imported by itself.`);
      continue;
    }
    const name = names.free(`${path.slice(path.lastIndexOf('/') + 1)}_${safeName(tileset.name || 'tiles')}`);
    const { tileWidth, tileHeight, tileCount } = tileset;
    const size = tileWidth * tileHeight * 4;
    const pictures = Array.from({ length: tileCount }, (_, tile) => ({ width: tileWidth, height: tileHeight, data: picture.data.subarray(tile * size, (tile + 1) * size) }));
    files.set(`${tiles}${name}.png`, await encodePng(gridOf(pictures, columnsFor(tileCount, tileWidth, tileHeight))));
    const setPath = `${tiles}${name}.tileset`;
    files.set(setPath, tilesetOf(tileset, `${name}.png`, readObject<TilesetFile>(read, setPath)));
  }
  const { width: wide, height: high } = file.pixelRatio;
  if (wide !== high && wide > 0 && high > 0) notes.push(`Its pixels are ${wide}:${high} in Aseprite. Here they are square, so set the size of the sprite.`);
  return { files, main: image, notes };
}

/** The layer or group with normals that a layer is or is in. */
function normalsAround({ layers }: AsepriteFile, index: number): number | undefined {
  let at: number | undefined = index;
  while (at !== undefined && !NORMALS.test(layers[at]!.name.trim())) at = layers[at]!.parent;
  return at;
}

function readAseprite(data: Uint8Array): AsepriteFile {
  try {
    return AsepriteFile.read(withoutOldPalettes(data));
  } catch (error) {
    throw new Error(`Aseprite's format can't be read: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

const PALETTE = 0x2019;
const OLD_PALETTES = [0x0004, 0x0011];

/**
 * Many files have their palette twice, the second time for old programs and without clear colors.
 * aseprite-io 0.1.0 takes the last one, so the old ones get a number that nobody knows.
 */
function withoutOldPalettes(data: Uint8Array): Uint8Array {
  const copy = data.slice();
  const view = new DataView(copy.buffer);
  const old: number[] = [];
  let hasNew = false;
  let at = 128;
  while (at + 16 <= copy.length) {
    const end = at + view.getUint32(at, true);
    for (let chunk = at + 16; chunk + 6 <= Math.min(end, copy.length);) {
      const kind = view.getUint16(chunk + 4, true);
      if (kind === PALETTE) hasNew = true;
      if (OLD_PALETTES.includes(kind)) old.push(chunk + 4);
      const size = view.getUint32(chunk, true);
      if (size < 6) break;
      chunk += size;
    }
    if (end <= at) break;
    at = end;
  }
  if (hasNew) for (const place of old) view.setUint16(place, 0xffff, true);
  return copy;
}

/** In how many columns pictures make the smallest image whose sides are about the same. */
function columnsFor(count: number, width: number, height: number): number {
  let best = 1;
  let bestSide = Infinity;
  let bestArea = Infinity;
  for (let columns = 1; columns <= count; columns++) {
    const [wide, high] = [columns * width, Math.ceil(count / columns) * height];
    const side = Math.max(wide, high);
    if (side > bestSide || (side === bestSide && wide * high >= bestArea)) continue;
    [best, bestSide, bestArea] = [columns, side, wide * high];
  }
  if (bestSide > MOST_PIXELS) {
    throw new Error(`${count} pictures of ${width} × ${height} pixels need an image of more than ${MOST_PIXELS} pixels, which many graphics cards can’t show. Split the file, or make it smaller`);
  }
  return best;
}

function gridOf(pictures: readonly Picture[], columns: number): Picture {
  const [{ width, height }] = pictures as [Picture];
  if (pictures.length === 1) return pictures[0]!;
  const all = emptyPicture(columns * width, Math.ceil(pictures.length / columns) * height);
  pictures.forEach((picture, index) => copyInto(all, picture, (index % columns) * width, Math.floor(index / columns) * height));
  return all;
}

/** What is in the image. Of an older version, everything that Aseprite has no place for is kept. */
function sheetOf(file: AsepriteFile, placeOf: (frame: number) => readonly [x: number, y: number], old: SheetFile | null): SheetFile {
  const { frames, tags } = file;
  const names = new Names();
  const animations: Record<string, AnimationDef> = {};
  // Without tags, all of it is one animation.
  const all: Pick<Tag, 'name' | 'fromFrame' | 'toFrame' | 'direction' | 'repeat'> = { name: 'default', fromFrame: 0, toFrame: frames.length - 1, direction: 'forward', repeat: 0 };
  for (const tag of tags.length === 0 && frames.length > 1 ? [all] : tags) {
    const name = names.free(tag.name.trim() || 'default');
    animations[name] = animationOf(file, tag, old?.animations?.[name]);
  }
  const slices: Record<string, SliceDef> = {};
  for (const { name, keys } of file.slices) {
    const key = keys.find(({ width, height }) => width > 0 && height > 0);
    if (key === undefined) continue;
    const slice = sliceOf(file, key, placeOf(key.frame));
    if (slice !== null) slices[names.free(name.trim() || 'part')] = slice;
  }
  // Those with other names were made in Triangle, or their tag has another name now. Both can still be in use.
  for (const [name, animation] of Object.entries(old?.animations ?? {})) {
    const fits = animation.frames.every((frame) => (typeof frame === 'number' ? frame < frames.length : typeof frame === 'object' || slices[frame] !== undefined || old?.slices?.[frame] !== undefined));
    if (animations[name] === undefined && fits) animations[name] = animation;
  }
  for (const [name, slice] of Object.entries(old?.slices ?? {})) slices[name] ??= slice;
  return {
    format: 1,
    grid: { width: file.width, height: file.height },
    ...(Object.keys(slices).length > 0 && { slices }),
    ...(Object.keys(animations).length > 0 && { animations }),
  };
}

function animationOf(file: AsepriteFile, { fromFrame, toFrame, direction, repeat }: Pick<Tag, 'fromFrame' | 'toFrame' | 'direction' | 'repeat'>, old: AnimationDef | undefined): AnimationDef {
  const once = Array.from({ length: toFrame - fromFrame + 1 }, (_, index) => fromFrame + index);
  if (direction === 'reverse' || direction === 'ping-pong-reverse') once.reverse();
  const isPingPong = direction === 'ping-pong' || direction === 'ping-pong-reverse';
  let numbers = once;
  let loop: AnimationDef['loop'] = isPingPong ? 'pingPong' : true;
  if (repeat > 0) {
    loop = false;
    // Going back starts at the last but one, since the last is shown already.
    for (let time = 1; time < repeat; time++) numbers = [...numbers, ...(!isPingPong ? once : time % 2 === 1 ? once.toReversed().slice(1) : once.slice(1))];
  } else if (old?.loop === false) loop = false;
  const lengths = numbers.map((frame) => file.frames[frame]!.durationMs || 100);
  const isEven = lengths.every((length) => length === lengths[0]);
  const events = old?.events?.filter(({ frame }) => frame < numbers.length) ?? [];
  return {
    frames: numbers,
    ...(isEven ? { fps: Number((1000 / lengths[0]!).toPrecision(6)) } : { durations: lengths.map((length) => length / 1000) }),
    ...(loop !== true && { loop }),
    ...(events.length > 0 && { events }),
  };
}

type SliceKey = AsepriteFile['slices'][number]['keys'][number];

/** Slices can reach out of the picture in Aseprite. */
function sliceOf(file: AsepriteFile, { x, y, width, height, ninePatch, pivot }: SliceKey, [left, top]: readonly [number, number]): SliceDef | null {
  const [x1, y1] = [Math.max(x, 0), Math.max(y, 0)];
  const [x2, y2] = [Math.min(x + width, file.width), Math.min(y + height, file.height)];
  if (x2 <= x1 || y2 <= y1) return null;
  const isWhole = x1 === x && y1 === y && x2 === x + width && y2 === y + height;
  const within = (value: number): number => Math.min(Math.max(value, 0), 1);
  return {
    x: left + x1, y: top + y1, width: x2 - x1, height: y2 - y1,
    ...(isWhole && ninePatch && {
      edges: { left: ninePatch.centerX, top: ninePatch.centerY, right: Math.max(width - ninePatch.centerX - ninePatch.centerWidth, 0), bottom: Math.max(height - ninePatch.centerY - ninePatch.centerHeight, 0) },
    }),
    ...(pivot && { anchor: [within((x + pivot.x - x1) / (x2 - x1)), within((y + pivot.y - y1) / (y2 - y1))] as const }),
  };
}

function tilesetOf({ tileWidth, tileHeight, tileUserData, flags }: AsepriteFile['tilesets'][number], image: string, old: TilesetFile | null): TilesetFile {
  const tiles: Record<string, TileDef> = { ...old?.tiles };
  tileUserData.forEach((data, index) => {
    const properties = propertiesOf(data);
    if (properties !== null && !(index === 0 && (flags & TilesetFlags.EmptyTileIsZero) !== 0)) tiles[index] = { ...tiles[index], properties };
  });
  return {
    format: 1,
    image,
    ...(old?.normalMap !== undefined && { normalMap: old.normalMap }),
    grid: { width: tileWidth, height: tileHeight },
    ...(Object.keys(tiles).length > 0 && { tiles }),
  };
}

/** What someone has written about a tile. */
function propertiesOf(data: UserData | undefined): Record<string, string | number | boolean> | null {
  const properties: Record<string, string | number | boolean> = {};
  if (data?.text) properties.text = data.text;
  for (const { key, entries } of data?.properties ?? []) {
    if (key !== 0) continue;
    for (const [name, entry] of entries) {
      if (!('value' in entry)) continue;
      const { type, value } = entry;
      if (type === 'fixed') properties[name] = value / 65536;
      else if (typeof value === 'bigint') properties[name] = Number(value);
      else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') properties[name] = value;
    }
  }
  return Object.keys(properties).length === 0 ? null : properties;
}
