import { Container, Matrix } from 'pixi.js';
import { DepthSorter } from './depthSorter.ts';
import { DrawNode } from './drawNode.ts';
import type { ParticleNode } from './particles/particleNode.ts';
import type { PairProgram } from './spriteBatcher.ts';
import type { SpriteTexture } from './spriteTexture.ts';
import type { CameraView, LightItem, MeshDraw, ParticlesDraw, SpriteDraw } from './types.ts';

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

/** Numbers per item in `#matrices`. */
const MATRIX_SIZE = 6;

export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/** A rectangle of whole pixels. */
export interface PixelArea extends PixelSize {
  readonly x: number;
  readonly y: number;
}

/** A sprite or a mesh. Groups have become sprites when they get here. */
export type FlatDraw = SpriteDraw | MeshDraw | ParticlesDraw;

/**
 * Keeps a PixiJS scene equal to a list of sprites, meshes and fields of particles.
 *
 * It has one node per visible item, in drawing order: the first node always shows what is drawn
 * first. So nodes never change places, and a node that shows the same as in the last frame costs
 * PixiJS nothing.
 */
export class DrawScene {
  readonly container = new Container<DrawNode | ParticleNode>({ isRenderGroup: true });
  /** World, relative to the origin of the scene, to pixels. */
  readonly view = new Matrix();
  readonly #textures: ReadonlySet<unknown>;
  /** What a mesh without a texture gets. */
  readonly #white: SpriteTexture;
  readonly #program: PairProgram | null;
  readonly #makeParticles: () => ParticleNode;
  /** The nodes in the container, and after them spare ones. */
  readonly #nodes: (DrawNode | ParticleNode)[] = [];
  /** Spare ones for particles, and for the rest. */
  readonly #spare: { readonly particles: ParticleNode[]; readonly draws: DrawNode[] } = { particles: [], draws: [] };
  readonly #sorter = new DepthSorter();
  /** The matrix of each visible item, in the order given. */
  #matrices = new Float64Array(0);
  /** Its index in the list. */
  #sources = new Uint32Array(0);

  /**
   * `textures` are the ones that sprites and meshes may use. Without a program, they are drawn as
   * pictures and their normal maps don't matter.
   */
  constructor(
    textures: ReadonlySet<unknown>,
    white: SpriteTexture,
    makeParticles: () => ParticleNode,
    program: PairProgram | null = null,
  ) {
    this.#makeParticles = makeParticles;
    this.#textures = textures;
    this.#white = white;
    this.#program = program;
  }

  /** Sprites, meshes and fields of particles that are in the scene now. */
  get count(): number {
    return this.container.children.length;
  }

  /** How many draw calls PixiJS has planned for the scene, once it has drawn it. */
  get drawCalls(): number {
    const { instructions, instructionSize } = this.container.renderGroup.instructionSet;
    let count = 0;
    for (let i = 0; i < instructionSize; i++) {
      const instruction = instructions[i]!;
      if (instruction.renderPipeId === 'batch') count++;
      else if ('parts' in instruction) count += (instruction as unknown as ParticleNode).parts.length;
    }
    return count;
  }

  /**
   * `canvas` is the size of what the camera sees, in pixels, and `area` the part of it to draw. The
   * area can also be next to it.
   */
  update(
    items: readonly FlatDraw[],
    camera: CameraView,
    canvas: PixelSize,
    area: PixelArea = { x: 0, y: 0, width: canvas.width, height: canvas.height },
  ): void {
    this.#reserve(items.length);
    const originX = Math.round(camera.x / ORIGIN_STEP) * ORIGIN_STEP;
    const originY = Math.round(camera.y / ORIGIN_STEP) * ORIGIN_STEP;
    this.#updateView(camera, canvas, originX, originY);
    this.view.translate(-area.x, -area.y);

    const count = this.#findVisible(items, camera, canvas, area, originX, originY);
    this.#setNodeCount(count);
    const order = this.#sorter.sort(count);
    const matrices = this.#matrices;
    for (let i = 0; i < count; i++) {
      const slot = order[i]!;
      const item = items[this.#sources[slot]!]!;
      const at = slot * MATRIX_SIZE;
      if ('field' in item) {
        // Light falls on them evenly, so on a surface they only cover what is behind them.
        this.#particlesAt(i).show(item, matrices, at, this.#program !== null);
        continue;
      }
      const node = this.#drawAt(i);
      const blend = item.blend ?? 'normal';
      const other = this.#program === null ? null : this.#otherOf(item);
      if ('mesh' in item) node.showMesh(item.mesh, (item.mesh.texture ?? this.#white) as SpriteTexture, blend, other);
      else node.showSprite(item.texture as SpriteTexture, item.frame, blend, other);
      node.place(
        matrices[at]!,
        matrices[at + 1]!,
        matrices[at + 2]!,
        matrices[at + 3]!,
        matrices[at + 4]!,
        matrices[at + 5]!,
        packColor(item.tint, item.alpha),
        this.#program === null ? null : ((item as LightItem).distance ?? null),
      );
    }
  }

  #particlesAt(index: number): ParticleNode {
    const node = this.#nodes[index]!;
    return 'parts' in node ? node : this.#exchange(index, this.#spare.particles.pop() ?? this.#makeParticles());
  }

  #drawAt(index: number): DrawNode {
    const node = this.#nodes[index]!;
    return 'element' in node ? node : this.#exchange(index, this.#spare.draws.pop() ?? new DrawNode(this.#program));
  }

  /** Puts another kind of node in the place of one, which happens when items come and go before it. */
  #exchange<Node extends DrawNode | ParticleNode>(index: number, node: Node): Node {
    const old = this.#nodes[index]!;
    this.container.removeChildAt(index);
    this.container.addChildAt(node, index);
    this.#nodes[index] = node;
    if ('parts' in old) this.#spare.particles.push(old);
    else this.#spare.draws.push(old);
    return node;
  }

