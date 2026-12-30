/** Finds the lines around what can be seen of a picture, for shapes in the editor and for shadows. */
import { crossingOf, isCrossing, type Outline, signedArea } from '../outline.ts';
import type { DrawItem, MeshDraw, SpriteDraw, Texture, PixelSource, TextureSource } from '../render/types.ts';
import type { TextCanvas } from './text-block.ts';

/** How solid the pixels of an image are, which may be made smaller for this. */
export interface Mask {
  readonly width: number;
  readonly height: number;
  /** For each pixel, whether there is something to see. */
  readonly isSolid: Uint8Array;
}

/** An area without a gap. Its outline goes clockwise on screen, and the holes in it go the other way. */
export interface Area {
  readonly outline: Outline;
  readonly holes: readonly Outline[];
}

type Corner = readonly [x: number, y: number];

/** What it needs of something that is drawn, wherever that is. */
type Shown =
  | Pick<MeshDraw, 'mesh'>
  | Pick<SpriteDraw, 'texture' | 'frame' | 'width' | 'height' | 'anchorX' | 'anchorY' | 'flipX' | 'flipY'>
  | Exclude<DrawItem, MeshDraw | SpriteDraw>;

/** A larger picture is looked at more coarsely. */
const MOST_PIXELS = 2 ** 22;
/** The longer side of a mask. */
const LARGEST_MASK = 1024;
/** From 0 to 255. Less than this can hardly be seen. */
const SOLID = 25;

/** Looks at the pixels of an image. Null if all of them can be seen. */
export function readMask(image: TextureSource, createCanvas: () => TextCanvas): Mask | null {
  const share = Math.min(1, LARGEST_MASK / Math.max(image.width, image.height));
  const [width, height] = [image.width, image.height].map((size) => Math.max(Math.round(size * share), 1)) as [number, number];
  const alpha = 'data' in image ? shrinkAlpha(image, width, height) : drawAlpha(image, width, height, createCanvas);
  if (alpha === null) return null;
  const isSolid = alpha.map((value) => (value >= SOLID ? 1 : 0));
  return isSolid.includes(0) ? { width, height, isSolid } : null;
}

function drawAlpha(image: ImageBitmap, width: number, height: number, createCanvas: () => TextCanvas): Uint8Array | null {
  const canvas = createCanvas();
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) return null;
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  return Uint8Array.from({ length: width * height }, (_, index) => data[index * 4 + 3]!);
}

/** The same for an image that is there as numbers: each pixel is the average of those that it stands for. */
function shrinkAlpha({ width: wide, height: high, data }: PixelSource, width: number, height: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  const edge = (index: number, from: number, to: number): number => Math.floor((index * from) / to);
  for (let y = 0; y < height; y++) {
    const [top, bottom] = [edge(y, high, height), edge(y + 1, high, height)];
    for (let x = 0; x < width; x++) {
      const [left, right] = [edge(x, wide, width), edge(x + 1, wide, width)];
      let sum = 0;
      for (let row = top; row < bottom; row++) for (let column = left; column < right; column++) sum += data[(row * wide + column) * 4 + 3]!;
      alpha[y * width + x] = Math.round(sum / ((bottom - top) * (right - left)));
    }
  }
  return alpha;
}

/** A part of an image as it is drawn: the unit square goes to `(x, y) + s * (a, b) + t * (c, d)`. */
interface Quad {
  readonly texture: Texture | null;
  readonly x: number;
  readonly y: number;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  /** Which part of the texture, 0 to 1. */
  readonly from: Corner;
  readonly to: Corner;
}

function* quadsOf(items: readonly Shown[]): Generator<Quad> {
  for (const item of items) {
    if ('mesh' in item) {
      const { texture, positions, uvs, vertexCount, isQuads } = item.mesh;
      if (!isQuads) continue;
      for (let i = 0; i < 2 * vertexCount; i += 8) {
        const [x, y] = [positions[i]!, positions[i + 1]!];
        yield {
          texture, x, y,
          a: positions[i + 2]! - x, b: positions[i + 3]! - y, c: positions[i + 6]! - x, d: positions[i + 7]! - y,
          from: [uvs[i]!, uvs[i + 1]!], to: [uvs[i + 4]!, uvs[i + 5]!],
        };
      }
    } else if ('anchorX' in item) {
      const { texture, width, height, anchorX, anchorY, flipX, flipY } = item;
      const { x, y, width: w, height: h } = item.frame ?? { x: 0, y: 0, width: texture.width, height: texture.height };
      const [left, right] = [x / texture.width, (x + w) / texture.width];
      const [top, bottom] = [y / texture.height, (y + h) / texture.height];
      yield {
        texture, x: -anchorX * width, y: -anchorY * height, a: width, b: 0, c: 0, d: height,
        from: [flipX ? right : left, flipY ? bottom : top], to: [flipX ? left : right, flipY ? top : bottom],
      };
    }
  }
}

