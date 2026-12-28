import { DepthSorter } from './depthSorter.ts';
import { INSTANCE_WORDS } from './instanceLayout.ts';
import type { SpriteTexture } from './spriteTexture.ts';
import type { CameraView, SpriteDraw } from './types.ts';

/**
 * How far a sprite with the `nearest` filter is moved up and left, in pixels.
 *
 * The edges of such a sprite, and of its texels, often fall exactly on the centers of screen
 * pixels: an image of 33 pixels in the middle of a canvas of 720 does. WebGPU and WebGL2 then
 * choose different rows, and rounding picks the texels, so one column can show twice and another
 * not at all. Moved a bit, both draw every texel once. Every GPU can tell a sixteenth of a pixel
 * apart, and `nearest` hides it. With `linear` it would blur an image drawn 1:1.
 */
const NEAREST_NUDGE = 1 / 16;

export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/** Sprites that follow each other in drawing order and share a texture: one draw call. */
export interface SpriteBatch<Handle> {
  texture: SpriteTexture<Handle>;
  first: number;
  count: number;
}

/** Records of the visible sprites, see `instanceLayout.ts`, and where each one came from. */
class InstanceBuffer {
  readonly floats: Float32Array<ArrayBuffer>;
  /** The same memory as `floats`. */
  readonly words: Uint32Array<ArrayBuffer>;
  /** Index of each record's sprite in the list given to `build`. */
  readonly sources: Uint32Array<ArrayBuffer>;

  constructor(capacity: number) {
    this.floats = new Float32Array(capacity * INSTANCE_WORDS);
    this.words = new Uint32Array(this.floats.buffer);
    this.sources = new Uint32Array(capacity);
  }
}

/**
 * Turns a list of sprites into what the GPU draws: drops the ones that can't be seen, puts the
 * rest in drawing order and groups them by texture. All memory is reused from frame to frame.
 */
export class SpriteBatcher<Handle> {
  /** Sprites that are left. */
  spriteCount = 0;
  /** Only the first `batchCount` entries belong to this frame. */
  readonly batches: SpriteBatch<Handle>[] = [];
  batchCount = 0;
  #front = new InstanceBuffer(0);
  #back = new InstanceBuffer(0);
  readonly #sorter = new DepthSorter();

  /** `spriteCount` records in drawing order. */
  get instances(): Float32Array<ArrayBuffer> {
    return this.#front.floats;
  }

  /** `canvas` is the size of the picture in pixels. */
  build(sprites: readonly SpriteDraw[], camera: CameraView, canvas: PixelSize): void {
    this.#reserve(sprites.length);
    const inOrder = this.#writeVisible(sprites, camera, canvas);
    if (!inOrder) this.#sortByDepth();
    this.#findBatches(sprites);
  }

