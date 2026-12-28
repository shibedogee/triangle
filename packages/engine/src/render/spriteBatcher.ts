import {
  Batcher,
  BindGroup,
  Buffer,
  BufferUsage,
  ExtensionType,
  Geometry,
  Texture as PixiTexture,
  type Batch,
  type DefaultBatchableQuadElement,
  type InstructionSet,
  type Shader,
} from 'pixi.js';
import type { FrameUvs } from './frameUvs.ts';
import { createSpriteShader } from './spriteShader.ts';

export const SPRITE_BATCHER = 'triangleSprite';

/** A sprite as the batcher takes it: the unit square, put in place by `transform`. */
export interface SpriteElement extends DefaultBatchableQuadElement {
  uvs: FrameUvs;
}

/** 32-bit words per vertex: position 2, UV 2, frame 4, color 1, texture 1. */
const VERTEX_WORDS = 10;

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

/** Writes the vertices of sprites for `spriteShader.ts`. PixiJS's `Batcher` does the rest. */
export class SpriteBatcher extends Batcher {
  static readonly extension = {
    type: [ExtensionType.Batcher],
    name: SPRITE_BATCHER,
  } as const;

  readonly name = SPRITE_BATCHER;
  protected readonly vertexSize = VERTEX_WORDS;
  readonly geometry = createGeometry();
  readonly shader: Shader;
  readonly #bindGroups: BindGroup[] = [];

  constructor(options: { maxTextures: number }) {
    super(options);
    this.shader = getShader(options.maxTextures);
  }

  /**
   * Ends the running batches, and says how WebGPU gets their textures. Left to itself, PixiJS makes
   * a new bind group for every combination of textures that it meets and keeps it for good, which
   * adds up when sprites come in and out of view.
   */
  override break(instructions: InstructionSet): void {
    const first = this.batchIndex;
    super.break(instructions);
    for (let i = first; i < this.batchIndex; i++) {
      const batch = this.batches[i]!;
      const bindGroup = (this.#bindGroups[i] ??= new BindGroup());
      this.#bindTextures(bindGroup, batch);
      batch.bindGroup = bindGroup;
    }
  }

  packAttributes(): never {
    throw new Error('Only sprites go into this batcher.');
  }

  packQuadAttributes(
    { transform, uvs, color }: SpriteElement,
    floats: Float32Array,
    words: Uint32Array,
    at: number,
    textureId: number,
  ): void {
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

  #bindTextures(bindGroup: BindGroup, { textures: { textures, count } }: Batch): void {
    for (let slot = 0; slot < this.maxTextures; slot++) {
      const source = slot < count ? textures[slot]! : PixiTexture.EMPTY.source;
      bindGroup.setResource(source, 2 * slot);
      bindGroup.setResource(source.style, 2 * slot + 1);
    }
  }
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