/**
 * The areas where sprites and tiles have something to see, in meters. The items must not be turned, and
 * `maskOf` returns null for images that are solid everywhere.
 */
export function findAreas(items: readonly Shown[], maskOf: (texture: Texture) => Mask | null, mostPixels = MOST_PIXELS): Area[] {
  const quads = [...quadsOf(items)].map((quad) => {
    const { x, y, a, b, c, d, texture, from, to } = quad;
    const mask = texture && maskOf(texture);
    const { width, height } = mask ?? texture ?? { width: 1, height: 1 };
    const [across, down] = [Math.abs(to[0] - from[0]) * width, Math.abs(to[1] - from[1]) * height];
    const isTurned = Math.abs(b) > Math.abs(a);
    return {
      ...quad, mask,
      left: x + Math.min(a + c, 0), right: x + Math.max(a + c, 0), top: y + Math.min(b + d, 0), bottom: y + Math.max(b + d, 0),
      /** Pixels per meter in both directions of the world. */
      fineX: isTurned ? down / Math.abs(c) : across / Math.abs(a),
      fineY: isTurned ? across / Math.abs(b) : down / Math.abs(d),
    };
  }).filter(({ left, right, top, bottom }) => right > left && bottom > top);
  if (quads.length === 0) return [];
  const most = (list: readonly number[]): number => list.reduce((one, other) => Math.max(one, other));
  const [left, top] = [-most(quads.map((quad) => -quad.left)), -most(quads.map((quad) => -quad.top))];
  const [right, bottom] = [most(quads.map((quad) => quad.right)), most(quads.map((quad) => quad.bottom))];
  let [fineX, fineY] = [most(quads.map((quad) => quad.fineX)), most(quads.map((quad) => quad.fineY))];
  // In halves, so that the sides of tiles stay between pixels.
  while ((right - left) * fineX * (bottom - top) * fineY > mostPixels) [fineX, fineY] = [fineX / 2, fineY / 2];
  const width = Math.max(Math.round((right - left) * fineX), 1);
  const height = Math.max(Math.round((bottom - top) * fineY), 1);
  const isSolid = new Uint8Array(width * height);
  for (const { mask, x, y, a, b, c, d, from, to, ...quad } of quads) {
    const [start, end] = [Math.round((quad.left - left) * fineX), Math.round((quad.right - left) * fineX)];
    const [first, last] = [Math.round((quad.top - top) * fineY), Math.round((quad.bottom - top) * fineY)];
    const size = a * d - b * c;
    for (let row = first; row < last; row++) {
      if (mask === null) {
        isSolid.fill(1, row * width + start, row * width + end);
        continue;
      }
      for (let column = start; column < end; column++) {
        const dx = (column + 0.5) / fineX + left - x;
        const dy = (row + 0.5) / fineY + top - y;
        const u = from[0] + ((dx * d - dy * c) / size) * (to[0] - from[0]);
        const v = from[1] + ((dy * a - dx * b) / size) * (to[1] - from[1]);
        const pixel = Math.min(Math.floor(v * mask.height), mask.height - 1) * mask.width + Math.min(Math.floor(u * mask.width), mask.width - 1);
        if (mask.isSolid[pixel] === 1) isSolid[row * width + column] = 1;
      }
    }
  }
  const grain = most(quads.map((quad) => Math.max((quad.right - quad.left) * fineX, (quad.bottom - quad.top) * fineY)));
  const toMeters = (outline: Outline): Outline => outline.map(([x, y]) => [left + x / fineX, top + y / fineY]);
  return traceMask({ width, height, isSolid }, grain).map(({ outline, holes }) => ({ outline: toMeters(outline), holes: holes.map(toMeters) }));
}

/**
 * The areas of a mask, the largest first. `grain` is how large one picture in it is, in pixels: specks and
 * holes under a tenth of that are left out, and the lines may be off by a hundredth, or by one pixel.
 */
export function traceMask(mask: Mask, grain: number): Area[] {
  const least = (grain / 10) ** 2;
  const lines = linesAround(mask).filter(({ outline }) => Math.abs(signedArea(outline)) >= least);
  const holes = lines.filter(({ outline }) => signedArea(outline) < 0);
  const areas = lines.filter(({ outline }) => signedArea(outline) > 0)
    .map(({ outline }) => ({ outline, size: signedArea(outline), holes: [] as Outline[] }))
    .sort((one, other) => other.size - one.size);
  // A hole belongs to the smallest area around it, since there can be another area in a hole.
  for (const { outline, inside } of holes) areas.findLast((area) => contains(area.outline, inside))?.holes.push(outline);
  return areas.map((area) => simplify(area, Math.max(grain / 100, 1)));
}

