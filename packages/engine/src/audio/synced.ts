import { Fader, SMOOTH, SOON } from './fader.ts';
import { Playhead } from './playhead.ts';
import type { Bus, SyncedOptions, SyncedTrack, SyncedTracks } from './types.ts';

/**
 * Seconds between asking for something and the moment it counts from. All tracks have to know of it by
 * then, or some would be late.
 */
const LEAD = 0.06;
/** Browsers change the speed of a sound only at every 128th sample. */
const BLOCK = 128;
const SPEEDS = [0.1, 8] as const;

const between = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

const checkNumber = (value: number, what: string): number => {
  if (!Number.isFinite(value)) throw new TypeError(`The ${what} of a song must be a number, not ${value}`);
  return value;
};

/** One track as `playSynced` was told of it. */
export interface TrackParts {
  readonly clip: string;
  readonly name: string;
  readonly bus: Bus;
  /** Where the sound of the bus comes in. */
  readonly input: AudioNode;
  readonly volume: number;
  readonly pan: number;
  readonly muted: boolean;
  /** Null if the clip can't be played, which has been reported. */
  readonly load: () => AudioBuffer | null | Promise<AudioBuffer | null>;
}

/** A track that can be turned down by itself. It is never paused or moved alone. */
class Track implements SyncedTrack {
  readonly clip: string;
  readonly name: string;
  readonly bus: Bus;
  buffer: AudioBuffer | null = null;
  readonly #volume: Fader;
  readonly #open: Fader;
  /** The volume of the whole song. */
  readonly whole: Fader;
  readonly #pan: StereoPannerNode;

  constructor(context: BaseAudioContext, { clip, name, bus, input, volume, pan, muted }: TrackParts, whole: number) {
    this.clip = clip;
    this.name = name;
    this.bus = bus;
    this.#volume = new Fader(context, between(volume, 0, 1));
    this.#open = new Fader(context, muted ? 0 : 1);
    this.whole = new Fader(context, whole);
    this.#pan = new StereoPannerNode(context, { pan: between(pan, -1, 1) });
    this.input.connect(this.#open.node).connect(this.whole.node).connect(this.#pan).connect(input);
  }

  get input(): AudioNode {
    return this.#volume.node;
  }

  get volume(): number {
    return this.#volume.goal;
  }

  set volume(volume: number) {
    this.fadeTo(volume, 0);
  }

  get muted(): boolean {
    return this.#open.goal === 0;
  }

  set muted(muted: boolean) {
    if (muted !== this.muted) this.#open.fadeTo(muted ? 0 : 1);
  }

  get pan(): number {
    return this.#pan.pan.value;
  }

  set pan(pan: number) {
    this.#pan.pan.value = between(checkNumber(pan, 'pan'), -1, 1);
  }

  fadeTo(volume: number, seconds: number): void {
    this.#volume.fadeTo(between(checkNumber(volume, 'volume'), 0, 1), seconds);
  }

  /** What to play so that it is `length` samples long. A shorter one would repeat too soon. */
  filled(length: number): AudioBuffer | null {
    const { buffer } = this;
    if (buffer === null || buffer.length >= length) return buffer;
    const { numberOfChannels, sampleRate } = buffer;
    const whole = new AudioBuffer({ length, numberOfChannels, sampleRate });
    for (let channel = 0; channel < numberOfChannels; channel++) whole.copyToChannel(buffer.getChannelData(channel), channel);
    return (this.buffer = whole);
  }

  disconnect(): void {
    this.#pan.disconnect();
  }
}

/** One track from one start to the next stop. */
interface Piece {
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
}

/**
 * Clips that play as one. All of them get each command for the same sample of the browser's sound, some
 * 60 ms ahead, and none is ever moved alone. So there is nothing that could drift apart.
 */
export class PlayingTracks implements SyncedTracks {
  readonly tracks: readonly Track[];
  readonly loaded: Promise<void>;
  readonly finished: Promise<void>;
  readonly #context: BaseAudioContext;
  /** The moment that is heard, on the clock of the sound. */
  readonly #heard: () => number;
  readonly #head = new Playhead();
  readonly #fadeIn: number;
  #finish: () => void = () => {};
  #pieces: readonly Piece[] = [];
  #state: 'loading' | 'ready' | 'ending' | 'over' = 'loading';
  #paused: boolean;
  #loop: boolean;
  #speed: number;
  #volume: number;
  /** Samples of the longest track. */
  #length = 0;
  /** Nothing is heard before this place. */
  #first: number;
  /** While it fades out for good: until when. */
  #endsAt = Infinity;

