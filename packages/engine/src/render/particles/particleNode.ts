import {
  BindGroup,
  Buffer,
  BufferResource,
  BufferUsage,
  ExtensionType,
  extensions,
  type Geometry,
  GlProgram,
  GpuProgram,
  Matrix,
  Shader,
  State,
  type TextureStyle,
  ViewContainer,
  type InstructionSet,
  type RenderPipe,
  type WebGLRenderer,
  type WebGPURenderer,
} from 'pixi.js';
import { colorAt } from '../../color.ts';
import { type Ramp, rampAt } from '../../math.ts';
import type { SpriteTexture } from '../spriteTexture.ts';
import type { ParticlesDraw } from '../types.ts';
import { FIELD_SIZE, FRAGMENT_ENTRY, PARTICLES, STOPS, VERTEX_ENTRY } from './module.ts';
import type { ParticleBuffers } from './particleBuffers.ts';

const PARTICLES_PIPE = 'triangleParticles';

/** Where the numbers of `Field` are. */
const TINT = 8;
const MOTION = 12;
const TIME = 16;
const LOOKS = 20;
const SIZES = LOOKS + 4 * STOPS;

/** What the shader is made from: the GLSL for WebGL2, or null for WebGPU. */
export type ParticlesGlsl = { readonly vertex: string; readonly fragment: string } | null;

/** The particles of a field in PixiJS's scene. */
export class ParticleNode extends ViewContainer {
  override readonly renderPipeId = PARTICLES_PIPE;
  readonly batched = false;
  readonly state = State.for2d();
  readonly shader: Shader;
  readonly parts: { readonly geometry: Geometry; readonly count: number }[] = [];
  readonly #buffers: ParticleBuffers;
  readonly #data = new Float32Array(FIELD_SIZE);
  readonly #uniforms = new Buffer({ data: this.#data, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST, label: 'particles' });
  readonly #group = new BindGroup();
  readonly #matrix = new Matrix();
  #grid = 0;

