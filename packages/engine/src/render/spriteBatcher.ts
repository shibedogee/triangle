import {
  Batcher,
  BindGroup,
  Buffer,
  BufferUsage,
  ExtensionType,
  Geometry,
  Texture as PixiTexture,
  type BatchableElement,
  type IndexBufferArray,
  type InstructionSet,
  type Matrix,
  type Shader,
} from 'pixi.js';
import type { FrameUvs } from './frameUvs.ts';
import { createSpriteShader } from './spriteShader.ts';
import type { Mesh } from './types.ts';

export const SPRITE_BATCHER = 'triangleSprite';

/** Something to draw as the batcher takes it, put in place by `transform`. */
export interface DrawElement extends BatchableElement {
  transform: Matrix;
  /** 0xAABBGGRR, not premultiplied. */
  color: number;
  /** For a sprite, which is the unit square before the transform. */
  uvs: FrameUvs;
  /** For a mesh. Then `packAsQuad` is false. */
  mesh: Mesh | null;
  /** The rest is only for `PairBatcher`: what it draws with, … */
  program: PairProgram | null;
  /** … a second texture, … */
  other: PixiTexture | null;
  /** … and how far a light is in front of the picture. See `LightItem`. */
  distance: number | null;
}

/** A shader that reads two textures for each element. */
export interface PairProgram {
  readonly shader: Shader;
  /** How many textures it can have at a time. */
  readonly slots: number;
  /** What it needs to know besides: how far the element is turned, or its `distance`. */
  readonly needs: 'turn' | 'distance';
}

/** 32-bit words per vertex: position 2, UV 2, frame 4, color 1, texture 1. */
export const VERTEX_WORDS = 10;

/** Shared by all renderers, like the shader of PixiJS's own batcher. */
const shaders = new Map<number, Shader>();

function getShader(maxTextures: number): Shader {
  let shader = shaders.get(maxTextures);
  if (shader === undefined) {
    shader = createSpriteShader(maxTextures);
    shaders.set(maxTextures, shader);
  }
  return shader;
}

/** Writes the vertices of sprites and meshes. PixiJS's `Batcher` does the rest. */
export abstract class DrawBatcher extends Batcher {
  protected readonly vertexSize = VERTEX_WORDS;
  readonly geometry = createGeometry();
  readonly #bindGroups: BindGroup[] = [];

  /**
   * Says how WebGPU gets the textures of the batches from `first` on, in so many slots. Left to
   * itself, PixiJS makes a new bind group for every combination of textures that it meets and keeps
   * it for good, which adds up when sprites come in and out of view.
   */
  protected bindTextures(first: number, slots: number): void {
    for (let i = first; i < this.batchIndex; i++) {
      const batch = this.batches[i]!;
      const bindGroup = (this.#bindGroups[i] ??= new BindGroup());
      const { textures, count } = batch.textures;
      for (let slot = 0; slot < slots; slot++) {
        const source = slot < count ? textures[slot]! : PixiTexture.EMPTY.source;
        bindGroup.setResource(source, 2 * slot);
        bindGroup.setResource(source.style, 2 * slot + 1);
      }
      batch.bindGroup = bindGroup;
    }
  }

  /**
   * Writes a mesh. It can have fewer corners than the element has room for. The rest are put on one
   * point, which draws nothing.
   */
  packAttributes(
    element: BatchableElement,
    floats: Float32Array,
    words: Uint32Array,
    at: number,
    textureId: number,
  ): void {
    const { transform, color, mesh, attributeSize } = element as DrawElement;
    const { a, b, c, d, tx, ty } = transform;
    const { positions, uvs, clamps, colors, vertexCount } = mesh!;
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
    floats.fill(0, word, at + attributeSize * VERTEX_WORDS);
  }

  override packIndex(element: BatchableElement, indices: IndexBufferArray, at: number, first: number): void {
    const { mesh, indexSize } = element as DrawElement;
    if (mesh!.isQuads) {
      for (let quad = 0; quad < indexSize / 6; quad++) this.packQuadIndex(indices, at + 6 * quad, first + 4 * quad);
      return;
    }
    const own = mesh!.indices;
    for (let i = 0; i < indexSize; i++) indices[at + i] = first + own[i]!;
  }

  packQuadAttributes(
    element: BatchableElement,
    floats: Float32Array,
    words: Uint32Array,
    at: number,
    textureId: number,
  ): void {
    const { transform, uvs, color } = element as DrawElement;
    const { a, b, c, d, tx, ty } = transform;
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
}

/** Draws pictures, with `spriteShader.ts`. */
export class SpriteBatcher extends DrawBatcher {
  /** The most elements of a batch. PixiJS makes the batchers, so each renderer says here what it wants before it draws. */
  static most = Infinity;
  static readonly extension = {
    type: [ExtensionType.Batcher],
    name: SPRITE_BATCHER,
  } as const;

  readonly name = SPRITE_BATCHER;
  readonly shader: Shader;

  constructor(options: { maxTextures: number }) {
    super(options);
    this.shader = getShader(options.maxTextures);
  }

  override break(instructions: InstructionSet): void {
    const first = this.batchIndex;
    const end = this.elementSize;
    do {
      this.elementSize = Math.min(this.elementStart + SpriteBatcher.most, end);
      super.break(instructions);
    } while (this.elementSize < end);
    this.bindTextures(first, this.maxTextures);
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

function createGeometry(): Geometry {
  const vertices = new Buffer({
    data: new Float32Array(1),
    label: 'sprite-vertices',
    usage: BufferUsage.VERTEX | BufferUsage.COPY_DST,
    shrinkToFit: false,
  });
  const indexBuffer = new Buffer({
    data: new Uint32Array(1),
    label: 'sprite-indices',
    usage: BufferUsage.INDEX | BufferUsage.COPY_DST,
    shrinkToFit: false,
  });
  const attribute = (
    format: 'float32x2' | 'float32x4' | 'unorm8x4' | 'uint16x2',
    word: number,
  ) => ({
    buffer: vertices,
    format,
    stride: VERTEX_WORDS * 4,
    offset: word * 4,
  });
  return new Geometry({
    attributes: {
      aPosition: attribute('float32x2', 0),
      aUV: attribute('float32x2', 2),
      aFrame: attribute('float32x4', 4),
      aColor: attribute('unorm8x4', 8),
      aTextureId: attribute('uint16x2', 9),
    },
    indexBuffer,
  });
}