  #reserve(spriteCount: number): void {
    const current = this.#front.sources.length;
    if (spriteCount <= current) return;
    const capacity = Math.max(spriteCount, current * 2);
    this.#front = new InstanceBuffer(capacity);
    this.#back = new InstanceBuffer(capacity);
    this.#sorter.reserve(capacity);
  }

  /** Writes a record for every sprite that can be seen. Returns whether they are sorted by z. */
  #writeVisible(sprites: readonly SpriteDraw[], camera: CameraView, canvas: PixelSize): boolean {
    const { floats, words, sources } = this.#front;
    const depths = this.#sorter.depths;

    // World to clip space, where the view is 2 wide and 2 high and y points up. The camera turns
    // clockwise, so the world turns the other way.
    const cos = Math.cos(camera.rotation);
    const sin = Math.sin(camera.rotation);
    const xFromX = (2 / camera.width) * cos;
    const xFromY = (2 / camera.width) * sin;
    const yFromX = (2 / camera.height) * sin;
    const yFromY = (-2 / camera.height) * cos;
    const nudgeX = (-2 * NEAREST_NUDGE) / canvas.width;
    const nudgeY = (2 * NEAREST_NUDGE) / canvas.height;

    let count = 0;
    let previousZ = -Infinity;
    let inOrder = true;
    for (let i = 0; i < sprites.length; i++) {
      const sprite = sprites[i]!;
      const texture = sprite.texture as SpriteTexture<Handle>;
      const alpha = sprite.alpha;
      if (!(alpha > 0) || texture.destroyed) continue;

      const { a, b, c, d, width, height, anchorX, anchorY } = sprite;
      const rightX = (xFromX * a + xFromY * b) * width;
      const rightY = (yFromX * a + yFromY * b) * width;
      const downX = (xFromX * c + xFromY * d) * height;
      const downY = (yFromX * c + yFromY * d) * height;
      const x = sprite.tx - camera.x;
      const y = sprite.ty - camera.y;
      let cornerX = xFromX * x + xFromY * y - anchorX * rightX - anchorY * downX;
      let cornerY = yFromX * x + yFromY * y - anchorX * rightY - anchorY * downY;
      if (texture.filter === 'nearest') {
        cornerX += nudgeX;
        cornerY += nudgeY;
      }

      // Compares the box around the sprite with the view, so a rotated sprite just past a corner
      // of the view can stay in. Written so that a sprite with NaN in it is dropped.
      const visible =
        cornerX + Math.max(rightX, 0) + Math.max(downX, 0) > -1 &&
        cornerX + Math.min(rightX, 0) + Math.min(downX, 0) < 1 &&
        cornerY + Math.max(rightY, 0) + Math.max(downY, 0) > -1 &&
        cornerY + Math.min(rightY, 0) + Math.min(downY, 0) < 1;
      if (!visible) continue;

      const frame = sprite.frame;
      const left = frame === null ? 0 : frame.x;
      const top = frame === null ? 0 : frame.y;
      const right = frame === null ? texture.width : left + frame.width;
      const bottom = frame === null ? texture.height : top + frame.height;
      const { flipX, flipY, tint, z } = sprite;

      const at = count * INSTANCE_WORDS;
      floats[at] = rightX;
      floats[at + 1] = rightY;
      floats[at + 2] = downX;
      floats[at + 3] = downY;
      floats[at + 4] = cornerX;
      floats[at + 5] = cornerY;
      floats[at + 6] = flipX ? right : left;
      floats[at + 7] = flipY ? bottom : top;
      floats[at + 8] = flipX ? left : right;
      floats[at + 9] = flipY ? top : bottom;
      // 0xRRGGBB to the bytes R, G, B, 0.
      words[at + 10] = ((tint >> 16) & 0xff) | (tint & 0xff00) | ((tint & 0xff) << 16);
      floats[at + 11] = Math.min(alpha, 1);

      sources[count] = i;
      depths[count] = z;
      if (z < previousZ) inOrder = false;
      previousZ = z;
      count++;
    }
    this.spriteCount = count;
    return inOrder;
  }

  #sortByDepth(): void {
    const count = this.spriteCount;
    const { words: fromWords, sources: fromSources } = this.#front;
    const { words: toWords, sources: toSources } = this.#back;
    const order = this.#sorter.sort(count);
    for (let i = 0; i < count; i++) {
      const index = order[i]!;
      toSources[i] = fromSources[index]!;
      // Copied as integers: a tint read as a float can be a NaN, and those may change on the way.
      const from = index * INSTANCE_WORDS;
      const to = i * INSTANCE_WORDS;
      for (let word = 0; word < INSTANCE_WORDS; word++) {
        toWords[to + word] = fromWords[from + word]!;
      }
    }
    const swap = this.#front;
    this.#front = this.#back;
    this.#back = swap;
  }

  #findBatches(sprites: readonly SpriteDraw[]): void {
    const sources = this.#front.sources;
    let batch: SpriteBatch<Handle> | null = null;
    this.batchCount = 0;
    for (let i = 0; i < this.spriteCount; i++) {
      const texture = sprites[sources[i]!]!.texture as SpriteTexture<Handle>;
      if (batch === null || batch.texture !== texture) {
        batch = this.#startBatch(texture, i);
      }
      batch.count++;
    }
  }

  #startBatch(texture: SpriteTexture<Handle>, first: number): SpriteBatch<Handle> {
    let batch = this.batches[this.batchCount];
    if (batch === undefined) {
      batch = { texture, first, count: 0 };
      this.batches.push(batch);
    } else {
      batch.texture = texture;
      batch.first = first;
      batch.count = 0;
    }
    this.batchCount++;
    return batch;
  }
}