  constructor(context: BaseAudioContext, heard: () => number, parts: readonly TrackParts[], options: SyncedOptions) {
    const { volume = 1, speed = 1, loop = false, fadeIn = 0, delay = 0, from = 0, paused = false } = options;
    this.#context = context;
    this.#heard = heard;
    this.#paused = paused;
    this.#loop = loop;
    this.#speed = readSpeed(speed);
    this.#volume = between(checkNumber(volume, 'volume'), 0, 1);
    this.#fadeIn = fadeIn;
    this.#first = Math.max(checkNumber(from, 'from'), 0);
    this.#head.stand(this.#first - Math.max(checkNumber(delay, 'delay'), 0));
    this.tracks = parts.map((each) => new Track(context, each, fadeIn > 0 ? 0 : this.#volume));
    this.finished = new Promise((resolve) => (this.#finish = resolve));

    const loading = parts.map(({ load }) => load());
    // What is there already starts at once, and not a moment later.
    const there = loading.filter((each): each is AudioBuffer | null => !(each instanceof Promise));
    if (there.length === loading.length) this.loaded = Promise.resolve(this.#ready(there));
    else this.loaded = Promise.all(loading).then((buffers) => this.#ready(buffers));
  }

  #ready(buffers: readonly (AudioBuffer | null)[]): void {
    if (this.#state !== 'loading') return;
    this.#state = 'ready';
    this.tracks.forEach((track, index) => (track.buffer = buffers[index]!));
    this.#length = Math.max(...buffers.map((buffer) => buffer?.length ?? 0), 0);
    if (this.#length === 0) return this.#end();
    if (this.#loop) this.#head.repeat(this.duration, 0);
    if (!this.#paused) this.#go();
    if (this.#fadeIn > 0) for (const { whole } of this.tracks) whole.fadeTo(this.#volume, this.#fadeIn + LEAD);
  }

  /** Seconds of the longest track. 0 until all are loaded. */
  get duration(): number {
    return this.#length / this.#context.sampleRate;
  }

  get playing(): boolean {
    return this.#state === 'loading' || this.#state === 'ready';
  }

  /** Whether there is sound that commands have to reach. */
  get #runs(): boolean {
    return this.#state === 'ready' && !this.#paused;
  }

  /** The speed that the browser really plays. */
  get #pace(): number {
    return exactSpeed(this.#speed, this.#context.sampleRate);
  }

  /** The start of a block that is far enough ahead. */
  #soon(): number {
    const { currentTime, sampleRate } = this.#context;
    return (Math.ceil(((currentTime + LEAD) * sampleRate) / BLOCK) * BLOCK) / sampleRate;
  }

  /** Goes on from where it stands. */
  #go(): void {
    const at = this.#soon();
    const place = this.#head.at(at);
    this.#head.jump(at, place, this.#pace);
    this.#begin(at, place);
  }

  /** Plays all tracks from `place` on, at the moment `at`. */
  #begin(at: number, place: number): void {
    const { sampleRate } = this.#context;
    const from = Math.max(place, this.#first);
    const start = at + (from - place) / this.#pace;
    this.#pieces = this.tracks.flatMap((track) => {
      const buffer = this.#loop ? track.filled(this.#length) : track.buffer;
      if (buffer === null || from >= buffer.duration) return [];
      const source = new AudioBufferSourceNode(this.#context, { buffer, loop: this.#loop, playbackRate: this.#pace });
      // In Firefox a trace of a sound with another speed comes before its start.
      const gain = new GainNode(this.#context, { gain: from > 0 ? 0 : 1 });
      if (from > 0) {
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(1, start + SMOOTH);
      }
      source.connect(gain).connect(track.input);
      // Whole samples, so that the browser doesn't have to work out what is between them.
      source.start(Math.round(start * sampleRate) / sampleRate, Math.round(from * sampleRate) / sampleRate);
      source.onended = () => gain.disconnect();
      return [{ source, gain }];
    });
  }

  /** Ends what plays now, from `at` on. */
  #cut(at: number): void {
    for (const { source, gain } of this.#pieces) {
      gain.gain.cancelScheduledValues(at);
      gain.gain.setValueAtTime(1, at);
      gain.gain.linearRampToValueAtTime(0, at + SMOOTH);
      source.stop(at + SMOOTH);
    }
    this.#pieces = [];
  }

  /** What is played after a change that the sound can't make while it runs. */
  #again(): void {
    const at = this.#soon();
    this.#cut(at);
    this.#begin(at, this.#head.at(at));
  }

  /** Seconds since the start of the song, as the player hears it. Setting it goes there. */
  get time(): number {
    return this.placeAt(this.#heard());
  }

  set time(time: number) {
    checkNumber(time, 'time');
    if (!this.playing) return;
    this.#first = 0;
    const end = this.#state === 'loading' ? Infinity : this.duration;
    this.#head.stand(this.#loop && time >= end ? time % end : Math.min(time, end));
    if (!this.#runs) return;
    this.#cut(this.#soon());
    this.#go();
  }

  /** Where the song is at a moment of the clock of the sound. */
  placeAt(at: number): number {
    const place = this.#head.at(at);
    return this.#loop || this.#state === 'loading' ? place : Math.min(place, this.duration);
  }

  /** The moment, on the clock of the sound, in which it comes to a place. Null if it doesn't for now. */
  whenAt(place: number): number | null {
    return this.#runs ? this.#head.whenAt(place, this.#context.currentTime) : null;
  }

  get paused(): boolean {
    return this.#paused;
  }

  set paused(paused: boolean) {
    if (paused === this.#paused) return;
    // It stops where the player hears it stop, so it goes on from there too.
    const place = this.time;
    this.#paused = paused;
    if (this.#state !== 'ready') return;
    if (paused) {
      this.#cut(this.#context.currentTime + SOON);
      this.#head.stand(place);
    } else {
      this.#go();
    }
  }

  get speed(): number {
    return this.#speed;
  }

  set speed(speed: number) {
    const next = readSpeed(speed);
    if (next === this.#speed) return;
    const was = this.#speed;
    this.#speed = next;
    if (!this.#runs) return;
    const at = this.#soon();
    const place = this.#head.at(at);
    this.#head.setSpeed(at, this.#pace);
    // Tracks that haven't begun yet begin at another moment now. And Firefox clicks when it has to begin to
    // convert a sound that it has only copied so far, which a short fade hides.
    if (place < this.#first || was === 1) {
      this.#cut(at);
      this.#begin(at, place);
      return;
    }
    // Half a sample sooner, or rounding could put it off by a whole block.
    const change = at - 0.5 / this.#context.sampleRate;
    for (const { source } of this.#pieces) source.playbackRate.setValueAtTime(this.#pace, change);
  }

  get loop(): boolean {
    return this.#loop;
  }

  set loop(loop: boolean) {
    if (loop === this.#loop) return;
    this.#loop = loop;
    if (this.#state !== 'ready') return;
    this.#head.repeat(loop ? this.duration : null, this.#heard());
    if (this.#runs) this.#again();
  }

  get volume(): number {
    return this.#volume;
  }

  set volume(volume: number) {
    this.fadeTo(volume, 0);
  }

  fadeTo(volume: number, seconds: number): void {
    this.#volume = between(checkNumber(volume, 'volume'), 0, 1);
    for (const { whole } of this.tracks) whole.fadeTo(this.#volume, seconds);
  }

  stop(fadeSeconds = 0): void {
    if (!this.playing) return;
    const place = this.time;
    if (!this.#runs) this.#end();
    else {
      this.#state = 'ending';
      this.#endsAt = this.#context.currentTime + SOON + Math.max(fadeSeconds, SMOOTH);
      for (const { whole } of this.tracks) whole.fadeTo(0, fadeSeconds);
      for (const { source } of this.#pieces) source.stop(this.#endsAt);
    }
    this.#head.stand(place);
  }

  /** Call in each frame. */
  update(): void {
    const heard = this.#heard();
    // A press of a key can be asked for a while later.
    this.#head.forget(heard - 1);
    if (this.#state === 'ending' && this.#context.currentTime >= this.#endsAt) this.#end();
    if (this.#runs && !this.#loop && this.#head.at(heard) >= this.duration) this.#end();
  }

  #end(): void {
    if (this.#state === 'over') return;
    this.#state = 'over';
    for (const track of this.tracks) track.disconnect();
    this.#pieces = [];
    this.#finish();
  }

  /** True once nothing of it is left. */
  get over(): boolean {
    return this.#state === 'over';
  }
}

const readSpeed = (speed: number): number => between(checkNumber(speed, 'speed'), ...SPEEDS);

/**
 * The nearest speed that every browser plays exactly. Firefox makes a whole number of samples per second
 * out of the sound, so another speed would be off by some milliseconds at the end of a long song.
 */
const exactSpeed = (speed: number, rate: number): number => rate / Math.round(rate / speed);
