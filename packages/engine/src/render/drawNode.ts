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
import { PAIR_BATCHER, PairBatcher } from './lighting/pairBatcher.ts';
import { SPRITE_BATCHER, SpriteBatcher, type DrawElement, type PairProgram } from './spriteBatcher.ts';
import type { SpriteTexture } from './spriteTexture.ts';
import type { BlendMode, Frame, Mesh } from './types.ts';

const DRAW_PIPE = 'triangleDraw';

/**
 * A sprite or a mesh in PixiJS's scene. A sprite is the unit square, put in place by its matrix.
 *
 * It isn't PixiJS's `Sprite`, because that takes its matrix apart into position, scale, rotation
 * and skew, and draws frames of a linear texture with a rim of their neighbours.
 */
export class DrawNode extends ViewContainer {
  override readonly renderPipeId = DRAW_PIPE;
  readonly batched = true;
  readonly element: DrawElement = {
    batcherName: SPRITE_BATCHER,
    packAsQuad: true,
    attributeSize: 4,
    indexSize: 6,
    topology: 'triangle-list',
    blendMode: 'normal',
    transform: this.groupTransform,
    texture: PixiTexture.EMPTY,
    uvs: frameUvs(PixiTexture.EMPTY, null),
    mesh: null,
    program: null,
    other: null,
    distance: null,
    color: 0,
    _textureId: 0,
    _attributeStart: 0,
    _indexStart: 0,
    _batcher: null!,
    _batch: null!,
  };
  #texture: SpriteTexture | null = null;
  #frame: Frame | null = null;
  /** A normal map, or what a light falls on. */
  #other: SpriteTexture | null = null;
  #mesh: Mesh | null = null;
  #version = 0;
  #blend: BlendMode = 'normal';
  /** Whether PixiJS has to plan its batches again before it can draw this. */
  #replan = false;

  /** Without a program, it is drawn as a picture. */
  constructor(program: PairProgram | null) {
    super({ label: 'Draw' });
    this.element.program = program;
    if (program !== null) this.element.batcherName = PAIR_BATCHER;
  }

  /** Sets the matrix that puts it in the world, the color as 0xAABBGGRR, and the distance of a light. */
  place(a: number, b: number, c: number, d: number, tx: number, ty: number, color: number, distance: number | null): void {
    const { localTransform: matrix, element } = this;
    const isSame =
      matrix.a === a &&
      matrix.b === b &&
      matrix.c === c &&
      matrix.d === d &&
      matrix.tx === tx &&
      matrix.ty === ty &&
      element.color === color &&
      element.distance === distance;
    if (isSame) return;
    matrix.set(a, b, c, d, tx, ty);
    element.color = color;
    element.distance = distance;
    // What the setters of position, scale and so on call.
    this._onUpdate();
  }

  showSprite(texture: SpriteTexture, frame: Frame | null, blend: BlendMode, other: SpriteTexture | null): void {
    const isSame = texture === this.#texture && frame === this.#frame && blend === this.#blend && other === this.#other;
    if (isSame && this.#mesh === null) return;
    this.#texture = texture;
    this.#other = other;
    this.#frame = frame;
    this.element.uvs = frameUvs(texture, frame);
    this.#mesh = null;
    this.#resize(true, 4, 6, blend);
  }

  showMesh(mesh: Mesh, texture: SpriteTexture, blend: BlendMode, other: SpriteTexture | null): void {
    const isSame = texture === this.#texture && blend === this.#blend && other === this.#other;
    if (isSame && mesh === this.#mesh && mesh.version === this.#version) return;
    this.#texture = texture;
    this.#other = other;
    this.#mesh = mesh;
    this.#version = mesh.version;
    if (mesh.isQuads) {
      // With room to spare, so that some more or fewer rectangles change nothing in the batches.
      const quads = roomFor(mesh.vertexCount / 4);
      this.#resize(false, 4 * quads, 6 * quads, blend);
    } else {
      this.#resize(false, mesh.vertexCount, mesh.indexCount, blend);
      // PixiJS writes the indices only when it plans.
      this.#replan = true;
    }
  }

  #resize(isSprite: boolean, attributeSize: number, indexSize: number, blend: BlendMode): void {
    const { element } = this;
    const fits =
      element.packAsQuad === isSprite &&
      element.attributeSize === attributeSize &&
      element.indexSize === indexSize &&
      this.#blend === blend;
    if (!fits) this.#replan = true;
    this.#blend = blend;
    this.onViewUpdate();
  }

  /** Called when PixiJS plans its batches. In between, `element` stays as the batches have it. */
  plan(): DrawElement {
    const { element } = this;
    const mesh = this.#mesh;
    element.texture = this.pixiTexture;
    element.other = this.#other?.pixi ?? null;
    element.mesh = mesh;
    element.packAsQuad = mesh === null;
    const quads = mesh === null ? 1 : roomFor(mesh.vertexCount / 4);
    element.attributeSize = mesh === null || mesh.isQuads ? 4 * quads : mesh.vertexCount;
    element.indexSize = mesh === null || mesh.isQuads ? 6 * quads : mesh.indexCount;
    // PixiJS doesn't know `overlay`, and nothing with it gets here.
    element.blendMode = this.#blend === 'overlay' ? 'normal' : this.#blend;
    this.#replan = false;
    return element;
  }

  /** Whether the batches of the last plan can take what this shows now. */
  fits(): boolean {
    if (this.#replan) return false;
    this.element.mesh = this.#mesh;
    this.element.other = this.#other?.pixi ?? null;
    return this.element._batcher.checkAndUpdateTexture(this.element, this.pixiTexture);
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

/** The next number of rectangles in steps of a quarter, from 4 on. */
function roomFor(quads: number): number {
  let room = 4;
  while (room < quads) room += Math.max(4, room >> 2);
  return room;
}

/** Hands sprites and meshes to PixiJS's batching. */
class DrawNodePipe implements RenderPipe<DrawNode> {
  static readonly extension = {
    type: [ExtensionType.WebGLPipes, ExtensionType.WebGPUPipes],
    name: DRAW_PIPE,
  } as const;
  readonly #renderer: Renderer;

  constructor(renderer: Renderer) {
    this.#renderer = renderer;
  }

  addRenderable(node: DrawNode, instructions: InstructionSet): void {
    this.#renderer.renderPipes.batch.addToBatch(node.plan(), instructions);
  }

  updateRenderable({ element }: DrawNode): void {
    element._batcher.updateElement(element);
  }

  /** Returns true if the batches must be planned anew. */
  validateRenderable(node: DrawNode): boolean {
    return !node.fits();
  }

  destroy(): void {}
}

extensions.add(SpriteBatcher, PairBatcher, DrawNodePipe);
