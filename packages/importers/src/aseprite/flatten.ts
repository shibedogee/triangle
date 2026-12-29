/** Puts the layers of a frame together, as Aseprite shows them. */
import { type AsepriteFile, type Cel, type Layer, TilesetFlags } from 'aseprite-io';
import { emptyPicture, type Picture } from '../png.ts';
import { blendPixel } from './blend.ts';

/** In files that say so, layers have an opacity, and groups an opacity and a blend mode. */
const LAYER_OPACITY = 1;
const GROUP_BLENDING = 2;

/** Turns pixels of the file into red, green, blue and alpha. */
export function toColors(file: AsepriteFile, pixels: Uint8Array, isBackground = false): Uint8Array {
  if (file.colorMode === 'rgba') return pixels;
  if (file.colorMode === 'grayscale') {
    const colors = new Uint8Array(pixels.length * 2);
    for (let index = 0; index < pixels.length; index += 2) {
      colors.fill(pixels[index]!, index * 2, index * 2 + 3);
      colors[index * 2 + 3] = pixels[index + 1]!;
    }
    return colors;
  }
  const colors = new Uint8Array(pixels.length * 4);
  pixels.forEach((number, index) => {
    const color = file.palette[number];
    if (color === undefined || (number === file.transparentIndex && !isBackground)) return;
    colors.set([color.r, color.g, color.b, color.a], index * 4);
  });
  return colors;
}

/** The tiles that a tilemap is made of, one below the other, or null if they are in another file. */
export function tilesOf(file: AsepriteFile, index: number): Picture | null {
  const tileset = file.tilesets[index];
  if (tileset === undefined || tileset.data.type !== 'embedded') return null;
  return { width: tileset.tileWidth, height: tileset.tileHeight * tileset.tileCount, data: toColors(file, tileset.data.pixels) };
}

/** What a cel shows, and where. */
function pictureOf(file: AsepriteFile, layer: Layer, { kind }: Cel): (Picture & { readonly x: number; readonly y: number }) | null {
  if (kind.type === 'linked') return null;
  if (kind.type !== 'tilemap') {
    const { x, y, pixels: { width, height, data } } = kind;
    return { x, y, width, height, data: toColors(file, data, layer.background) };
  }
  if (layer.kind.type !== 'tilemap') return null;
  const tiles = tilesOf(file, layer.kind.tilesetIndex);
  if (tiles === null) return null;
  const { tileWidth, tileHeight, tileCount, flags } = file.tilesets[layer.kind.tilesetIndex]!;
  const empty = (flags & TilesetFlags.EmptyTileIsZero) !== 0 ? 0 : -1;
  const picture = emptyPicture(kind.width * tileWidth, kind.height * tileHeight);
  const [from, to] = [new Uint32Array(tiles.data.slice().buffer), new Uint32Array(picture.data.buffer)];
  kind.tiles.forEach((cell, index) => {
    const id = (cell & kind.tileIdBitmask) >>> 0;
    if (id === empty || id >= tileCount) return;
    const left = (index % kind.width) * tileWidth;
    const top = Math.floor(index / kind.width) * tileHeight;
    for (let y = 0; y < tileHeight; y++) {
      for (let x = 0; x < tileWidth; x++) {
        let u = (cell & kind.xFlipBitmask) !== 0 ? tileWidth - 1 - x : x;
        let v = (cell & kind.yFlipBitmask) !== 0 ? tileHeight - 1 - y : y;
        if ((cell & kind.dFlipBitmask) !== 0) [u, v] = [v, u];
        if (u < tileWidth && v < tileHeight) to[(top + y) * picture.width + left + x] = from[(id * tileHeight + v) * tileWidth + u]!;
      }
    }
  });
  return { ...picture, x: kind.x, y: kind.y };
}

function draw(target: Picture, source: Picture & { readonly x: number; readonly y: number }, opacity: number, mode: Layer['blendMode']): void {
  const { x: left, y: top, width, height, data } = source;
  const [startX, endX] = [Math.max(-left, 0), Math.min(width, target.width - left)];
  for (let y = Math.max(-top, 0); y < Math.min(height, target.height - top); y++) {
    for (let x = startX; x < endX; x++) {
      blendPixel(target.data, ((top + y) * target.width + left + x) * 4, data, (y * width + x) * 4, opacity, mode);
    }
  }
}

/** Whether a layer and the groups around it are shown. `inside` is a group that doesn't count, nor do those around it. */
export function isShown({ layers }: AsepriteFile, index: number, inside?: number): boolean {
  for (let at: number | undefined = index; at !== undefined && at !== inside; at = layers[at]!.parent) if (!layers[at]!.visible) return false;
  return true;
}

/** One frame with all layers that are shown, or those that `shows` takes. */
export function flatten(file: AsepriteFile, frame: number, shows = (layer: number): boolean => isShown(file, layer)): Picture {
  const { layers, flags } = file;
  const blendsGroups = (flags & GROUP_BLENDING) !== 0;
  /** The group whose layers are put together first, if the layer is in one that needs it. */
  const groupOf = (index: number): number | undefined => {
    let at = layers[index]!.parent;
    while (at !== undefined && (!blendsGroups || (layers[at]!.opacity === 255 && layers[at]!.blendMode === 'normal'))) at = layers[at]!.parent;
    return at;
  };
  const drawAll = (group: number | undefined): Picture => {
    const target = emptyPicture(file.width, file.height);
    const items = layers.flatMap((layer, index): readonly { layer: Layer; index: number; cel: Cel | null; zIndex: number }[] => {
      if (groupOf(index) !== group || layer.referenceLayer) return [];
      if (layer.kind.type === 'group') {
        const isSeparate = blendsGroups && (layer.opacity < 255 || layer.blendMode !== 'normal');
        return isSeparate && shows(index) ? [{ layer, index, cel: null, zIndex: 0 }] : [];
      }
      // A link has its own opacity, but shows what is in the other frame.
      const [own, cel] = [file.cel(index, frame), file.resolveCel(index, frame)];
      return own === undefined || cel === undefined || !shows(index) ? [] : [{ layer, index, cel, zIndex: own.zIndex }];
    });
    // This order is described in the notes of Aseprite's file format.
    items.sort((a, b) => a.index + a.zIndex - (b.index + b.zIndex) || a.zIndex - b.zIndex);
    for (const { layer, index, cel } of items) {
      const opacity = (flags & LAYER_OPACITY) === 0 && layer.kind.type !== 'group' ? 1 : layer.opacity / 255;
      if (cel === null) draw(target, { x: 0, y: 0, ...drawAll(index) }, opacity, layer.blendMode);
      else {
        const picture = pictureOf(file, layer, cel);
        if (picture !== null) draw(target, picture, opacity * (cel.opacity / 255), layer.blendMode);
      }
    }
    return target;
  };
  return drawAll(undefined);
}