  #otherOf({ normalMap }: FlatDraw): SpriteTexture | null {
    const other = (normalMap ?? null) as SpriteTexture | null;
    if (other === null || other.destroyed) return null;
    if (!this.#textures.has(other)) throw new Error('A normal map was made by another renderer.');
    return other;
  }

  /** Makes PixiJS forget the textures that it drew last. Needed when one of them is destroyed. */
  dropBatches(): void {
    this.container.renderGroup.structureDidChange = true;
  }

  destroy(): void {
    const { particles, draws } = this.#spare;
    for (const node of [...this.#nodes.splice(0), ...particles.splice(0), ...draws.splice(0)]) node.destroy();
    this.container.destroy();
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
   * Writes matrix, depth and source of every item that can be seen, and returns how many.
   *
   * Compares the box around an item with the box around the area, so with a turned camera some items
   * just outside of it stay in.
   */
  #findVisible(
    items: readonly FlatDraw[],
    camera: CameraView,
    canvas: PixelSize,
    area: PixelArea,
    originX: number,
    originY: number,
  ): number {
    const cos = Math.cos(camera.rotation);
    const sin = Math.sin(camera.rotation);
    const meterX = camera.width / canvas.width;
    const meterY = camera.height / canvas.height;
    const nudgeX = -NEAREST_NUDGE * (cos * meterX - sin * meterY);
    const nudgeY = -NEAREST_NUDGE * (sin * meterX + cos * meterY);
    // The middle of the area as seen from the camera, in meters, and half its size.
    const right = (area.x + area.width / 2 - canvas.width / 2) * meterX;
    const down = (area.y + area.height / 2 - canvas.height / 2) * meterY;
    const across = (area.width * meterX) / 2;
    const along = (area.height * meterY) / 2;
    const middleX = camera.x - originX + cos * right - sin * down;
    const middleY = camera.y - originY + sin * right + cos * down;
    const halfWidth = Math.abs(cos) * across + Math.abs(sin) * along;
    const halfHeight = Math.abs(sin) * across + Math.abs(cos) * along;
    const viewLeft = middleX - halfWidth;
    const viewRight = middleX + halfWidth;
    const viewTop = middleY - halfHeight;
    const viewBottom = middleY + halfHeight;

    const matrices = this.#matrices;
    const sources = this.#sources;
    const depths = this.#sorter.depths;
    let count = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      if (!(item.alpha > 0)) continue;
      const shape = 'mesh' in item ? item.mesh : 'field' in item ? item.field : null;
      const texture = (shape === null ? (item as SpriteDraw).texture : (shape.texture ?? this.#white)) as SpriteTexture;
      if (texture.destroyed) continue;
      if (!this.#textures.has(texture)) {
        throw new Error('A sprite uses a texture that was made by another renderer.');
      }

      let { a, b, c, d } = item;
      let tx = item.tx - originX;
      let ty = item.ty - originY;
      // The box around it before the matrix, which for a sprite is the unit square.
      let minX = 0;
      let minY = 0;
      let maxX = 1;
      let maxY = 1;
      if (shape !== null) {
        ({ minX, minY, maxX, maxY } = shape);
      } else {
        // From the unit square to the rectangle of the sprite, and from there to the world.
        const { width, height, anchorX, anchorY, flipX, flipY } = item as SpriteDraw;
        const x = (flipX ? 1 - anchorX : -anchorX) * width;
        const y = (flipY ? 1 - anchorY : -anchorY) * height;
        tx = a * x + c * y + tx;
        ty = b * x + d * y + ty;
        a *= flipX ? -width : width;
        b *= flipX ? -width : width;
        c *= flipY ? -height : height;
        d *= flipY ? -height : height;
      }
      if (texture.filter === 'nearest') {
        tx += nudgeX;
        ty += nudgeY;
      }

      // Written so that an item with NaN in it is dropped.
      const visible =
        tx + Math.max(a * minX, a * maxX) + Math.max(c * minY, c * maxY) > viewLeft &&
        tx + Math.min(a * minX, a * maxX) + Math.min(c * minY, c * maxY) < viewRight &&
        ty + Math.max(b * minX, b * maxX) + Math.max(d * minY, d * maxY) > viewTop &&
        ty + Math.min(b * minX, b * maxX) + Math.min(d * minY, d * maxY) < viewBottom;
      if (!visible) continue;

      const at = count * MATRIX_SIZE;
      matrices[at] = a;
      matrices[at + 1] = b;
      matrices[at + 2] = c;
      matrices[at + 3] = d;
      matrices[at + 4] = tx;
      matrices[at + 5] = ty;
      sources[count] = i;
      depths[count] = item.z;
      count++;
    }
    return count;
  }

  #setNodeCount(count: number): void {
    const { container } = this;
    const nodes = this.#nodes;
    const current = container.children.length;
    for (let i = current; i < count; i++) {
      container.addChild((nodes[i] ??= new DrawNode(this.#program)));
    }
    if (current > count) container.removeChildren(count);
    // Spare nodes save time when the number goes up and down, but not without a limit.
    if (nodes.length > 2 * count + 64) for (const node of nodes.splice(count)) node.destroy();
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
