import type { Vec2 } from '../math.ts';
import type { Source } from './source.ts';
import type { Bus, GoToOptions, RegionSpan, SoundPlace, Voice } from './types.ts';

/** Seconds in which a sound follows its place. Without them, moving would crackle. */
const GLIDE = 0.05;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Where a sound is in the world and how far it carries. */
export interface Reach {
  readonly at: SoundPlace | Readonly<Vec2>;
  readonly minDistance: number;
  readonly maxDistance: number;
}

/** How a sound arrives at the ear. */
export interface Heard {
  readonly gain: number;
  readonly pan: number;
}

export function hear({ at, minDistance, maxDistance }: Reach, ear: Readonly<Vec2>): Heard {
  const { x, y } = 'worldPosition' in at ? at.worldPosition : at;
  const beyond = Math.hypot(x - ear.x, y - ear.y) - minDistance;
  return {
    gain: 1 - clamp(beyond / Math.max(maxDistance - minDistance, 1e-6), 0, 1),
    pan: clamp((x - ear.x) / Math.max(maxDistance, 1e-6), -1, 1),
  };
}

export interface VoiceParts {
  readonly clip: string;
  readonly bus: Bus;
  readonly duration: number;
  readonly loops: boolean;
  /** Null for a sound that doesn't play. */
  readonly source: Source | null;
  readonly volume: number;
  readonly pitch: number;
  /** When a bus is full, higher ones push out lower ones. */
  readonly priority: number;
  /** Null for a sound that isn't in the world. */
  readonly reach: Reach | null;
  readonly heard: Heard;
  /** Until then the volume is on its way, in seconds on the clock of `now`. */
  readonly fadedAt: number;
  readonly now: () => number;
}

export class PlayingVoice implements Voice {
  readonly clip: string;
  readonly bus: Bus;
  readonly duration: number;
  /** Whether it was started to repeat. */
  readonly loops: boolean;
  readonly priority: number;
  readonly #source: Source | null;
  readonly #reach: Reach | null;
  readonly #now: () => number;
  #volume: number;
  #pitch: number;
  #heard: Heard;
  #fadedAt: number;
  #stopped = false;

  constructor(parts: VoiceParts) {
    this.clip = parts.clip;
    this.bus = parts.bus;
    this.duration = parts.duration;
    this.loops = parts.loops;
    this.priority = parts.priority;
    this.#source = parts.source;
    this.#volume = parts.volume;
    this.#pitch = parts.pitch;
    this.#reach = parts.reach;
    this.#heard = parts.heard;
    this.#fadedAt = parts.fadedAt;
    this.#now = parts.now;
  }

  get playing(): boolean {
    return this.#source !== null && !this.#stopped && !this.#source.over;
  }

  get time(): number {
    return this.#source?.time ?? 0;
  }

  get region(): string | null {
    return this.#source?.region ?? null;
  }

  goTo(region: string | RegionSpan, options?: GoToOptions): void {
    if (this.playing) this.#source!.goTo(region, options);
  }

  get paused(): boolean {
    return this.#source?.paused ?? false;
  }

  set paused(paused: boolean) {
    if (this.#source !== null && paused !== this.paused) this.#source.paused = paused;
  }

  get volume(): number {
    return this.#volume;
  }

  set volume(volume: number) {
    this.fadeTo(volume, 0);
  }

  get pitch(): number {
    return this.#pitch;
  }

  set pitch(pitch: number) {
    this.#pitch = Math.max(pitch, 0.01);
    this.#source?.setPitch(this.#pitch);
  }

  get pan(): number {
    return this.#heard.pan;
  }

  set pan(pan: number) {
    this.#heard = { gain: this.#heard.gain, pan };
    this.#source?.setPan(pan);
  }

  get finished(): Promise<void> {
    return this.#source?.ended ?? Promise.resolve();
  }

  /** How many seconds to wait until the sound comes to the next of some places in its clip. `Source` has more about it. */
  secondsUntil(placeAfter: (time: number) => number): number {
    return this.#source?.secondsUntil(placeAfter) ?? 0;
  }

  fadeTo(volume: number, seconds: number): void {
    this.#volume = clamp(volume, 0, 1);
    this.#fadedAt = this.#now() + seconds;
    this.#source?.fade(this.#volume, this.#heard.gain, seconds);
  }

  stop(fadeSeconds?: number): void {
    this.#stopped = true;
    this.#source?.stop(fadeSeconds);
  }

  /** Makes a sound in the world louder or quieter as it and the ear move. */
  follow(ear: Readonly<Vec2>): void {
    const reach = this.#reach;
    if (reach === null || !this.playing || this.#now() < this.#fadedAt) return;
    // What is left of a node that is gone is heard where the node was last.
    if ('alive' in reach.at && !reach.at.alive) return;
    const { gain, pan } = this.#heard;
    const heard = hear(reach, ear);
    if (Math.abs(heard.gain - gain) + Math.abs(heard.pan - pan) < 0.005) return;
    this.#heard = heard;
    this.#source?.setPan(heard.pan);
    this.#source?.fade(this.#volume, heard.gain, GLIDE);
  }
}

/** Which of the voices on a bus has to go for one more: the least important, or else the oldest. Null if all count more. */
export function leastOf(voices: readonly PlayingVoice[], priority: number): PlayingVoice | null {
  const least = voices.toSorted((one, other) => one.priority - other.priority)[0];
  return least === undefined || least.priority > priority ? null : least;
}
