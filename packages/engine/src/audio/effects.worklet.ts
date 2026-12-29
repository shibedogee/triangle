/** Runs the effects of one bus on the browser's audio thread, where a slow frame can't disturb them. */
import { createEffect, Ducker, type Effect, readSettings } from './effects.ts';
import type { AudioEffectKind, DuckDef, EffectDef } from './types.ts';

/** An effect as it is now. Its `id` stays the same while its settings change. */
export interface EffectState {
  readonly id: number;
  readonly kind: AudioEffectKind;
  readonly enabled: boolean;
  readonly settings: Readonly<Record<string, number>>;
}

export interface EffectsOptions {
  readonly effects: readonly EffectState[];
  readonly duck: DuckDef | null;
}

// TypeScript's own definitions don't have what exists on the audio thread.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: new (options: { processorOptions: EffectsOptions }) => AudioWorkletProcessor,
): void;

class EffectsProcessor extends AudioWorkletProcessor {
  #known = new Map<number, Effect>();
  /** Those that are on. */
  #effects: readonly Effect[] = [];
  readonly #ducker: Ducker | null;

  constructor({ processorOptions: { effects, duck } }: { processorOptions: EffectsOptions }) {
    super();
    this.#set(effects);
    this.#ducker = duck && new Ducker(sampleRate, duck);
    this.port.onmessage = ({ data }: MessageEvent<readonly EffectState[]>) => this.#set(data);
  }

  #set(states: readonly EffectState[]): void {
    const before = this.#known;
    this.#known = new Map(
      states.map(({ id, kind, settings }) => {
        const effect = before.get(id) ?? createEffect({ kind, ...settings } as EffectDef, sampleRate);
        effect.set(readSettings(kind, settings));
        return [id, effect];
      }),
    );
    this.#effects = states.flatMap(({ id, enabled }) => (enabled ? [this.#known.get(id)!] : []));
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
