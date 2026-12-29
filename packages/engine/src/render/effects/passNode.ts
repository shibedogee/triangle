import {
  Buffer,
  BufferUsage,
  Container,
  ExtensionType,
  extensions,
  Geometry,
  State,
  ViewContainer,
  type InstructionSet,
  type RenderPipe,
  type Shader,
  type WebGLRenderer,
  type WebGPURenderer,
} from 'pixi.js';

const PASS_PIPE = 'trianglePass';

/** One rectangle that fills all of what is drawn on, with a shader on it. */
class PassNode extends ViewContainer {
  override readonly renderPipeId = PASS_PIPE;
  readonly batched = false;
  shader: Shader | null = null;
  readonly geometry = new Geometry({
    attributes: {
      aCorner: {
        buffer: new Buffer({
          data: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
          usage: BufferUsage.VERTEX | BufferUsage.COPY_DST,
        }),
        format: 'float32x2',
      },
    },
    indexBuffer: new Uint32Array([0, 1, 2, 0, 2, 3]),
  });
  readonly state = State.for2d();

  constructor() {
    super({ label: 'Pass' });
  }

  protected override updateBounds(): void {
    this._bounds.set(0, 0, 1, 1);
  }
}

class PassNodePipe implements RenderPipe<PassNode> {
  static readonly extension = {
    type: [ExtensionType.WebGLPipes, ExtensionType.WebGPUPipes],
    name: PASS_PIPE,
  } as const;
  readonly #renderer: WebGLRenderer | WebGPURenderer;

  constructor(renderer: WebGLRenderer | WebGPURenderer) {
    this.#renderer = renderer;
  }

  addRenderable(node: PassNode, instructions: InstructionSet): void {
    this.#renderer.renderPipes.batch.break(instructions);
    instructions.add(node);
  }

  execute({ geometry, shader, state }: PassNode): void {
    if (shader === null) return;
    this.#renderer.encoder.draw({ geometry, shader, state, topology: 'triangle-list' });
  }

  updateRenderable(): void {}

  validateRenderable(): boolean {
    return false;
  }

  destroy(): void {}
}

extensions.add(PassNodePipe);

/** A PixiJS scene that draws one shader over everything. */
export class PassScene {
  readonly container = new Container({ isRenderGroup: true });
  readonly #node = new PassNode();

  constructor() {
    this.container.addChild(this.#node);
  }

  set shader(shader: Shader) {
    this.#node.shader = shader;
  }

  destroy(): void {
    this.#node.geometry.destroy(true);
    this.container.destroy({ children: true });
  }
}
