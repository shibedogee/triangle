import { Container, Matrix } from 'pixi.js';
import { DepthSorter } from './depthSorter.ts';
import { SpriteNode } from './spriteNode.ts';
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

/**
 * The GPU works with 32-bit numbers, which are too coarse far away from zero. So the scene is kept
 * around a point near the camera. That point moves in steps of this many meters, because each
 * step moves every sprite.
 */
const ORIGIN_STEP = 1024;

/** Numbers per sprite in `#matrices`. */
const MATRIX_SIZE = 6;

export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Keeps a PixiJS scene equal to a list of sprites.
 *
 * It has one node per visible sprite, in drawing order: the first node always shows the sprite that
 * is drawn first. So nodes never change places, and a node that shows the same as in the last frame
 * costs PixiJS nothing.
 */
export class SpriteScene {
  readonly container = new Container<SpriteNode>({ isRenderGroup: true });
  /** World, relative to the origin of the scene, to pixels. */
  readonly view = new Matrix();
  readonly #textures: ReadonlySet<unknown>;
  /** The nodes in the container, and after them spare ones. */
  readonly #nodes: SpriteNode[] = [];
  readonly #sorter = new DepthSorter();
  /** The matrix of each visible sprite, in the order given. */
  #matrices = new Float64Array(0);
  /** Its index in the list. */
  #sources = new Uint32Array(0);

  /** `textures` are the ones that sprites may use. */
  constructor(textures: ReadonlySet<unknown>) {
    this.#textures = textures;
  }

  /** Sprites that are in the scene now. */
  get spriteCount(): number {
    return this.container.children.length;
  }

  /** How many draw calls PixiJS has planned for the scene, once it has drawn it. */
  get drawCalls(): number {
    const { instructions, instructionSize } = this.container.renderGroup.instructionSet;
    let count = 0;
    for (let i = 0; i < instructionSize; i++) {
      if (instructions[i]!.renderPipeId === 'batch') count++;
    }
    return count;
  }

  /** `canvas` is the size of the picture in pixels. */
  update(sprites: readonly SpriteDraw[], camera: CameraView, canvas: PixelSize): void {
    this.#reserve(sprites.length);
    const originX = Math.round(camera.x / ORIGIN_STEP) * ORIGIN_STEP;
    const originY = Math.round(camera.y / ORIGIN_STEP) * ORIGIN_STEP;
    this.#updateView(camera, canvas, originX, originY);

    const count = this.#findVisible(sprites, camera, canvas, originX, originY);
    this.#setNodeCount(count);
    const order = this.#sorter.sort(count);
    const matrices = this.#matrices;
    for (let i = 0; i < count; i++) {
      const slot = order[i]!;
      const sprite = sprites[this.#sources[slot]!]!;
      const node = this.#nodes[i]!;
      const at = slot * MATRIX_SIZE;
      node.show(sprite.texture as SpriteTexture, sprite.frame);
      node.place(
        matrices[at]!,
        matrices[at + 1]!,
        matrices[at + 2]!,
        matrices[at + 3]!,
        matrices[at + 4]!,
        matrices[at + 5]!,
        packColor(sprite.tint, sprite.alpha),
      );
    }
  }

  /** Makes PixiJS forget the textures that it drew last. Needed when one of them is destroyed. */
  dropBatches(): void {
    this.container.renderGroup.structureDidChange = true;
  }

  destroy(): void {
    this.container.destroy({ children: true });
    this.#nodes.length = 0;
  }

  #updateView(camera: CameraView, canvas: PixelSize, originX: number, originY: number): void {
    // The camera turns clockwise, so the world turns the other way.
    const cos = Math.cos(camera.rotation);
    const sin = Math.sin(camera.rotation);
    const scaleX = canvas.width / camera.width;
    const scaleY = canvas.height / camera.height;
    this.view
      .set(cos * scaleX, -sin * scaleY, sin * scaleX, cos * scaleY, 0, 0)
      .translate(canvas.width / 2, canvas.height / 2);
    const x = camera.x - originX;
    const y = camera.y - originY;
    this.view.tx -= this.view.a * x + this.view.c * y;
    this.view.ty -= this.view.b * x + this.view.d * y;
  }

