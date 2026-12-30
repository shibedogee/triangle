import { NameError } from '../../errors.ts';
import type { Frame, TextureFilter, TextureWrap } from '../../render/types.ts';
import {
  arrayOf,
  boolean,
  type Check,
  fraction,
  integer,
  notNegative,
  object,
  oneOf,
  optional,
  pair,
  Place,
  positive,
  record,
  text,
} from './check.ts';

/** Something that happens at a frame of an animation. */
export interface AnimationEvent {
  /** Index into the animation's own frames, starting at 0. */
  readonly frame: number;
  /** Plays this sound. */
  readonly play?: string;
  /** Calls the method of this name on the node's script. */
  readonly call?: string;
  /** Tells the listeners of `onEvent`. */
  readonly event?: string;
}

/** A row of pictures. */
export interface AnimationDef {
  /** Pictures of the sheet: their numbers, the names of slices, or pixel rectangles. */
  readonly frames: readonly (number | string | Frame)[];
  /** Pictures per second. Default 10. */
  readonly fps?: number;
  /** Seconds for each frame, instead of `fps`. */
  readonly durations?: readonly number[];
  /** `pingPong` goes forth and back. Default true. */
  readonly loop?: boolean | 'pingPong';
  readonly events?: readonly AnimationEvent[];
}

/** How an image is divided into pictures of the same size, counted from the top left. */
export interface GridDef {
  readonly width: number;
  readonly height: number;
  /** Pixels between the pictures. Default 0. */
  readonly spacing?: number;
  /** Pixels around all of them. Default 0. */
  readonly margin?: number;
}

/** Pixels at each side of an image. */
export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** A part of an image. A sprite that starts with it takes over its other settings, unless it has its own. */
export interface SliceDef extends Frame {
  /** The corners for `nineSlice` and `nineTile`. */
  readonly edges?: Edges;
  /** The point of the part that sits at the node, 0 to 1. */
  readonly anchor?: readonly [x: number, y: number];
}

/**
 * What a `.sheet` file holds, as JSON: what the parts of an image are. It is beside the image and
 * has its name, as `player.sheet` for `player.png`.
 */
export interface SheetFile {
  readonly format: 1;
  /** What the editor shows the image as. By default it goes by what is in this file and which others use the image. */
  readonly type?: 'sheet' | 'texture' | 'tileset' | 'font';
  /** Instead of the project's `textureFilter`. */
  readonly filter?: TextureFilter;
  /** What is beyond the edges, which shaders and smooth images that repeat can see. Default `clamp`. */
  readonly wrap?: TextureWrap;
  /** The point of each picture that sits at the node, 0 to 1. Sprites and slices can have their own. Default [0.5, 0.5]. */
  readonly anchor?: readonly [x: number, y: number];
  /** Whether an export may put the image together with others. Default true. */
  readonly atlas?: boolean;
  /** Whether an export may write the image as WebP. Otherwise its file stays as it is. Default true. */
  readonly encode?: boolean;
  readonly grid?: GridDef;
  /** Parts of the image by name. */
  readonly slices?: Readonly<Record<string, SliceDef>>;
  readonly animations?: Readonly<Record<string, AnimationDef>>;
}

export const checkFrame = object<Frame>({
  x: notNegative,
  y: notNegative,
  width: positive,
  height: positive,
});

export const checkEdges = object<Edges>({ left: notNegative, top: notNegative, right: notNegative, bottom: notNegative });

const checkSlice = object<SliceDef>({
  x: notNegative,
  y: notNegative,
  width: positive,
  height: positive,
  edges: optional(checkEdges),
  anchor: optional(pair(fraction)),
});

const checkPicture: Check = (value, at) => {
  if (typeof value === 'number') integer(0, Infinity)(value, at);
  else if (typeof value === 'string') text(value, at);
  else checkFrame(value, at);
};

export const checkAnimation: Check = (value, at) => {
  object<AnimationDef>({
    frames: arrayOf(checkPicture, 1),
    fps: optional(positive),
    durations: optional(arrayOf(positive)),
    loop: optional((loop, place) => {
      if (loop !== 'pingPong') boolean(loop, place);
    }),
    events: optional(
      arrayOf(
        object<AnimationEvent>({
          frame: integer(0, Infinity),
          play: optional(text),
          call: optional(text),
          event: optional(text),
        }),
      ),
    ),
  })(value, at);
  const { frames, durations } = value as AnimationDef;
  if (durations !== undefined && durations.length !== frames.length) {
    at.key('durations').fail(`must have one number for each of the ${frames.length} frames`);
  }
};

export const checkGrid = object<GridDef>({
  width: positive,
  height: positive,
  spacing: optional(notNegative),
  margin: optional(notNegative),
});

const checkSheet = object<SheetFile>({
  format: oneOf(1),
  type: optional(oneOf('sheet', 'texture', 'tileset', 'font')),
  filter: optional(oneOf('nearest', 'linear')),
  wrap: optional(oneOf('clamp', 'repeat')),
  anchor: optional(pair(fraction)),
  atlas: optional(boolean),
  encode: optional(boolean),
  grid: optional(checkGrid),
  slices: optional(record(checkSlice)),
  animations: optional(record(checkAnimation)),
});

export function readSheet(json: unknown, file: string): SheetFile {
  checkSheet(json, new Place(file));
  return json as SheetFile;
}

/** Finds a picture of an image. `textureWidth` tells how many are in a row of the grid. */
export function findPicture(
  picture: number | string | Frame,
  sheet: SheetFile | null,
  textureWidth: number,
): Frame {
  if (typeof picture === 'object') return picture;
  if (typeof picture === 'string') {
    const slice = sheet?.slices?.[picture];
    if (slice !== undefined) return slice;
    const known = Object.keys(sheet?.slices ?? {});
    throw new NameError(`There is no slice "${picture}" in the image. Its slices are: ${known.join(', ') || 'none'}`, 'slice', picture, known);
  }
  const grid = sheet?.grid;
  if (grid === undefined) {
    throw new Error('Pictures can only be numbered in an image whose .sheet file has a grid');
  }
  return pictureInGrid(picture, grid, textureWidth);
}

/** The part of an image with this number, counted row by row. */
export function pictureInGrid(picture: number, grid: GridDef, textureWidth: number): Frame {
  const { width, height, spacing = 0, margin = 0 } = grid;
  const columns = Math.max(Math.floor((textureWidth - 2 * margin + spacing) / (width + spacing)), 1);
  return {
    x: margin + (picture % columns) * (width + spacing),
    y: margin + Math.floor(picture / columns) * (height + spacing),
    width,
    height,
  };
}
