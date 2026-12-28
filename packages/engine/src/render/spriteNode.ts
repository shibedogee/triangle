import {
  ExtensionType,
  extensions,
  Texture as PixiTexture,
  ViewContainer,
  type InstructionSet,
  type Renderer,
  type RenderPipe,
} from 'pixi.js';
import { frameUvs } from './frameUvs.ts';
import { SPRITE_BATCHER, SpriteBatcher, type SpriteElement } from './spriteBatcher.ts';
import type { SpriteTexture } from './spriteTexture.ts';
import type { Frame } from './types.ts';

const SPRITE_PIPE = 'triangleSprite';

/**
 * A sprite in PixiJS's scene. It is the unit square, put in place by its matrix.
 *
 * It isn't PixiJS's `Sprite`, because that takes its matrix apart into position, scale, rotation
 * and skew, and draws frames of a linear texture with a rim of their neighbours.
 */
export class SpriteNode extends ViewContainer {
  override readonly renderPipeId = SPRITE_PIPE;
  readonly batched = true;
  readonly element: SpriteElement = {
    batcherName: SPRITE_BATCHER,
    packAsQuad: true,
    attributeSize: 4,
    indexSize: 6,
    topology: 'triangle-list',
    blendMode: 'normal',
    roundPixels: 0,
    bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
    transform: this.groupTransform,
    texture: PixiTexture.EMPTY,
    uvs: frameUvs(PixiTexture.EMPTY, null),
    color: 0,
    _textureId: 0,
    _attributeStart: 0,
    _indexStart: 0,
    _batcher: null!,
    _batch: null!,
  };
  #texture: SpriteTexture | null = null;
  #frame: Frame | null = null;

  constructor() {
    super({ label: 'Sprite' });
  }

  /** Sets the matrix that puts the unit square in the world, and the color as 0xAABBGGRR. */
  place(a: number, b: number, c: number, d: number, tx: number, ty: number, color: number): void {
    const { localTransform: matrix, element } = this;
    const isSame =
      matrix.a === a &&
      matrix.b === b &&
      matrix.c === c &&
      matrix.d === d &&
      matrix.tx === tx &&
      matrix.ty === ty &&
      element.color === color;
    if (isSame) return;
    matrix.set(a, b, c, d, tx, ty);
    element.color = color;
    // What the setters of position, scale and so on call.
    this._onUpdate();
  }

  show(texture: SpriteTexture, frame: Frame | null): void {
    if (texture === this.#texture && frame === this.#frame) return;
    this.#texture = texture;
    this.#frame = frame;
    this.element.uvs = frameUvs(texture, frame);
    this.onViewUpdate();
  }

  get pixiTexture(): PixiTexture {
    return this.#texture?.pixi ?? PixiTexture.EMPTY;
  }

  /** PixiJS would put the matrix together from position, scale and so on. `place` sets it. */
  override updateLocalTransform(): void {}

  protected override updateBounds(): void {
    this._bounds.set(0, 0, 1, 1);
  }
}

/** Hands sprites to PixiJS's batching. */
class SpriteNodePipe implements RenderPipe<SpriteNode> {
  static readonly extension = {
    type: [ExtensionType.WebGLPipes, ExtensionType.WebGPUPipes],
    name: SPRITE_PIPE,
  } as const;
  readonly #renderer: Renderer;

  constructor(renderer: Renderer) {
    this.#renderer = renderer;
  }

  addRenderable({ element, pixiTexture }: SpriteNode, instructions: InstructionSet): void {
    element.texture = pixiTexture;
    this.#renderer.renderPipes.batch.addToBatch(element, instructions);
  }

  updateRenderable({ element }: SpriteNode): void {
    element._batcher.updateElement(element);
  }

  /** Returns true if the batches must be made anew, because none of them has the texture. */
  validateRenderable({ element, pixiTexture }: SpriteNode): boolean {
    return !element._batcher.checkAndUpdateTexture(element, pixiTexture);
  }

  destroy(): void {}
}

extensions.add(SpriteBatcher, SpriteNodePipe);
