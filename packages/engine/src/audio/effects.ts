/**
 * Triangle's own effects: plain signal code without browser APIs. It runs on the browser's audio
 * thread, so nothing here allocates memory while it works.
 */
import type { DuckDef, EffectDef } from './types.ts';

/** Changes a block of sound in place. */
export interface Effect {
  process(left: Float32Array, right: Float32Array): void;
}

/** Keeps sounds that die away clear of denormal numbers, which are slow. */
const TINY = 1e-20;

/** One NaN would stay in an effect that feeds back, and silence its bus for good. */
const sound = (sample: number): number => (Number.isFinite(sample) ? sample : 0) + TINY;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** A piece of past sound that is written over again and again. */
interface Line {
  readonly buffer: Float32Array;
  at: number;
  /** What the damping has let through last. */
  low: number;
}

/** Freeverb: per side, 8 damped echoes side by side and then 4 all-pass filters in a row. */
class Reverb implements Effect {
  static readonly #COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  static readonly #PASSES = [556, 441, 341, 225];
  /** The right side is longer by this much, which makes the room wide. */
  static readonly #SPREAD = 23;
  static readonly #DAMPING = 0.2;

  readonly #sides: readonly { readonly combs: readonly Line[]; readonly passes: readonly Line[] }[];
  readonly #input = new Float32Array(128);
  readonly #wet = new Float32Array(128);
  readonly #feedback: number;
  readonly #mix: number;

  constructor(rate: number, { size = 0.5, mix = 0.3 }: { size?: number; mix?: number }) {
    this.#feedback = 0.7 + clamp(size, 0, 1) * 0.28;
    this.#mix = clamp(mix, 0, 1);
    // The lengths are samples at 44.1 kHz.
    const line = (length: number): Line => ({
      buffer: new Float32Array(Math.round((length * rate) / 44100)),
      at: 0,
      low: 0,
    });
    this.#sides = [0, Reverb.#SPREAD].map((spread) => ({
      combs: Reverb.#COMBS.map((length) => line(length + spread)),
      passes: Reverb.#PASSES.map((length) => line(length + spread)),
    }));
  }

  process(left: Float32Array, right: Float32Array): void {
    for (let i = 0; i < left.length; i++) this.#input[i] = sound((left[i]! + right[i]!) * 0.015);
    this.#side(0, left);
    this.#side(1, right);
  }

  #side(index: number, out: Float32Array): void {
    const { combs, passes } = this.#sides[index]!;
    const wet = this.#wet;
    wet.fill(0);
    for (let i = 0; i < combs.length; i++) this.#comb(combs[i]!, out.length);
    for (let i = 0; i < passes.length; i++) this.#allPass(passes[i]!, out.length);
    for (let i = 0; i < out.length; i++) out[i] = out[i]! + (wet[i]! - out[i]!) * this.#mix;
  }

  #comb(line: Line, count: number): void {
    const { buffer } = line;
    let { at, low } = line;
    for (let i = 0; i < count; i++) {
      const old = buffer[at]!;
      low = old + (low - old) * Reverb.#DAMPING;
      buffer[at] = this.#input[i]! + low * this.#feedback;
      this.#wet[i]! += old;
      if (++at === buffer.length) at = 0;
    }
    line.at = at;
    line.low = low;
  }

  #allPass(line: Line, count: number): void {
    const { buffer } = line;
    const wet = this.#wet;
    let { at } = line;
    for (let i = 0; i < count; i++) {
      const old = buffer[at]!;
      const now = wet[i]!;
      buffer[at] = now + old * 0.5;
      wet[i] = old - now;
      if (++at === buffer.length) at = 0;
    }
    line.at = at;
  }
}

class Delay implements Effect {
  readonly #left: Float32Array;
  readonly #right: Float32Array;
  readonly #feedback: number;
  readonly #mix: number;
  #at = 0;

  constructor(
    rate: number,
    { time = 0.25, feedback = 0.35, mix = 0.3 }: { time?: number; feedback?: number; mix?: number },
  ) {
    const length = Math.round(clamp(time, 0.001, 2) * rate);
    this.#left = new Float32Array(length);
    this.#right = new Float32Array(length);
    // At 1 it would never end.
    this.#feedback = clamp(feedback, 0, 0.95);
    this.#mix = clamp(mix, 0, 1);
  }

  process(left: Float32Array, right: Float32Array): void {
    let at = this.#at;
    for (let i = 0; i < left.length; i++) {
      const oldLeft = this.#left[at]!;
      const oldRight = this.#right[at]!;
      this.#left[at] = sound(left[i]!) + oldLeft * this.#feedback;
      this.#right[at] = sound(right[i]!) + oldRight * this.#feedback;
      left[i]! += oldLeft * this.#mix;
      right[i]! += oldRight * this.#mix;
      if (++at === this.#left.length) at = 0;
    }
    this.#at = at;
  }
}

export function createEffect(def: EffectDef, rate: number): Effect {
  return def.kind === 'reverb' ? new Reverb(rate, def) : new Delay(rate, def);
}

/** Turns a bus down while another one, the key, makes sound. */
export class Ducker {
  /** -50 dB. Below that, the key counts as silent. */
  static readonly #SILENCE = 0.003;

  readonly #low: number;
  readonly #attack: number;
  readonly #release: number;
  #gain = 1;

  constructor(rate: number, { db = 9, attack = 0.05, release = 0.4 }: Omit<DuckDef, 'by'>) {
    this.#low = 10 ** (-Math.abs(db) / 20);
    const perSample = (seconds: number): number => 1 - Math.exp(-1 / (Math.max(seconds, 0.001) * rate));
    this.#attack = perSample(attack);
    this.#release = perSample(release);
  }

  /** `key` is undefined when nothing plays on the other bus. */
  process(left: Float32Array, right: Float32Array, key: Float32Array | undefined): void {
    let loud = false;
    if (key !== undefined) {
      for (let i = 0; i < key.length && !loud; i++) loud = Math.abs(key[i]!) > Ducker.#SILENCE;
    }
    const goal = loud ? this.#low : 1;
    const speed = goal < this.#gain ? this.#attack : this.#release;
    for (let i = 0; i < left.length; i++) {
      this.#gain += (goal - this.#gain) * speed;
      left[i]! *= this.#gain;
      right[i]! *= this.#gain;
    }
  }
}
