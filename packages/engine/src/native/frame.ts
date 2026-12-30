import type { PixelArea, Rgba } from '../render/paintDevice.ts';

/** Words of `TrianglePass` and `TriangleDraw` in `triangle_native.h`. */
const PASS_WORDS = 12;
const DRAW_WORDS = 25;
export const TEXTURE_SLOTS = 16;

export const blendMode = { normal: 0, add: 1, multiply: 2, screen: 3, erase: 4 } as const;

/** Numbers of 4 bytes that can be floats or not. They move to a larger place when there is no room left. */
class Words {
  floats = new Float32Array(1024);
  words = new Uint32Array(this.floats.buffer);
  length = 0;

  /** Makes room for so many, and returns where they are. */
  take(count: number): number {
    const at = this.length;
    this.length += count;
    if (this.length > this.words.length) {
      const larger = new Uint32Array(Math.max(this.length, 2 * this.words.length));
      larger.set(this.words.subarray(0, at));
      this.words = larger;
      this.floats = new Float32Array(larger.buffer);
    }
    return at;
  }
}

export interface DrawCall {
  readonly program: number;
  readonly blend: number;
  /** All of these are places in `data`, in words. */
  readonly corners: number;
  readonly instances?: number;
  readonly indices: number;
  readonly indexCount: number;
  readonly instanceCount?: number;
  readonly uniforms: readonly number[];
  readonly textures: readonly number[];
}

/** Puts together what the graphics card has to do for a picture, so that it gets there in one call. */
export class Frame {
  readonly data = new Words();
  readonly #passes = new Words();
  readonly #draws = new Words();
  readonly #uniformStep: number;
  #pass = 0;
  drawCount = 0;

  constructor(uniformStep: number) {
    this.#uniformStep = uniformStep;
  }

  /** Copies numbers that shaders read as uniforms, and returns where they are. */
  addUniforms(numbers: Float32Array): number {
    const { data } = this;
    const step = this.#uniformStep / 4;
    data.take((step - (data.length % step)) % step);
    // Blocks end at a multiple of 16 bytes.
    const at = data.take(Math.ceil(numbers.length / 4) * 4);
    data.floats.set(numbers, at);
    return at;
  }

  beginPass(target: number, area: PixelArea, clear: Rgba | null): void {
    this.#pass = this.#passes.take(PASS_WORDS);
    const { words, floats } = this.#passes;
    words[this.#pass] = target;
    words[this.#pass + 1] = clear === null ? 0 : 1;
    floats.set(clear ?? [0, 0, 0, 0], this.#pass + 2);
    words.set([area.x, area.y, area.width, area.height, this.drawCount, 0], this.#pass + 6);
  }

  draw({ program, blend, corners, instances = 0, indices, indexCount, instanceCount = 1, uniforms, textures }: DrawCall): void {
    const at = this.#draws.take(DRAW_WORDS);
    const { words } = this.#draws;
    words.fill(0, at, at + DRAW_WORDS);
    words.set([program, blend, 4 * corners, 4 * instances, 4 * indices, indexCount, instanceCount], at);
    for (let i = 0; i < uniforms.length; i++) words[at + 7 + i] = 4 * uniforms[i]!;
    words.set(textures, at + 9);
    this.#passes.words[this.#pass + 11]! += 1;
    this.drawCount += 1;
  }

  /** `samples` is how many each pixel of the window has. Returns false if the graphics card is lost. */
  send(shows: boolean, samples: number): boolean {
    const { data } = this;
    const passes = this.#passes;
    const draws = this.#draws;
    const passCount = passes.length / PASS_WORDS;
    const works = nativeDraw(data.words.buffer, 4 * data.length, passes.words.buffer, passCount, draws.words.buffer, this.drawCount, shows ? 1 : 0, samples);
    data.length = 0;
    passes.length = 0;
    draws.length = 0;
    this.drawCount = 0;
    return works !== 0;
  }
}
