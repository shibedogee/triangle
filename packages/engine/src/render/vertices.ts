import type { FrameUvs } from './frameUvs.ts';
import { FARTHEST, NO_MAP, TURN_STEPS } from './lighting/module.ts';
import type { Mesh } from './types.ts';
import type { Placement } from './visibleItems.ts';

/** 32-bit words per vertex: position 2, UV 2, frame 4, color 1, texture 1. */
export const VERTEX_WORDS = 10;

/** Writes a sprite, which is the unit square before `place`. The color is 0xAABBGGRR, not premultiplied. */
export function writeSprite(
  floats: Float32Array,
  words: Uint32Array,
  at: number,
  place: Placement,
  uvs: FrameUvs,
  color: number,
  textureId: number,
): void {
  const { a, b, c, d, tx, ty } = place;
  const { left, top, right, bottom } = uvs;
  floats[at] = tx;
  floats[at + 1] = ty;
  floats[at + 2] = left;
  floats[at + 3] = top;
  floats[at + 10] = a + tx;
  floats[at + 11] = b + ty;
  floats[at + 12] = right;
  floats[at + 13] = top;
  floats[at + 20] = a + c + tx;
  floats[at + 21] = b + d + ty;
  floats[at + 22] = right;
  floats[at + 23] = bottom;
  floats[at + 30] = c + tx;
  floats[at + 31] = d + ty;
  floats[at + 32] = left;
  floats[at + 33] = bottom;
  for (let vertex = at; vertex < at + 4 * VERTEX_WORDS; vertex += VERTEX_WORDS) {
    floats[vertex + 4] = uvs.minU;
    floats[vertex + 5] = uvs.minV;
    floats[vertex + 6] = uvs.maxU;
    floats[vertex + 7] = uvs.maxV;
    words[vertex + 8] = color;
    words[vertex + 9] = textureId;
  }
}

/** Writes the corners of a mesh, and returns where the next one goes. */
export function writeMesh(
  floats: Float32Array,
  words: Uint32Array,
  at: number,
  { a, b, c, d, tx, ty }: Placement,
  { positions, uvs, clamps, colors, vertexCount }: Mesh,
  color: number,
  textureId: number,
): number {
  let word = at;
  for (let i = 0; i < vertexCount; i++) {
    const x = positions[2 * i]!;
    const y = positions[2 * i + 1]!;
    floats[word] = a * x + c * y + tx;
    floats[word + 1] = b * x + d * y + ty;
    floats[word + 2] = uvs[2 * i]!;
    floats[word + 3] = uvs[2 * i + 1]!;
    floats[word + 4] = clamps === null ? 0 : clamps[4 * i]!;
    floats[word + 5] = clamps === null ? 0 : clamps[4 * i + 1]!;
    floats[word + 6] = clamps === null ? 1 : clamps[4 * i + 2]!;
    floats[word + 7] = clamps === null ? 1 : clamps[4 * i + 3]!;
    words[word + 8] = colors === null ? color : multiplyColors(colors[i]!, color);
    words[word + 9] = textureId;
    word += VERTEX_WORDS;
  }
  return word;
}

/** Tells the shader of normal maps how each rectangle of a mesh is turned and mirrored. `ids` are as for `withMore`. */
export function turnQuads(floats: Float32Array, words: Uint32Array, at: number, { vertexCount }: Mesh, ids: number): void {
  const end = at + vertexCount * VERTEX_WORDS;
  for (let quad = at; quad < end; quad += 4 * VERTEX_WORDS) {
    const next = quad + VERTEX_WORDS;
    const last = quad + 3 * VERTEX_WORDS;
    const x = floats[quad]!;
    const y = floats[quad + 1]!;
    const turn = turnOf(floats[next]! - x, floats[next + 1]! - y, floats[last]! - x, floats[last + 1]! - y);
    for (let vertex = quad; vertex < quad + 4 * VERTEX_WORDS; vertex += VERTEX_WORDS) {
      words[vertex + 9] = withMore(ids, turn);
    }
  }
}

/** Both as 0xAABBGGRR. */
function multiplyColors(one: number, other: number): number {
  if (other === 0xffffffff) return one;
  let result = 0;
  for (let shift = 0; shift < 32; shift += 8) {
    const product = ((one >>> shift) & 0xff) * ((other >>> shift) & 0xff);
    result |= Math.round(product / 255) << shift;
  }
  return result >>> 0;
}

// The word for the textures of a corner, as the shaders in `lighting/module.ts` take it

/** `second` is the slot of the normal map, or `NO_MAP`. */
export const slotsWord = (slot: number, second: number = NO_MAP): number => slot | (second << 8);

/** `more` is from `turnOf` or `stepsOf`. */
export const withMore = (ids: number, more: number): number => (ids | (more << 16)) >>> 0;

/** The direction of the x axis in steps, and in the last bit whether the y axis is mirrored. */
export function turnOf(a: number, b: number, c: number, d: number): number {
  const steps = Math.round((Math.atan2(b, a) / (2 * Math.PI)) * TURN_STEPS) & (TURN_STEPS - 1);
  return (steps << 1) | (a * d - b * c < 0 ? 1 : 0);
}

/** From nothing to infinite, see `FARTHEST`. */
export function stepsOf(distance: number | null): number {
  if (distance === null) return 0;
  const part = distance === Infinity ? 1 : Math.max(distance, 0) / (Math.max(distance, 0) + 1);
  return 1 + Math.round(part * (FARTHEST - 1));
}