  /**
   * Writes matrix, depth and source of every sprite that can be seen, and returns how many.
   *
   * Compares the box around a sprite with the box around the view, so with a turned camera some
   * sprites just outside of the view stay in.
   */
  #findVisible(
    sprites: readonly SpriteDraw[],
    camera: CameraView,
    canvas: PixelSize,
    originX: number,
    originY: number,
  ): number {
    const cos = Math.cos(camera.rotation);
    const sin = Math.sin(camera.rotation);
    const nudgeRight = (-NEAREST_NUDGE * camera.width) / canvas.width;
    const nudgeDown = (-NEAREST_NUDGE * camera.height) / canvas.height;
    const nudgeX = cos * nudgeRight - sin * nudgeDown;
    const nudgeY = sin * nudgeRight + cos * nudgeDown;
    const halfWidth = (Math.abs(cos) * camera.width + Math.abs(sin) * camera.height) / 2;
    const halfHeight = (Math.abs(sin) * camera.width + Math.abs(cos) * camera.height) / 2;
    const viewLeft = camera.x - originX - halfWidth;
    const viewRight = camera.x - originX + halfWidth;
    const viewTop = camera.y - originY - halfHeight;
    const viewBottom = camera.y - originY + halfHeight;

    const matrices = this.#matrices;
    const sources = this.#sources;
    const depths = this.#sorter.depths;
    let count = 0;
    for (let i = 0; i < sprites.length; i++) {
      const sprite = sprites[i]!;
      const texture = sprite.texture as SpriteTexture;
      if (!(sprite.alpha > 0) || texture.destroyed) continue;
      if (!this.#textures.has(texture)) {
        throw new Error('A sprite uses a texture that was made by another renderer.');
      }

      // From the unit square to the rectangle of the sprite, and from there to the world.
      const { width, height, anchorX, anchorY, flipX, flipY } = sprite;
      const scaleX = flipX ? -width : width;
      const scaleY = flipY ? -height : height;
      const x = (flipX ? 1 - anchorX : -anchorX) * width;
      const y = (flipY ? 1 - anchorY : -anchorY) * height;
      const a = sprite.a * scaleX;
      const b = sprite.b * scaleX;
      const c = sprite.c * scaleY;
      const d = sprite.d * scaleY;
      let tx = sprite.a * x + sprite.c * y + (sprite.tx - originX);
      let ty = sprite.b * x + sprite.d * y + (sprite.ty - originY);
      if (texture.filter === 'nearest') {
        tx += nudgeX;
        ty += nudgeY;
      }

      // Written so that a sprite with NaN in it is dropped.
      const visible =
        tx + Math.max(a, 0) + Math.max(c, 0) > viewLeft &&
        tx + Math.min(a, 0) + Math.min(c, 0) < viewRight &&
        ty + Math.max(b, 0) + Math.max(d, 0) > viewTop &&
        ty + Math.min(b, 0) + Math.min(d, 0) < viewBottom;
      if (!visible) continue;

      const at = count * MATRIX_SIZE;
      matrices[at] = a;
      matrices[at + 1] = b;
      matrices[at + 2] = c;
      matrices[at + 3] = d;
      matrices[at + 4] = tx;
      matrices[at + 5] = ty;
      sources[count] = i;
      depths[count] = sprite.z;
      count++;
    }
    return count;
  }

  #setNodeCount(count: number): void {
    const { container } = this;
    const nodes = this.#nodes;
    const current = container.children.length;
    for (let i = current; i < count; i++) {
      container.addChild((nodes[i] ??= new SpriteNode()));
    }
    if (current > count) container.removeChildren(count);
    // Spare nodes save time when the number goes up and down, but not without a limit.
    if (nodes.length > 2 * count + 64) nodes.length = count;
  }

  #reserve(count: number): void {
    if (count <= this.#sources.length) return;
    const capacity = Math.max(count, this.#sources.length * 2);
    this.#matrices = new Float64Array(capacity * MATRIX_SIZE);
    this.#sources = new Uint32Array(capacity);
    this.#sorter.reserve(capacity);
  }
}

/** 0xRRGGBB and 0 to 1, to the bytes R, G, B, A in memory. */
function packColor(tint: number, alpha: number): number {
  const red = (tint >> 16) & 0xff;
  const blue = tint & 0xff;
  const opacity = Math.round(Math.min(alpha, 1) * 255);
  return ((opacity << 24) | (blue << 16) | (tint & 0xff00) | red) >>> 0;
}
