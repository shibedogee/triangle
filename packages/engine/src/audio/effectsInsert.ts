import type { FxInsert } from '@schmooky/zvuk';
import type { EffectsOptions } from './effects.worklet.ts';
import workletUrl from './effects.worklet.ts?worker&url';

/** Call once per context, before the first `EffectsInsert`. */
export function loadEffects(context: BaseAudioContext): Promise<void> {
  return context.audioWorklet.addModule(workletUrl);
}

/** Triangle's effects and ducking, as a part that zvuk puts into a bus. */
export class EffectsInsert implements FxInsert {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly #node: AudioWorkletNode;
  readonly #key: AudioNode | null;
  #bypassed = false;

  /** `key` is the sound that the bus is turned down by, if `options.duck` is set. */
  constructor(context: BaseAudioContext, options: EffectsOptions, key: AudioNode | null) {
    this.input = new GainNode(context);
    this.output = new GainNode(context);
    this.#node = new AudioWorkletNode(context, 'triangle-effects', {
      numberOfInputs: 2,
      outputChannelCount: [2],
      processorOptions: options,
    });
    this.#key = key;
    this.input.connect(this.#node).connect(this.output);
    key?.connect(this.#node, 0, 1);
  }

  get bypassed(): boolean {
    return this.#bypassed;
  }

  set bypassed(bypassed: boolean) {
    if (bypassed === this.#bypassed) return;
    this.#bypassed = bypassed;
    this.input.disconnect();
    this.input.connect(bypassed ? this.output : this.#node);
  }

  dispose(): void {
    this.input.disconnect();
    this.#node.disconnect();
    try {
      this.#key?.disconnect(this.#node);
    } catch {
      // zvuk may have taken the other bus apart already.
    }
  }
}
