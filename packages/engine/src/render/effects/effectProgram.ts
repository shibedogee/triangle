import {
  BindGroup,
  Buffer,
  BufferResource,
  BufferUsage,
  GlProgram,
  GpuProgram,
  Shader,
  type TextureStyle,
  type Texture as PixiTexture,
} from 'pixi.js';
import type { EffectSource, PaintProgram, PassPlace } from '../paintDevice.ts';
import type { Texture } from '../types.ts';
import { FRAGMENT_ENTRY, GL_VERTEX, PASS_SIZE, passNumbers, VERTEX_ENTRY } from './module.ts';


const GL_BLOCK = /uniform (\w+) \{ \w+ _group_(\d)_binding_(\d+)_fs; \};/g;
const GL_TEXTURE = /uniform (?:highp )?sampler2D (_group_(\d)_binding_(\d+)_fs);/g;

/** Any texture of `pixiDevice.ts`. */
export interface WithPixi {
  readonly pixi: PixiTexture;
}
const pixiOf = (texture: Texture): PixiTexture => (texture as Texture & WithPixi).pixi;

/** An effect for PixiJS. */
export class EffectProgram implements PaintProgram {
  readonly shader: Shader;
  readonly settings: Float32Array;
  readonly #pass = new Float32Array(PASS_SIZE);
  readonly #passBuffer: Buffer;
  readonly #settingsBuffer: Buffer | null;
  readonly #groups: BindGroup[];

  constructor(source: EffectSource, isWebGpu: boolean, blank: Texture) {
    this.settings = new Float32Array(source.size);
    this.#passBuffer = uniformBuffer(this.#pass);
    this.#settingsBuffer = source.hasSettings ? uniformBuffer(this.settings) : null;

    const pictures = new BindGroup();
    pictures.setResource(new BufferResource({ buffer: this.#passBuffer }), 0);
    this.#groups = [pictures];
    this.setTexture(0, 1, 2, blank);
    if (source.hasOther) this.setTexture(0, 3, 4, blank);
    if (this.#settingsBuffer !== null || source.textures.length > 0) {
      const own = new BindGroup();
      if (this.#settingsBuffer !== null) own.setResource(new BufferResource({ buffer: this.#settingsBuffer }), 0);
      this.#groups.push(own);
      for (const { binding, sampler } of source.textures) this.setTexture(1, binding, sampler, blank);
    }
    const groups = Object.fromEntries(this.#groups.entries());
    this.shader = isWebGpu
      ? new Shader({ gpuProgram: gpuProgram(source), groups })
      : new Shader({ ...glProgram(source), groups });
  }

  /** Sets the picture that the effect changes, and the second one that some effects read. */
  setPictures(picture: Texture, other: Texture | null): void {
    this.setTexture(0, 1, 2, picture);
    if (other !== null) this.setTexture(0, 3, 4, other);
  }

  setTexture(group: number, binding: number, sampler: number, texture: Texture): void {
    const { source } = pixiOf(texture);
    this.#groups[group]!.setResource(source, binding);
    this.#groups[group]!.setResource(source.style as TextureStyle, sampler);
  }

  /** Sends the settings to the GPU, where they are used from the next drawing on. */
  update(place: PassPlace, texture: Texture): void {
    this.#pass.set(passNumbers(place, texture));
    this.#passBuffer.update();
    this.#settingsBuffer?.update();
  }

  destroy(): void {
    this.shader.destroy();
    this.#passBuffer.destroy();
    this.#settingsBuffer?.destroy();
  }
}

function uniformBuffer(data: Float32Array): Buffer {
  return new Buffer({ data, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST, label: 'effect' });
}

function gpuProgram({ name, wgsl }: EffectSource): GpuProgram {
  if (wgsl === null) throw new Error(`${name} has no WGSL, which WebGPU needs`);
  const source = wgsl;
  return new GpuProgram({
    name,
    vertex: { source, entryPoint: VERTEX_ENTRY },
    fragment: { source, entryPoint: FRAGMENT_ENTRY },
  });
}

function glProgram({ name, glsl, glNames }: EffectSource) {
  if (glsl === null) {
    throw new Error(
      `${name} has no GLSL, which WebGL2 needs. It is made from the WGSL when the game is built, as ${name}.glsl`,
    );
  }
  // PixiJS finds the uniforms by their names in the GLSL.
  const groupMap: Record<number, Record<number, string>> = { ...glNames };
  const names = glNames === undefined ? [...glsl.matchAll(GL_BLOCK), ...glsl.matchAll(GL_TEXTURE)] : [];
  for (const [, uniform, group, binding] of names) (groupMap[Number(group)] ??= {})[Number(binding)] = uniform!;
  return {
    glProgram: new GlProgram({ name: 'triangle-effect', vertex: GL_VERTEX, fragment: glsl, preferredFragmentPrecision: 'highp' }),
    groupMap,
  };
}
