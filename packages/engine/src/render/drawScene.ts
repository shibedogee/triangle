import { Container, Matrix } from 'pixi.js';
import { DrawNode } from './drawNode.ts';
import type { FlatDraw, OwnTexture, PaintScene, PixelArea, PixelSize } from './paintDevice.ts';
import type { ParticleNode } from './particles/particleNode.ts';
import type { PairProgram } from './spriteBatcher.ts';
import type { SpriteTexture } from './spriteTexture.ts';
import type { CameraView, LightItem } from './types.ts';
import { MATRIX_SIZE, packColor, VisibleItems } from './visibleItems.ts';

/**
 * Keeps a PixiJS scene equal to a list of sprites, meshes and fields of particles.
 *
 * It has one node per visible item, in drawing order: the first node always shows what is drawn
 * first. So nodes never change places, and a node that shows the same as in the last frame costs
 * PixiJS nothing.
 */
export class DrawScene implements PaintScene {
  readonly container = new Container<DrawNode | ParticleNode>({ isRenderGroup: true });
  /** World, relative to the origin of the scene, to pixels. */
  readonly view = new Matrix();
  /** What a mesh without a texture gets. */
  readonly #white: OwnTexture;
  readonly #program: PairProgram | null;
  readonly #makeParticles: () => ParticleNode;
  readonly #visible: VisibleItems;
  /** The nodes in the container, and after them spare ones. */
  readonly #nodes: (DrawNode | ParticleNode)[] = [];
  /** Spare ones for particles, and for the rest. */
  readonly #spare: { readonly particles: ParticleNode[]; readonly draws: DrawNode[] } = { particles: [], draws: [] };

  /**
   * `textures` are the ones that sprites and meshes may use. Without a program, they are drawn as
   * pictures and their normal maps don't matter.
   */
  constructor(
    textures: ReadonlySet<unknown>,
    white: OwnTexture,
    makeParticles: () => ParticleNode,
    program: PairProgram | null = null,
  ) {
    this.#visible = new VisibleItems(textures, white);
    this.#makeParticles = makeParticles;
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

  update(
    items: readonly FlatDraw[],
    camera: CameraView,
    canvas: PixelSize,
    area: PixelArea = { x: 0, y: 0, width: canvas.width, height: canvas.height },
  ): void {
    const visible = this.#visible;
    const count = visible.find(items, camera, canvas, area);
    const { a, b, c, d, tx, ty } = visible.view;
    this.view.set(a, b, c, d, tx, ty);
    this.#setNodeCount(count);
    const { matrices, sources, order } = visible;
    for (let i = 0; i < count; i++) {
      const slot = order[i]!;
      const item = items[sources[slot]!]!;
      const at = slot * MATRIX_SIZE;
      if ('field' in item) {
        // Light falls on them evenly, so on a surface they only cover what is behind them.
        this.#particlesAt(i).show(item, matrices, at, this.#program !== null);
        continue;
      }
      const node = this.#drawAt(i);
      const blend = item.blend ?? 'normal';
      const other = this.#program === null ? null : (visible.otherOf(item) as SpriteTexture | null);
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

  /** Makes PixiJS forget the textures that it drew last. Needed when one of them is destroyed. */
  dropBatches(): void {
    this.container.renderGroup.structureDidChange = true;
  }

  destroy(): void {
    const { particles, draws } = this.#spare;
    for (const node of [...this.#nodes.splice(0), ...particles.splice(0), ...draws.splice(0)]) node.destroy();
    this.container.destroy();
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
}
