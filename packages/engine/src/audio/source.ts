/** What voices play. */
import type { Voice as ZvukVoice } from '@schmooky/zvuk';
import type { PlayingTracks } from './synced.ts';
import { leaveAt, type TempoMap } from './tempo.ts';
import type { GoToOptions, RegionSpan } from './types.ts';

/** What a voice plays: a whole clip, or regions of one. */
export interface Source {
  /** True when it has ended or was stopped. */
  readonly over: boolean;
  readonly ended: Promise<void>;
  /** Seconds since the start of the clip. */
  readonly time: number;
  readonly region: string | null;
  paused: boolean;
  setPitch(pitch: number): void;
  setPan(pan: number): void;
  /** Goes to another volume. `gain` is what the place in the world leaves of it. */
  fade(volume: number, gain: number, seconds: number): void;
  stop(fadeSeconds?: number): void;
  goTo(region: string | RegionSpan, options?: GoToOptions): void;
  /**
   * How many seconds to wait until the sound comes to the next of some places in its clip, such as the beats.
   * `placeAfter` says which one comes after a time. A sound that repeats begins again with the first.
   */
  secondsUntil(placeAfter: (time: number) => number): number;
}

/** A whole clip, which zvuk plays. */
export class ClipSource implements Source {
  readonly region = null;
  readonly #voice: ZvukVoice;
  readonly #loop: boolean;
  readonly #duration: number;
  readonly #now: () => number;
  #pitch: number;
  /** Where in the clip it was, and when. From there on it has gone on with the same pitch. */
  #mark: { readonly time: number; readonly at: number };

  /** It is at `from` at the moment `at`, on the clock of `now`. */
  constructor(voice: ZvukVoice, { loop, duration, pitch, from, at, now }: { loop: boolean; duration: number; pitch: number; from: number; at: number; now: () => number }) {
    this.#voice = voice;
    this.#loop = loop;
    this.#duration = duration;
    this.#pitch = pitch;
    this.#now = now;
    this.#mark = { time: from, at };
  }

  get over(): boolean {
    return this.#voice.isDone;
  }

  get ended(): Promise<void> {
    return this.#voice.ended;
  }

  get time(): number {
    const { time, at } = this.#mark;
    const passed = this.paused ? time : time + Math.max(this.#now() - at, 0) * this.#pitch;
    return this.#loop && this.#duration > 0 ? passed % this.#duration : Math.min(passed, this.#duration);
  }

  get paused(): boolean {
    return this.#voice.isPaused;
  }

  set paused(paused: boolean) {
    const { time } = this;
    if (paused) this.#voice.pause();
    else this.#voice.resume();
    this.#mark = { time, at: this.#now() };
  }

  setPitch(pitch: number): void {
    this.#mark = { time: this.time, at: Math.max(this.#now(), this.#mark.at) };
    this.#pitch = pitch;
    this.#voice.setPlaybackRate(pitch);
  }

  setPan(pan: number): void {
    this.#voice.spatializer?.setPan(pan);
  }

  fade(volume: number, gain: number, seconds: number): void {
    void this.#voice.fade({ to: volume * gain, duration: seconds });
  }

  stop(fadeSeconds?: number): void {
    this.#voice.stop(fadeSeconds === undefined ? {} : { fade: fadeSeconds });
  }

  goTo(): void {
    throw new Error('This sound plays its whole clip. To go to a part of it, give the clip regions in the Audio sheet, or start the sound with one');
  }

  secondsUntil(placeAfter: (time: number) => number): number {
    const { time } = this;
    const next = placeAfter(time);
    const wraps = this.#loop && next >= this.#duration;
    return ((wraps ? this.#duration + placeAfter(-Infinity) : next) - time) / this.#pitch;
  }
}

/** A clip with regions, or a part of a clip. */
export class RegionSource implements Source {
  readonly #tracks: PlayingTracks;
  readonly #tempo: (when: 'beat' | 'bar') => TempoMap | null;
  readonly #now: () => number;

  /** `tracks` has one track. `tempo` is asked when something has to wait for a beat. Null is for a clip whose tempo nobody has said. */
  constructor(tracks: PlayingTracks, { tempo, now }: { tempo: (when: 'beat' | 'bar') => TempoMap | null; now: () => number }) {
    this.#tracks = tracks;
    this.#tempo = tempo;
    this.#now = now;
  }

  get over(): boolean {
    return !this.#tracks.playing;
  }

  get ended(): Promise<void> {
    return this.#tracks.finished;
  }

  get time(): number {
    return this.#tracks.placeAt(this.#now());
  }

  get region(): string | null {
    return this.#tracks.region;
  }

  get paused(): boolean {
    return this.#tracks.paused;
  }

  set paused(paused: boolean) {
    this.#tracks.paused = paused;
  }

  setPitch(pitch: number): void {
    this.#tracks.speed = pitch;
  }

  setPan(pan: number): void {
    this.#tracks.tracks[0]!.pan = pan;
  }

  fade(volume: number, gain: number, seconds: number): void {
    this.#tracks.fadeTo(volume, seconds);
    this.#tracks.tracks[0]!.fadeTo(gain, seconds);
  }

  stop(fadeSeconds?: number): void {
    this.#tracks.stop(fadeSeconds);
  }

  goTo(region: string | RegionSpan, { when = 'now', loop }: GoToOptions = {}): void {
    this.#tracks.goTo(region, { ...(loop !== undefined && { loop }), leaveAt: leaveAt(when, this.#tempo) });
  }

  secondsUntil(placeAfter: (time: number) => number): number {
    return this.#tracks.secondsUntil(placeAfter);
  }
}
