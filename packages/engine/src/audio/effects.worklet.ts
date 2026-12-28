/** Runs the effects of one bus on the browser's audio thread, where a slow frame can't disturb them. */
import { createEffect, Ducker, type Effect } from './effects.ts';
import type { DuckDef, EffectDef } from './types.ts';

export interface EffectsOptions {
  readonly effects: readonly EffectDef[];
  readonly duck: DuckDef | null;
}

// TypeScript's own definitions don't have what exists on the audio thread.
declare const sampleRate: number;
declare class AudioWorkletProcessor {}
declare function registerProcessor(
  name: string,
  processor: new (options: { processorOptions: EffectsOptions }) => AudioWorkletProcessor,
): void;

class EffectsProcessor extends AudioWorkletProcessor {
  readonly #effects: readonly Effect[];
  readonly #ducker: Ducker | null;

  constructor({ processorOptions: { effects, duck } }: { processorOptions: EffectsOptions }) {
    super();
    this.#effects = effects.map((def) => createEffect(def, sampleRate));
    this.#ducker = duck && new Ducker(sampleRate, duck);
  }

  /** The first input is the bus, and the second one the bus that turns it down. */
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [input = [], key = []] = inputs;
    const [left, right] = outputs[0]! as [Float32Array, Float32Array];
    // An input that nothing plays on has no channels. Echoes still ring out then.
    if (input[0] !== undefined) {
      left.set(input[0]);
      right.set(input[1] ?? input[0]);
    }
    for (let i = 0; i < this.#effects.length; i++) this.#effects[i]!.process(left, right);
    this.#ducker?.process(left, right, key[0]);
    return true;
  }
}

registerProcessor('triangle-effects', EffectsProcessor);