/** Goes along the edges between pixels. `inside` is in the middle of a solid pixel next to the line. */
function linesAround({ width, height, isSolid }: Mask): { readonly outline: Corner[]; readonly inside: Corner }[] {
  // With a border, so that every pixel has neighbors.
  const across = width + 2;
  const grid = new Uint8Array(across * (height + 2));
  for (let y = 0; y < height; y++) grid.set(isSolid.subarray(y * width, (y + 1) * width), (y + 1) * across + 1);
  closeCorners(grid, across);

  const seen = new Uint8Array(grid.length);
  const lines: { readonly outline: Corner[]; readonly inside: Corner }[] = [];
  /** What is on the left and right of the next step from a corner, whose number is that of the pixel below right. */
  const STEPS = [[1, -across, 0], [across, 0, -1], [-1, -1, -across - 1], [-across, -across - 1, -across]] as const;
  for (let start = across; start < grid.length; start++) {
    if (grid[start] === 0 || grid[start - across] === 1 || seen[start] === 1) continue;
    const outline: Corner[] = [];
    let at = start;
    let way = 0;
    do {
      // Every line goes to the right somewhere, along the top of a pixel.
      if (way === 0) seen[at] = 1;
      at += STEPS[way]![0];
      const [, left, right] = STEPS[way]!;
      const turn = grid[at + right] === 0 ? 1 : grid[at + left] === 1 ? 3 : 0;
      if (turn !== 0) outline.push([(at % across) - 1, Math.floor(at / across) - 1]);
      way = (way + turn) % 4;
    } while (at !== start || way !== 0);
    lines.push({ outline, inside: [(start % across) - 0.5, Math.floor(start / across) - 0.5] });
  }
  return lines;
}

/** Where two pixels touch only at a corner, fills one beside them. A line would touch itself there. */
function closeCorners(grid: Uint8Array, across: number): void {
  let isDone = false;
  for (let round = 0; round < 8 && !isDone; round++) {
    isDone = true;
    for (let at = 0; at < grid.length - across - 1; at++) {
      const [first, right, below, last] = [grid[at]!, grid[at + 1]!, grid[at + across]!, grid[at + across + 1]!];
      if (first !== last || right !== below || first === right) continue;
      grid[first === 1 ? at + 1 : at] = 1;
      isDone = false;
    }
  }
}

function contains(outline: Outline, [x, y]: Corner): boolean {
  let isInside = false;
  outline.forEach(([ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length]!;
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) isInside = !isInside;
  });
  return isInside;
}

/** Leaves out corners that matter less than `slack` pixels. A line that would cross another one stays finer. */
function simplify({ outline, holes }: Area, slack: number): Area {
  const next = { outline: shorten(outline, slack), holes: holes.map((hole) => shorten(hole, slack)).filter(({ length }) => length > 2) };
  const all = [next.outline, ...next.holes];
  const isFine = next.outline.length > 2 && all.every((one, i) => crossingOf(one) === null && !all.slice(i + 1).some((other) => isCrossing(one, other)));
  if (isFine || slack === 0) return next;
  return simplify({ outline, holes }, slack > 0.3 ? slack / 2 : 0);
}

/** Douglas and Peucker's way, between the two corners that are farthest apart. */
function shorten(outline: Outline, slack: number): Outline {
  const farthest = (from: Corner): number => {
    let [best, most] = [0, -1];
    outline.forEach(([x, y], i) => {
      const distance = Math.hypot(x - from[0], y - from[1]);
      if (distance > most) [best, most] = [i, distance];
    });
    return best;
  };
  const first = farthest(outline[0]!);
  const ring = [...outline.slice(first), ...outline.slice(0, first)];
  const middle = (farthest(ring[0]!) - first + ring.length) % ring.length;
  ring.push(ring[0]!);
  const kept = new Set([0, middle]);
  const parts: [number, number][] = [[0, middle], [middle, ring.length - 1]];
  for (let part = parts.pop(); part !== undefined; part = parts.pop()) {
    const [from, to] = part;
    const [[ax, ay], [bx, by]] = [ring[from]!, ring[to]!];
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    let [best, most] = [0, slack];
    for (let i = from + 1; i < to; i++) {
      const [x, y] = ring[i]!;
      const along = length === 0 ? 0 : Math.min(Math.max(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length, 0), 1);
      const distance = Math.hypot(x - ax - along * (bx - ax), y - ay - along * (by - ay));
      if (distance > most) [best, most] = [i, distance];
    }
    if (best === 0) continue;
    kept.add(best);
    parts.push([from, best], [best, to]);
  }
  return [...kept].sort((one, other) => one - other).map((i) => ring[i]!);
}
