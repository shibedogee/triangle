/** An image that is worked on, with what the .sheet file beside it says: how it is cut into frames, and its animations. */
import { batch, signal } from '@preact/signals';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { pictureInGrid } from 'triangle/editor';
import { type AnimationDef, kindOf, type SheetFile } from 'triangle/files';
import { sheetFor } from '../files.ts';
import { fromFile } from '../project/references.ts';
import { cellsOf, findParts, type Grid, isEmpty, type Picture, type Pixels, pixelsOf, type Rect, rowsOf, suggestGrids } from '../project/sheet.ts';
import type { Tileset } from '../scene/tiles.ts';
import { active, attempt, chosenFile, project } from '../state.ts';

export type ImageType = NonNullable<SheetFile['type']>;
export interface Offered { readonly picture: Picture; readonly rect: Rect }

export interface OpenSheet {
  readonly image: string;
  /** What is in the file, or an empty one if there is none yet. That of a tileset has its grid here. */
  readonly sheet: SheetFile;
  readonly picture: HTMLImageElement;
  readonly pixels: Pixels;
  readonly type: ImageType;
  /** Cuts of the same size, or each on its own. */
  readonly way: 'grid' | 'parts';
  /** How it could be cut, by its pixels. The best one comes first. */
  readonly guesses: readonly Grid[];
  /** Whether the parts are where the space between them says. */
  readonly isFound: boolean;
  /** What animations can be made of: the parts, and the pictures of the grid that aren't empty. */
  readonly pictures: readonly Offered[];
  /** Changes with the same key soon after each other are one step of undo. */
  readonly change: (label: string, next: SheetFile, key?: string | null) => void;
  /** Null if the image has no such picture any more. */
  readonly rectOf: (picture: Picture) => Rect | null;
}

/** The pictures that are chosen on the image. */
export const chosenPictures = signal<readonly Picture[]>([]);
export const chosenAnimation = signal<string | null>(null);
/** Set where someone looks at the image in the other way than its file says. */
export const chosenWay = signal<{ readonly image: string; readonly way: OpenSheet['way'] } | null>(null);
/** The numbers of the frames of the animation that are chosen. Shift takes all from the first of them on, and what is new goes behind them. */
export const chosenFrames = signal<readonly number[]>([]);
/** The frame that the preview shows. */
export const now = signal(0);
export const isPlaying = signal(true);

export const sheetPath = (image: string): string => image.replace(/\.[^.]+$/, '.sheet');

/** The image that is worked on: the chosen file, or that of the selected node. */
export function imageNow(): string | null {
  const open = project.value!;
  const file = chosenFile.value;
  const has = (path: string | undefined): path is string => path !== undefined && open.paths.value.includes(path);
  if (file !== null && kindOf(file) === 'texture' && has(file)) return file;
  if (file !== null && kindOf(file) === 'sheet' && has(file)) {
    const base = file.replace(/\.sheet$/, '');
    return open.paths.value.find((path) => kindOf(path) === 'texture' && path.replace(/\.[^.]+$/, '') === base) ?? null;
  }
  const texture = active.value?.def.sprite?.texture;
  return has(texture) ? texture : null;
}

/** Loads an image for canvases. */
export function useImage(path: string | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const url = path === undefined ? null : (project.value?.url(path) ?? null);
  useEffect(() => {
    setImage(null);
    if (url === null) return;
    const next = new Image();
    next.onload = () => setImage(next);
    next.src = url;
    return () => { next.onload = null; };
  }, [url]);
  return image;
}

function readPixels(picture: HTMLImageElement): Pixels {
  const { width, height } = picture;
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(picture, 0, 0);
  return pixelsOf(context.getImageData(0, 0, width, height).data, width, height);
}

/** The tileset that is cut from an image, if there is one. */
export function tilesetOf(image: string): string | null {
  const open = project.value!;
  return open.paths.value.find((path) => {
    if (!path.endsWith('.tileset')) return false;
    try { return fromFile(path, open.json<Tileset>(path).value.value.image ?? '') === image; } catch { return false; }
  }) ?? null;
}

