import type { Voice as ZvukVoice } from '@schmooky/zvuk';
import type { Vec2 } from '../math.ts';
import type { Bus, SoundPlace, Voice } from './types.ts';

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
  readonly loop: boolean;
  /** Null for a sound that doesn't play. */
  readonly source: ZvukVoice | null;
  readonly volume: number;
  readonly pitch: number;
  /** Null for a sound that isn't in the world. */
  readonly reach: Reach | null;
  readonly heard: Heard;
  /** Seconds into the clip where it starts. */
  readonly from: number;
  /** When it starts, in seconds on the clock of `now`. */
  readonly startsAt: number;
  /** Until then the volume is on its way. */
  readonly fadedAt: number;
  readonly now: () => number;
}

export class PlayingVoice implements Voice {
  readonly clip: string;
  readonly bus: Bus;
  readonly duration: number;
  readonly #loop: boolean;
  readonly #source: ZvukVoice | null;
  readonly #reach: Reach | null;
  readonly #now: () => number;
  #volume: number;
  #pitch: number;
  #heard: Heard;
  #fadedAt: number;
  #stopped = false;
  /** Where in the clip it was, and when. From there on it has gone on with the same pitch. */
  #mark: { readonly time: number; readonly at: number };

  constructor(parts: VoiceParts) {
    this.clip = parts.clip;
    this.bus = parts.bus;
    this.duration = parts.duration;
    this.#loop = parts.loop;
    this.#source = parts.source;
    this.#volume = parts.volume;
    this.#pitch = parts.pitch;
    this.#reach = parts.reach;
    this.#heard = parts.heard;
    this.#fadedAt = parts.fadedAt;
    this.#now = parts.now;
    this.#mark = { time: parts.from, at: parts.startsAt };
  }

  get playing(): boolean {
    return this.#source !== null && !this.#stopped && !this.#source.isDone;
  }

  /** False while it waits for its start. */
  get started(): boolean {
    return this.#now() >= this.#mark.at;
  }

  get time(): number {
    if (this.#source === null) return 0;
    const { time, at } = this.#mark;
    const passed = this.paused ? time : time + Math.max(this.#now() - at, 0) * this.#pitch;
    return this.#loop && this.duration > 0 ? passed % this.duration : Math.min(passed, this.duration);
  }

  get paused(): boolean {
    return this.#source?.isPaused ?? false;
  }

  set paused(paused: boolean) {
    if (paused === this.paused) return;
    const time = this.time;
    if (paused) this.#source?.pause();
    else this.#source?.resume();
    this.#mark = { time, at: this.#now() };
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
    this.#mark = { time: this.time, at: Math.max(this.#now(), this.#mark.at) };
    this.#pitch = Math.max(pitch, 0.01);
    this.#source?.setPlaybackRate(this.#pitch);
  }

  get pan(): number {
    return this.#heard.pan;
  }

  set pan(pan: number) {
    this.#heard = { gain: this.#heard.gain, pan };
    this.#source?.spatializer?.setPan(pan);
  }

  get finished(): Promise<void> {
    return this.#source?.ended ?? Promise.resolve();
  }

  /**
   * How many seconds to wait until the sound is `every` seconds of its clip further, counted from
   * `first`. A sound that repeats begins to count again with its clip.
   */
  secondsUntil(first: number, every: number): number {
    const { time } = this;
    // A little later than now, or the beat that has just begun would count.
    const next = first + Math.max(Math.floor((time - first) / every + 1e-3) + 1, 0) * every;
    const wraps = this.#loop && next >= this.duration;
    return ((wraps ? this.duration + first : next) - time) / this.#pitch;
  }

  fadeTo(volume: number, seconds: number): void {
    this.#volume = clamp(volume, 0, 1);
    this.#fadedAt = this.#now() + seconds;
    void this.#source?.fade({ to: this.#volume * this.#heard.gain, duration: seconds });
  }

  stop(fadeSeconds?: number): void {
    this.#stopped = true;
    this.#source?.stop(fadeSeconds === undefined ? {} : { fade: fadeSeconds });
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
    this.#source?.spatializer?.setPan(heard.pan);
    void this.#source?.fade({ to: this.#volume * heard.gain, duration: GLIDE });
  }
}
