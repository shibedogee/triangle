/**
 * Triangle's own effects: plain signal code without browser APIs. It runs on the browser's audio
 * thread, so nothing here allocates memory while it works.
 */
import type { AudioEffectKind, DuckDef, EffectDef } from './types.ts';

/** Changes a block of sound in place. */
export interface Effect {
  /** Takes other settings while it runs. All of them are there and in range. */
  set(settings: Settings): void;
  process(left: Float32Array, right: Float32Array): void;
}

type Settings = Readonly<Record<string, number>>;

/** What a limiter lets through at most, in decibels, unless it is told otherwise. */
export const CEILING = -1;

/** What can be set for each kind of effect: the usual value, the least and the most. */
export const EFFECT_SETTINGS: Readonly<
  Record<AudioEffectKind, Readonly<Record<string, readonly [usual: number, min: number, max: number]>>>
> = {
  lowPass: { cutoff: [1000, 10, 20_000] },
  highPass: { cutoff: [500, 10, 20_000] },
  reverb: { size: [0.5, 0, 1], mix: [0.3, 0, 1] },
  delay: { time: [0.25, 0.001, 2], feedback: [0.35, 0, 1], mix: [0.3, 0, 1] },
  compressor: { threshold: [-18, -80, 0], ratio: [4, 1, 100] },
  limiter: { ceiling: [CEILING, -40, 0] },
};