/** The bitmap font whose letters are in an image, if there is one. */
export function fontOf(image: string): string | null {
  const open = project.value!;
  return open.paths.value.find((path) => kindOf(path) === 'bitmapFont' && fromFile(path, /^page\b.*\bfile="([^"]*)"/m.exec(open.text(path) ?? '')?.[1] ?? '') === image) ?? null;
}

const isCut = ({ grid, slices = {}, animations = {} }: SheetFile): boolean => grid !== undefined || Object.keys(slices).length > 0 || Object.keys(animations).length > 0;

/** What an image is for, without what its file says about that. */
export const usualType = (image: string, sheet: SheetFile): ImageType => (isCut(sheet) ? 'sheet' : fontOf(image) !== null ? 'font' : tilesetOf(image) !== null ? 'tileset' : 'texture');

const EMPTY: SheetFile = { format: 1 };

/** Null while the image is read. */
export function useSheet(image: string | null): OpenSheet | null {
  const open = project.value!;
  const picture = useImage(image ?? undefined);
  const pixels = useMemo(() => (picture === null ? null : readPixels(picture)), [picture]);
  const guesses = useMemo(() => (pixels === null ? [] : suggestGrids(pixels)), [pixels]);
  const found = useMemo(() => (pixels === null ? [] : findParts(pixels)), [pixels]);
  const path = image === null ? '' : sheetPath(image);
  const own = open.paths.value.includes(path) ? open.json<SheetFile>(path).value.value : EMPTY;
  const type = image === null ? 'texture' : (own.type ?? usualType(image, own));
  const tiles = type === 'tileset' ? tilesetOf(image!) : null;
  const tileset = tiles === null ? null : open.json<Tileset>(tiles);
  const sheet = tileset === null ? own : { format: 1 as const, ...(tileset.value.value.grid && { grid: tileset.value.value.grid }) };
  const pictures = useMemo(() => (pixels === null ? [] : picturesOf(sheet, pixels)), [sheet.grid, sheet.slices, pixels]);
  useEffect(() => batch(() => { chosenPictures.value = []; chosenFrames.value = []; now.value = 0; }), [image]);
  if (image === null || picture === null || pixels === null) return null;
  const { grid, slices = {} } = sheet;
  const rects = Object.values(slices);
  return {
    image, sheet, picture, pixels, type, guesses, pictures,
    way: type !== 'tileset' && (chosenWay.value?.image === image ? chosenWay.value.way === 'parts' : grid === undefined && rects.length > 0) ? 'parts' : 'grid',
    isFound: rects.length > 0 && rects.length === found.length && found.every((one) => rects.some((other) => one.x === other.x && one.y === other.y && one.width === other.width && one.height === other.height)),
    change: (label, next, key = null) => {
      if (tileset !== null) return open.history.change(tileset, label, { ...tileset.value.peek(), grid: next.grid! }, key);
      // The file is there at once, also while it is still being written.
      if (!open.has(path)) void attempt('Could not make the sheet', () => sheetFor(image));
      open.history.change(open.json<SheetFile>(path), label, next, key);
    },
    rectOf: (frame) => {
      if (typeof frame === 'object') return frame;
      if (typeof frame === 'string') return slices[frame] ?? null;
      if (grid === undefined) return null;
      const rect = pictureInGrid(frame, grid, picture.width);
      return rect.y + rect.height <= picture.height && rect.x + rect.width <= picture.width ? rect : null;
    },
  };
}

function picturesOf({ grid, slices = {} }: SheetFile, pixels: Pixels): Offered[] {
  const parts = Object.entries(slices).map(([picture, rect]): Offered => ({ picture, rect }));
  if (grid === undefined) return rowsOf(parts).flat();
  const cells = cellsOf(grid, pixels).map((rect, picture): Offered => ({ picture, rect })).filter(({ rect }) => !isEmpty(pixels, rect));
  return cells.length > 0 ? cells : parts;
}

/** The animation that is worked on, by its name. */
export function animationOf({ sheet: { animations = {} } }: OpenSheet): { readonly name: string; readonly animation: AnimationDef } | null {
  const names = Object.keys(animations);
  const name = chosenAnimation.value !== null && Object.hasOwn(animations, chosenAnimation.value) ? chosenAnimation.value : names[0];
  return name === undefined ? null : { name, animation: animations[name]! };
}