  constructor(buffers: ParticleBuffers, glsl: ParticlesGlsl) {
    super({ label: 'Particles' });
    this.#buffers = buffers;
    this.#group.setResource(new BufferResource({ buffer: this.#uniforms }), 0);
    const groups = { 0: this.#group };
    this.shader = new Shader(
      glsl === null
        ? { gpuProgram: gpuProgram(), groups }
        : { glProgram: glProgram(glsl), groups, groupMap: { 0: { 0: 'Field_block_0Vertex', 1: '_group_0_binding_1_fs' } } },
    );
  }

  /**
   * Shows a field with this matrix. As a surface, it only covers what is behind it. See
   * `lighting/module.ts`.
   */
  show({ field, blend = 'normal', tint, alpha, grid = 0 }: ParticlesDraw, matrix: ArrayLike<number>, at: number, asSurface: boolean): void {
    this.localTransform.set(matrix[at]!, matrix[at + 1]!, matrix[at + 2]!, matrix[at + 3]!, matrix[at + 4]!, matrix[at + 5]!);
    this._onUpdate();
    this.#grid = grid;
    // PixiJS doesn't know `overlay`, and nothing with it gets here.
    this.state.blendMode = blend === 'overlay' ? 'normal' : blend;

    const { source } = (field.texture as SpriteTexture).pixi;
    this.#group.setResource(source, 1);
    this.#group.setResource(source.style as TextureStyle, 2);

    const { texture, acceleration, size, color, alpha: opacity } = field;
    const data = this.#data;
    const light = asSurface ? 0 : 1 / 255;
    data[TINT] = ((tint >> 16) & 0xff) * light;
    data[TINT + 1] = ((tint >> 8) & 0xff) * light;
    data[TINT + 2] = (tint & 0xff) * light;
    data[TINT + 3] = Math.min(alpha, 1);
    const longer = 2 * Math.max(texture.width, texture.height);
    data.set([acceleration.x, acceleration.y, texture.width / longer, texture.height / longer], MOTION);
    data.set([field.time, stopsOf(size), stopsOf(color), stopsOf(opacity)], TIME);
    for (let stop = 0; stop < data[TIME + 1]!; stop++) data[SIZES + stop] = rampAt(size, partOf(stop, size));
    for (let stop = 0; stop < data[TIME + 2]!; stop++) {
      const rgb = colorAt(color, partOf(stop, color));
      data[LOOKS + 4 * stop] = (rgb >> 16) & 0xff;
      data[LOOKS + 4 * stop + 1] = (rgb >> 8) & 0xff;
      data[LOOKS + 4 * stop + 2] = rgb & 0xff;
    }
    for (let stop = 0; stop < data[TIME + 3]!; stop++) data[LOOKS + 4 * stop + 3] = rampAt(opacity, partOf(stop, opacity));

    this.parts.length = 0;
    for (const chunk of field.chunks) {
      if (chunk.count > 0) this.parts.push({ geometry: this.#buffers.geometryOf(chunk), count: chunk.count });
    }
  }

  /** `projection` and `world` are what PixiJS gives to every shader. */
  update(projection: Matrix, world: Matrix): void {
    const { a, b, c, d, tx, ty } = this.#matrix.copyFrom(projection).append(world).append(this.groupTransform);
    this.#data.set([a, c, tx, this.#grid, b, d, ty, 0]);
    this.#uniforms.update();
  }

  /** The matrix is set as a whole, as with `DrawNode`. */
  override updateLocalTransform(): void {}

  protected override updateBounds(): void {
    this._bounds.set(0, 0, 1, 1);
  }

  override destroy(): void {
    super.destroy();
    this.shader.destroy();
    this.#uniforms.destroy();
  }
}

type Stops = number | readonly number[];

const stopsOf = (ramp: Stops): number => (typeof ramp === 'number' ? 1 : Math.min(Math.max(ramp.length, 1), STOPS));

/** Where a stop is in the life, from 0 to 1. */
const partOf = (stop: number, ramp: Stops & Ramp): number => (stop === 0 ? 0 : stop / (stopsOf(ramp) - 1));

function gpuProgram(): GpuProgram {
  return GpuProgram.from({
    name: 'triangle-particles',
    vertex: { source: PARTICLES, entryPoint: VERTEX_ENTRY },
    fragment: { source: PARTICLES, entryPoint: FRAGMENT_ENTRY },
  });
}

function glProgram({ vertex, fragment }: NonNullable<ParticlesGlsl>): GlProgram {
  return GlProgram.from({ name: 'triangle-particles', vertex, fragment, preferredFragmentPrecision: 'highp' });
}

/** Draws the rectangles of all particles in a buffer at once. */
class ParticleNodePipe implements RenderPipe<ParticleNode> {
  static readonly extension = {
    type: [ExtensionType.WebGLPipes, ExtensionType.WebGPUPipes],
    name: PARTICLES_PIPE,
  } as const;
  readonly #renderer: WebGLRenderer | WebGPURenderer;

  constructor(renderer: WebGLRenderer | WebGPURenderer) {
    this.#renderer = renderer;
  }

  addRenderable(node: ParticleNode, instructions: InstructionSet): void {
    this.#renderer.renderPipes.batch.break(instructions);
    instructions.add(node);
  }

  execute(node: ParticleNode): void {
    const { projectionMatrix, worldTransformMatrix } = this.#renderer.globalUniforms.globalUniformData;
    node.update(projectionMatrix, worldTransformMatrix);
    const { shader, state } = node;
    for (const { geometry, count } of node.parts) {
      this.#renderer.encoder.draw({ geometry, shader, state, topology: 'triangle-list', instanceCount: count });
    }
  }

  updateRenderable(): void {}

  validateRenderable(): boolean {
    return false;
  }

  destroy(): void {}
}

extensions.add(ParticleNodePipe);
