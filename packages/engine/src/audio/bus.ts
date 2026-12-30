import { NameError } from '../errors.ts';
import { EFFECT_SETTINGS, readSettings } from './effects.ts';
import type { EffectState } from './effects.worklet.ts';
import type { AudioEffect, AudioEffectKind, AudioEffectOf, Bus, EffectDef, MasterBus } from './types.ts';

/** The highest volume of a bus. 1 leaves the sound as it is, and 2 is 6 dB louder. */
export const LOUDEST = 2;

/** What a bus does with the sound. */
export interface Channel {
  volume: number;
  muted: boolean;
  pan: number;
  maxVoices: number;
  fadeTo(volume: number, seconds: number): void;
  /** The highest samples of the last 20 ms, left and right. The first call only starts it, and gives 0. */
  meter(): readonly [left: number, right: number];
  /** Called after an effect was added, changed or taken away. */
  setEffects(effects: readonly EffectState[]): void;
}

export interface MasterChannel extends Channel {
  ceiling: number;
  /** By how many decibels the limiter turns the sound down. The first call only starts it, like `meter`. */
  reduction(): number;
}

let lastId = 0;

/** An effect as scripts have it. Setting something tells `changed`. */
class BusEffect {
  readonly id = ++lastId;
  readonly kind: AudioEffectKind;
  readonly #settings: Record<string, number>;
  readonly #changed: () => void;
  #enabled: boolean;

  constructor(def: EffectDef, changed: () => void) {
    this.kind = def.kind;
    this.#settings = readSettings(def.kind, def);
    this.#enabled = def.enabled ?? true;
    this.#changed = changed;
    for (const [name, [, min, max]] of Object.entries(EFFECT_SETTINGS[def.kind])) {
      Object.defineProperty(this, name, {
        enumerable: true,
        get: () => this.#settings[name],
        set: (value: number) => {
          if (!Number.isFinite(value)) throw new TypeError(`The ${name} of an effect must be a number, not ${value}`);
          this.#settings[name] = Math.min(Math.max(value, min), max);
          changed();
        },
      });
    }
  }

  get enabled(): boolean {
    return this.#enabled;
  }

  set enabled(enabled: boolean) {
    this.#enabled = enabled;
    this.#changed();
  }

  get state(): EffectState {
    return { id: this.id, kind: this.kind, enabled: this.#enabled, settings: { ...this.#settings } };
  }
}

export class MixerBus implements Bus {
  readonly name: string;
  readonly #channel: Channel;
  #effects: readonly BusEffect[];
  #isTelling = false;

  constructor(name: string, channel: Channel, effects: readonly EffectDef[] = []) {
    this.name = name;
    this.#channel = channel;
    this.#effects = effects.map((def) => new BusEffect(def, this.#changed));
  }

  get volume(): number {
    return this.#channel.volume;
  }

  set volume(volume: number) {
    this.#channel.volume = volume;
  }

  get muted(): boolean {
    return this.#channel.muted;
  }

  set muted(muted: boolean) {
    this.#channel.muted = muted;
  }

  get pan(): number {
    return this.#channel.pan;
  }

  set pan(pan: number) {
    if (!Number.isFinite(pan)) throw new TypeError(`The pan of a bus must be a number, not ${pan}`);
    this.#channel.pan = Math.min(Math.max(pan, -1), 1);
  }

  get level(): number {
    return Math.min(Math.max(...this.levels), 1);
  }

  /** Left and right. */
  get levels(): readonly [number, number] {
    return this.#channel.meter();
  }

  get maxVoices(): number {
    return this.#channel.maxVoices;
  }

  set maxVoices(count: number) {
    if (!(count >= 1)) throw new RangeError(`A bus needs room for at least 1 sound, not ${count}`);
    this.#channel.maxVoices = Math.floor(count);
  }

  fadeTo(volume: number, seconds: number): void {
    this.#channel.fadeTo(volume, seconds);
  }

  get effects(): readonly AudioEffect[] {
    return this.#effects as unknown as readonly AudioEffect[];
  }

  get effectStates(): readonly EffectState[] {
    return this.#effects.map(({ state }) => state);
  }

  addEffect<K extends AudioEffectKind>(
    kind: K,
    settings: Partial<Omit<AudioEffectOf<K>, 'kind'>> = {},
  ): AudioEffectOf<K> {
    if (!Object.hasOwn(EFFECT_SETTINGS, kind)) {
      throw new NameError(`There is no effect "${kind}". The kinds are: ${Object.keys(EFFECT_SETTINGS).join(', ')}`, 'effect', kind, Object.keys(EFFECT_SETTINGS));
    }
    const effect = new BusEffect({ ...settings, kind } as EffectDef, this.#changed);
    this.#effects = [...this.#effects, effect];
    this.#changed();
    return effect as unknown as AudioEffectOf<K>;
  }

  removeEffect(effect: AudioEffect): void {
    this.#effects = this.#effects.filter((each) => (each as unknown) !== effect);
    this.#changed();
  }

  /** Several changes in a row are told as one. */
  readonly #changed = (): void => {
    if (this.#isTelling) return;
    this.#isTelling = true;
    queueMicrotask(() => {
      this.#isTelling = false;
      this.#channel.setEffects(this.effectStates);
    });
  };
}

export class MixerMaster extends MixerBus implements MasterBus {
  readonly #channel: MasterChannel;

  constructor(channel: MasterChannel, effects?: readonly EffectDef[]) {
    super('Master', channel, effects);
    this.#channel = channel;
  }

  get ceiling(): number {
    return this.#channel.ceiling;
  }

  set ceiling(ceiling: number) {
    if (!Number.isFinite(ceiling)) throw new TypeError(`The ceiling must be a number, not ${ceiling}`);
    const [, min, max] = EFFECT_SETTINGS.limiter.ceiling!;
    this.#channel.ceiling = Math.min(Math.max(ceiling, min), max);
  }

  get reduction(): number {
    return this.#channel.reduction();
  }
}

export function findBus<B extends Bus>(buses: ReadonlyMap<string, B>, name: string): B {
  const bus = buses.get(name);
  if (bus === undefined) {
    throw new NameError(`There is no bus "${name}". The mixer has: ${[...buses.keys()].join(', ')}`, 'bus', name, buses.keys());
  }
  return bus;
}
