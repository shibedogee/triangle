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
import type { ShaderSource } from '../types.ts';
import { FRAGMENT_ENTRY, GL_VERTEX, VERTEX_ENTRY } from './module.ts';

/** Numbers in `TrianglePass`, with the room at its end that both shader languages ask for. */
const PASS_SIZE = 12;

/** Sizes and places for one drawing of an effect, in pixels. */
export interface PassPlace {
  /** Where the drawn area starts in the picture. */
  readonly x: number;
  readonly y: number;
  /** Of the area. */
  readonly width: number;
  readonly height: number;
  /** Of the picture. */
  readonly wholeWidth: number;
  readonly wholeHeight: number;
  /** Pixels per meter. */
  readonly meter: number;
  /** Seconds. */
  readonly time: number;
}

/** What an effect is made from. */
export interface EffectSource extends Pick<ShaderSource, 'name' | 'wgsl' | 'glsl' | 'glNames' | 'size' | 'textures'> {
  readonly hasSettings: boolean;
  /** Whether it reads a second picture. */
  readonly hasOther: boolean;
}

const GL_BLOCK = /uniform (\w+) \{ \w+ _group_(\d)_binding_(\d+)_fs; \};/g;
const GL_TEXTURE = /uniform (?:highp )?sampler2D (_group_(\d)_binding_(\d+)_fs);/g;

/** An effect on the GPU, and the numbers and textures for the next time that it is drawn. */
export class EffectProgram {
  readonly shader: Shader;
  /** The settings of the effect, laid out as its `Settings` in WGSL. */
  readonly settings: Float32Array;
  readonly #pass = new Float32Array(PASS_SIZE);
  readonly #passBuffer: Buffer;
  readonly #settingsBuffer: Buffer | null;
  readonly #groups: BindGroup[];

  constructor(source: EffectSource, isWebGpu: boolean, blank: PixiTexture) {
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
  setPictures(picture: PixiTexture, other: PixiTexture | null): void {
    this.setTexture(0, 1, 2, picture);
    if (other !== null) this.setTexture(0, 3, 4, other);
  }

  setTexture(group: number, binding: number, sampler: number, { source }: PixiTexture): void {
    this.#groups[group]!.setResource(source, binding);
    this.#groups[group]!.setResource(source.style as TextureStyle, sampler);
  }

  /** Sends the settings to the GPU, where they are used from the next drawing on. */
  update(place: PassPlace, texture: PixiTexture): void {
    this.#pass.set([
      ...[place.x, place.y, place.width, place.height, place.wholeWidth, place.wholeHeight],
      ...[1 / texture.source.pixelWidth, 1 / texture.source.pixelHeight, place.meter, place.time],
    ]);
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
