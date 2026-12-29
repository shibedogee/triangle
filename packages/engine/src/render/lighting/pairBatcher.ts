import { Batch, type BatchableElement, ExtensionType, type InstructionSet, RenderTexture, type Shader, type Texture as PixiTexture } from 'pixi.js';
import { type DrawElement, DrawBatcher, VERTEX_WORDS } from '../spriteBatcher.ts';
import { FARTHEST, NO_MAP, SURFACE, TURN_STEPS } from './module.ts';

export const PAIR_BATCHER = 'trianglePair';

/** What PixiJS's batcher keeps for itself. The version of PixiJS is pinned. */
interface Inside {
  readonly _elements: (DrawElement | null)[];
  _batchIndexStart: number;
  _batchIndexSize: number;
  _finishBatch(
    batch: Batch,
    start: number,
    size: number,
    textures: Batch['textures'],
    blend: DrawElement['blendMode'],
    topology: DrawElement['topology'],
    instructions: InstructionSet,
    action: Batch['action'],
    elements: DrawElement[],
  ): void;
}

/**
 * Draws elements that have two textures each, with the shaders in `module.ts`. PixiJS's own batcher
 * knows only one per element, so this one makes the batches itself. All elements of a scene have the
 * same program.
 */
export class PairBatcher extends DrawBatcher {
  static readonly extension = {
    type: [ExtensionType.Batcher],
    name: PAIR_BATCHER,
  } as const;

  readonly name = PAIR_BATCHER;
  shader!: Shader;
  #slots = 0;
  #needsTurn = false;
  /** PixiJS would keep them for other batchers, which make their own. */
  readonly #spare: Batch[] = [];

  override begin(): void {
    this.#spare.push(...this.batches.splice(0, this.batchIndex));
    this.batchIndex = 0;
    super.begin();
  }

  override add(element: BatchableElement): void {
    const { shader, slots, needs } = (element as DrawElement).program!;
    this.shader = shader;
    this.#slots = slots;
    this.#needsTurn = needs === 'turn';
    super.add(element);
  }

  override break(instructions: InstructionSet): void {
    if (this.elementStart === this.elementSize) return;
    const inside = this as unknown as Inside;
    const { _elements: waiting } = inside;
    this.ensureAttributeBuffer(this.attributeSize);
    this.ensureIndexBuffer(this.indexSize);
    const { float32View: floats, uint32View: words } = this.attributeBuffer;
    const firstBatch = this.batchIndex;
    let end = inside._batchIndexSize;
    for (let i = this.elementStart; i < this.elementSize; ) {
      const batch = this.#spare.pop() ?? new Batch();
      const { textures } = batch;
      textures.clear();
      const start = end;
      const elements: DrawElement[] = [];
      const { blendMode, topology } = waiting[i]!;
      while (i < this.elementSize && waiting[i]!.blendMode === blendMode && this.#makeRoom(textures, waiting[i]!)) {
        const element = waiting[i]!;
        waiting[i] = null;
        i += 1;
        element._textureId = slotsOf(textures, element.texture, element.other)!;
        element._batch = batch;
        elements.push(element);
        end += element.indexSize;
        const { _attributeStart: at, _indexStart: index, _textureId: ids } = element;
        if (element.packAsQuad) {
          this.packQuadAttributes(element, floats, words, at, ids);
          this.packQuadIndex(this.indexBuffer, index, at / VERTEX_WORDS);
        } else {
          this.packAttributes(element, floats, words, at, ids);
          this.packIndex(element, this.indexBuffer, index, at / VERTEX_WORDS);
        }
      }
      const action = this.batchIndex === firstBatch ? 'startBatch' : 'renderBatch';
      inside._finishBatch(batch, start, end - start, textures, blendMode, topology, instructions, action, elements);
    }
    this.elementStart = this.elementSize;
    inside._batchIndexStart = end;
    inside._batchIndexSize = end;
    this.bindTextures(firstBatch, this.#slots);
  }

  /** Puts both textures of an element among those of a batch, or returns false if they don't fit. */
  #makeRoom(textures: Batch['textures'], { texture, other }: DrawElement): boolean {
    const missing = new Set([texture, ...(other === null ? [] : [other])].map(({ source }) => source));
    for (const source of missing) if (textures.ids[source.uid] != null) missing.delete(source);
    if (textures.count + missing.size > this.#slots) return false;
    for (const source of missing) {
      textures.ids[source.uid] = textures.count;
      textures.textures[textures.count++] = source;
    }
    return true;
  }

  override checkAndUpdateTexture(element: BatchableElement, texture: PixiTexture): boolean {
    const ids = slotsOf(element._batch.textures, texture, (element as DrawElement).other);
    if (ids === null) return false;
    element._textureId = ids;
    element.texture = texture;
    return true;
  }

  override packQuadAttributes(element: BatchableElement, floats: Float32Array, words: Uint32Array, at: number, ids: number): void {
    super.packQuadAttributes(element, floats, words, at, this.#withMore(element as DrawElement, ids));
  }

  override packAttributes(element: BatchableElement, floats: Float32Array, words: Uint32Array, at: number, ids: number): void {
    super.packAttributes(element, floats, words, at, this.#withMore(element as DrawElement, ids));
    const { mesh, other } = element as DrawElement;
    if (!this.#needsTurn || other === null || !mesh!.isQuads) return;
    // Each rectangle can be turned and mirrored in its own way.
    const end = at + mesh!.vertexCount * VERTEX_WORDS;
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

  #withMore({ transform: { a, b, c, d }, distance }: DrawElement, ids: number): number {
    return withMore(ids, this.#needsTurn ? turnOf(a, b, c, d) : stepsOf(distance));
  }
}

/** The slots of both textures as the shaders take them, or null if the batch doesn't have them. */
function slotsOf({ ids }: Batch['textures'], texture: PixiTexture, other: PixiTexture | null): number | null {
  const slot = ids[texture.source.uid] ?? null;
  let second = other === null ? NO_MAP : (ids[other.source.uid] ?? null);
  if (slot === null || second === null) return null;
  // An image can be its own normal map too, but only the renderer draws on textures.
  if (other === texture && other instanceof RenderTexture) second = SURFACE;
  return slot | (second << 8);
}

const withMore = (ids: number, more: number): number => (ids | (more << 16)) >>> 0;

/** The direction of the x axis in steps, and in the last bit whether the y axis is mirrored. */
function turnOf(a: number, b: number, c: number, d: number): number {
  const steps = Math.round((Math.atan2(b, a) / (2 * Math.PI)) * TURN_STEPS) & (TURN_STEPS - 1);
  return (steps << 1) | (a * d - b * c < 0 ? 1 : 0);
}

/** From nothing to infinite, see `FARTHEST`. */
function stepsOf(distance: number | null): number {
  if (distance === null) return 0;
  const part = distance === Infinity ? 1 : Math.max(distance, 0) / (Math.max(distance, 0) + 1);
  return 1 + Math.round(part * (FARTHEST - 1));
}