/** Fills in what is left out and keeps everything in range. */
export function readSettings(kind: AudioEffectKind, given: Readonly<Record<string, unknown>>): Record<string, number> {
  const entries = Object.entries(EFFECT_SETTINGS[kind]);
  return Object.fromEntries(
    entries.map(([name, [usual, min, max]]) => {
      const value = given[name];
      return [name, clamp(typeof value === 'number' && Number.isFinite(value) ? value : usual, min, max)];
    }),
  );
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
  #feedback = 0;
  #mix = 0;

  constructor(rate: number) {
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

  set({ size, mix }: Settings): void {
    this.#feedback = 0.7 + size! * 0.28;
    this.#mix = mix!;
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
  /** As long as the longest echo, so that nothing is allocated when the time changes. */
  readonly #left: Float32Array;
  readonly #right: Float32Array;
  readonly #rate: number;
  #length = 1;
  #feedback = 0;
  #mix = 0;
  #at = 0;

  constructor(rate: number) {
    this.#rate = rate;
    const longest = Math.round(EFFECT_SETTINGS.delay.time![2] * rate);
    this.#left = new Float32Array(longest);
    this.#right = new Float32Array(longest);
  }

  set({ time, feedback, mix }: Settings): void {
    this.#length = clamp(Math.round(time! * this.#rate), 1, this.#left.length);
    // With all of it, the echo would never end.
    this.#feedback = Math.min(feedback!, 0.95);
    this.#mix = mix!;
  }

  process(left: Float32Array, right: Float32Array): void {
    const size = this.#left.length;
    let at = this.#at;
    for (let i = 0; i < left.length; i++) {
      const old = at >= this.#length ? at - this.#length : at - this.#length + size;
      const oldLeft = this.#left[old]!;
      const oldRight = this.#right[old]!;
      this.#left[at] = sound(left[i]!) + oldLeft * this.#feedback;
      this.#right[at] = sound(right[i]!) + oldRight * this.#feedback;
      left[i]! += oldLeft * this.#mix;
      right[i]! += oldRight * this.#mix;
      if (++at === size) at = 0;
    }
    this.#at = at;
  }
}

/** Lets the low or the high part of the sound through. It falls off by 12 dB per octave. */
class Filter implements Effect {
  static readonly #WIDTH = Math.SQRT1_2;

  readonly #rate: number;
  readonly #isLow: boolean;
  #b0 = 1;
  #b1 = 0;
  #a1 = 0;
  #a2 = 0;
  /** What is left of the last two samples, for the left and the right side. */
  readonly #past = new Float64Array(4);

  constructor(rate: number, isLow: boolean) {
    this.#rate = rate;
    this.#isLow = isLow;
  }

  set({ cutoff }: Settings): void {
    const angle = (2 * Math.PI * Math.min(cutoff!, this.#rate * 0.49)) / this.#rate;
    const cos = Math.cos(angle);
    const alpha = Math.sin(angle) / (2 * Filter.#WIDTH);
    const edge = this.#isLow ? 1 - cos : 1 + cos;
    this.#b0 = edge / 2 / (1 + alpha);
    this.#b1 = (this.#isLow ? edge : -edge) / (1 + alpha);
    this.#a1 = (-2 * cos) / (1 + alpha);
    this.#a2 = (1 - alpha) / (1 + alpha);
  }

  process(left: Float32Array, right: Float32Array): void {
    this.#side(left, 0);
    this.#side(right, 2);
  }

  #side(samples: Float32Array, at: number): void {
    let one = this.#past[at]!;
    let two = this.#past[at + 1]!;
    for (let i = 0; i < samples.length; i++) {
      const now = sound(samples[i]!);
      const out = this.#b0 * now + one;
      one = this.#b1 * now - this.#a1 * out + two;
      two = this.#b0 * now - this.#a2 * out;
      samples[i] = out;
    }
    this.#past[at] = one;
    this.#past[at + 1] = two;
  }
}

/** The compressor and the limiter work out one volume for this many samples, and glide in between. */
const PIECE = 32;

/** By how many samples a limiter makes the sound late. */
export const LIMITER_DELAY = PIECE;

/** What to multiply a sound by. */
export const gainOf = (decibels: number): number => 10 ** (decibels / 20);

/** The loudest of some samples. */
function peakOf(left: Float32Array, right: Float32Array, from: number): number {
  let peak = 0;
  for (let i = from; i < from + PIECE; i++) {
    peak = Math.max(peak, Math.abs(sound(left[i]!)), Math.abs(sound(right[i]!)));
  }
  return peak;
}

class Compressor implements Effect {
  readonly #attack: number;
  readonly #release: number;
  #threshold = 0;
  #ratio = 1;
  /** How loud the sound is, in decibels, slowed down. */
  #level = -120;
  #gain = 1;

  constructor(rate: number) {
    this.#attack = Math.exp(-PIECE / (0.005 * rate));
    this.#release = Math.exp(-PIECE / (0.15 * rate));
  }

  set({ threshold, ratio }: Settings): void {
    this.#threshold = threshold!;
    this.#ratio = ratio!;
  }

  process(left: Float32Array, right: Float32Array): void {
    for (let at = 0; at + PIECE <= left.length; at += PIECE) {
      const level = 20 * Math.log10(peakOf(left, right, at) + 1e-6);
      this.#level = level + (this.#level - level) * (level > this.#level ? this.#attack : this.#release);
      const over = Math.max(this.#level - this.#threshold, 0);
      const goal = gainOf(-over * (1 - 1 / this.#ratio));
      const step = (goal - this.#gain) / PIECE;
      for (let i = at; i < at + PIECE; i++) {
        this.#gain += step;
        left[i]! *= this.#gain;
        right[i]! *= this.#gain;
      }
      this.#gain = goal;
    }
  }
}

/** Never lets a sample past the ceiling. The sound comes 32 samples late, so that it sees loud ones in time. */
class Limiter implements Effect {
  readonly #left = new Float32Array(PIECE);
  readonly #right = new Float32Array(PIECE);
  readonly #back: number;
  #ceiling = 1;
  #gain = 1;
  #peak = 0;

  constructor(rate: number) {
    this.#back = 1 - Math.exp(-PIECE / (0.1 * rate));
  }

  set({ ceiling }: Settings): void {
    this.#ceiling = gainOf(ceiling!);
  }

  process(left: Float32Array, right: Float32Array): void {
    const ceiling = this.#ceiling;
    for (let at = 0; at + PIECE <= left.length; at += PIECE) {
      const next = peakOf(left, right, at);
      const peak = Math.max(next, this.#peak);
      const goal = Math.min(this.#gain + (1 - this.#gain) * this.#back, peak > ceiling ? ceiling / peak : 1);
      const step = (goal - this.#gain) / PIECE;
      for (let i = 0; i < PIECE; i++) {
        this.#gain += step;
        const nowLeft = sound(left[at + i]!);
        const nowRight = sound(right[at + i]!);
        // The limits only catch rounding.
        left[at + i] = clamp(this.#left[i]! * this.#gain, -ceiling, ceiling);
        right[at + i] = clamp(this.#right[i]! * this.#gain, -ceiling, ceiling);
        this.#left[i] = nowLeft;
        this.#right[i] = nowRight;
      }
      this.#gain = goal;
      this.#peak = next;
    }
  }
}

export function createEffect(def: EffectDef, rate: number): Effect {
  const effect = makeEffect(def.kind, rate);
  effect.set(readSettings(def.kind, def));
  return effect;
}

function makeEffect(kind: AudioEffectKind, rate: number): Effect {
  switch (kind) {
    case 'lowPass':
    case 'highPass':
      return new Filter(rate, kind === 'lowPass');
    case 'reverb':
      return new Reverb(rate);
    case 'delay':
      return new Delay(rate);
    case 'compressor':
      return new Compressor(rate);
    case 'limiter':
      return new Limiter(rate);
  }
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
