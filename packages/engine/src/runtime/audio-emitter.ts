import type { Voice } from '../audio/types.ts';
import { Audio } from './audio.ts';
import { boolean, fraction, notNegative, object, optional, type Place, positive, text } from './files/check.ts';
import type { NodeState } from './node-state.ts';
import type { PartHooks } from './parts.ts';

export interface AudioEmitterDef {
  /** The sound. */
  readonly clip: string;
  /** Plays only this region of it. */
  readonly region?: string;
  /** Default the one of the clip in the project, or else `SFX`. */
  readonly bus?: string;
  /** 0 to 1. Default 1. */
  readonly volume?: number;
  /** Default 1. */
  readonly pitch?: number;
  /** Default false. */
  readonly loop?: boolean;
  /** Starts with the node. Default false. */
  readonly autoplay?: boolean;
  /** Gets quieter with distance. Default true. */
  readonly spatial?: boolean;
  /** Up to this many meters away it has its full volume. Default 2. */
  readonly minDistance?: number;
  /** From this many meters on it can't be heard. Default 20. */
  readonly maxDistance?: number;
}

export const checkEmitter = object<AudioEmitterDef>({
  clip: text,
  region: optional(text),
  bus: optional(text),
  volume: optional(fraction),
  pitch: optional(positive),
  loop: optional(boolean),
  autoplay: optional(boolean),
  spatial: optional(boolean),
  minDistance: optional(notNegative),
  maxDistance: optional(positive),
});

/** A sound at the place of its node. It stops when the node is destroyed. */
export class AudioEmitter implements PartHooks {
  /** What the next `play()` plays. */
  clip: string;
  /** Which region of it. Null is all of the clip. */
  region: string | null;
  /** Whether the next `play()` repeats it until it is stopped. */
  loop: boolean;
  readonly #owner: NodeState;
  readonly #def: AudioEmitterDef;
  #volume: number;
  #pitch: number;
  #voice: Voice | null = null;

  constructor(owner: NodeState, def: AudioEmitterDef) {
    this.#owner = owner;
    this.#def = def;
    this.clip = def.clip;
    this.region = def.region ?? null;
    this.loop = def.loop ?? false;
    this.#volume = def.volume ?? 1;
    this.#pitch = def.pitch ?? 1;
  }

  get volume(): number {
    return this.#volume;
  }

  set volume(volume: number) {
    this.#volume = Math.min(Math.max(volume, 0), 1);
    if (this.#voice !== null) this.#voice.volume = this.#volume;
  }

  /** 2 is an octave higher and twice as fast. */
  get pitch(): number {
    return this.#pitch;
  }

  set pitch(pitch: number) {
    this.#pitch = pitch;
    if (this.#voice !== null) this.#voice.pitch = pitch;
  }

  get playing(): boolean {
    return this.#voice?.playing ?? false;
  }

  /** Plays it from the start. What it played before is stopped. */
  play(): Voice {
    this.stop();
    const { bus, spatial = true, minDistance, maxDistance } = this.#def;
    this.#voice = Audio.play(this.clip, {
      ...{ volume: this.#volume, pitch: this.#pitch, loop: this.loop },
      ...(this.region !== null && { region: this.region }),
      ...(bus !== undefined && { bus }),
      ...(spatial && { at: this.#owner.node2D }),
      ...(minDistance !== undefined && { minDistance }),
      ...(maxDistance !== undefined && { maxDistance }),
    });
    return this.#voice;
  }

  /** Ends it, and fades it out first if seconds are given. */
  stop(fadeSeconds?: number): void {
    this.#voice?.stop(fadeSeconds);
    this.#voice = null;
  }

  enter(): void {
    if (this.#def.autoplay === true) this.play();
  }

  leave(): void {
    this.stop();
  }
}

export function makeEmitter(def: AudioEmitterDef, owner: NodeState, at: Place): AudioEmitter {
  const { minDistance = 2, maxDistance = 20 } = def;
  if (minDistance > maxDistance) {
    at.key('maxDistance').fail(`is ${maxDistance}, which is less than minDistance, ${minDistance}`);
  }
  return new AudioEmitter(owner, def);
}
