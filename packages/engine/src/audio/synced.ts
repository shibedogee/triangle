import { Fader, SMOOTH, SOON } from './fader.ts';
import { distance, Playhead, type Section, type Step, WHOLE } from './playhead.ts';
import { atSample } from './regions.ts';
import type { Bus, LeaveOptions, RegionSpan, SyncedOptions, SyncedTrack, SyncedTracks } from './types.ts';

/**
 * Seconds between asking for something and the moment it counts from. All tracks have to know of it by
 * then, or some would be late.
 */
const LEAD = 0.06;
/**
 * Seconds in which a part of a clip begins and ends when it plays alone. Its sound is cut somewhere, which would click. This is
 * too short to take something off a drum.
 */
const EDGE = 0.002;
/** Seconds for which it is known where the song was. */
const MEMORY = 5;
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
  readonly start: number;
  /** When it was told to stop. Infinity if it wasn't, and goes on or ends with its clip. */
  end: number;
}

/** Where it goes next. */
interface Next {
  readonly section: Section;
  readonly repeats: boolean;
  /** The place at which it leaves. The end of the section that plays is as far as it can be. */
  readonly leave: number;
  /** Whether the two sections go over into each other for a moment, because the first is left in the middle. */
  readonly isSmooth: boolean;
  /** The moment in which it leaves, once the sound knows. */
  when: number | null;
}

/** How to play tracks, with what only the mixer itself says. */
export interface TracksOptions extends Omit<SyncedOptions, 'region'> {
  readonly section?: Section | undefined;
  /** Not before this moment on the clock of the sound. */
  readonly when?: number;
  /** Seconds between asking for something and the moment that it counts from. */
  readonly lead?: number;
  /** Told if there is nothing to hear where it should play. */
  readonly warn: (warning: Error) => void;
}

/**
 * Clips that play as one. All of them get each command for the same sample of the browser's sound, some
 * 60 ms ahead, and none is ever moved alone. So there is nothing that could drift apart.
 *
 * They play as a whole, or a section of them. Going from one section to the next at its end is planned to the sample
 * too, so nothing is heard of it.
 */
export class PlayingTracks implements SyncedTracks {
  readonly tracks: readonly Track[];
  readonly loaded: Promise<void>;
  readonly finished: Promise<void>;
  readonly #context: BaseAudioContext;
  /** The moment that is heard, on the clock of the sound. */
  readonly #heard: () => number;
  /** Finds a region of the clips. */
  readonly #find: (region: string | RegionSpan) => Section;
  readonly #lead: number;
  readonly #warn: (warning: Error) => void;
  readonly #head = new Playhead();
  /** Until the song has begun. */
  #fadeIn: number;
  #finish: () => void = () => {};
  #pieces: Piece[] = [];
  #state: 'loading' | 'ready' | 'ending' | 'over' = 'loading';
  #next: Next | null = null;
  #paused: boolean;
  #speed: number;
  #volume: number;
  /** Samples of the longest track. */
  #length = 0;
  #notBefore: number;
  /** While it fades out for good: until when. */
  #endsAt = Infinity;

  constructor(context: BaseAudioContext, heard: () => number, find: (region: string | RegionSpan) => Section, parts: readonly TrackParts[], options: TracksOptions) {
    const { volume = 1, speed = 1, loop = false, fadeIn = 0, delay = 0, section = WHOLE, paused = false, when = 0, lead = LEAD } = options;
    this.#context = context;
    this.#heard = heard;
    this.#find = find;
    this.#lead = lead;
    this.#warn = options.warn;
    this.#paused = paused;
    this.#speed = readSpeed(speed);
    this.#volume = between(checkNumber(volume, 'volume'), 0, 1);
    this.#fadeIn = fadeIn;
    this.#notBefore = when;
    const first = Math.max(checkNumber(options.from ?? 0, 'from'), section.from);
    this.#head.stand({ place: first - Math.max(checkNumber(delay, 'delay'), 0), section, repeats: loop, first });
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
    const { section, ...state } = this.#head.stateAt(0);
    const fitted = this.#fit(section);
    if (fitted === null) return this.#end();
    this.#head.stand({ ...state, section: fitted });
    if (this.#next !== null) this.#next = this.#fitted(this.#next);
    if (!this.#paused) this.#go();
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

  #whole(seconds: number): number {
    return atSample(seconds, this.#context.sampleRate);
  }

  /** As much of a section as there is, or null if there is nothing of it. */
  #fit({ name, from, to }: Section): Section | null {
    const fitted = { name, from: Math.max(this.#whole(from), 0), to: to < this.duration ? this.#whole(to) : this.duration };
    if (fitted.from < fitted.to) return fitted;
    if (this.#length > 0) this.#warn(new Error(`There is nothing of "${this.tracks[0]!.clip}" from ${from} to ${to} seconds${name === null ? '' : `, where its region "${name}" is`}`));
    return null;
  }

  #fitted(next: Next): Next | null {
    const section = this.#fit(next.section);
    return section && { ...next, section };
  }

  /** The start of a block that is far enough ahead. */
  #soon(): number {
    const { currentTime, sampleRate } = this.#context;
    return (Math.ceil(((currentTime + this.#lead) * sampleRate) / BLOCK) * BLOCK) / sampleRate;
  }

  /** Goes on from where it stands. */
  #go(): void {
    const at = Math.max(this.#soon(), this.#whole(this.#notBefore));
    this.#notBefore = 0;
    this.#head.jump(at, this.#pace, this.#head.stateAt(at));
    this.#begin(at);
  }

  /** Plays all tracks from where the song is at the moment `at`. */
  #begin(at: number): void {
    const { place, section, repeats, first } = this.#head.stateAt(at);
    const from = Math.max(place, first);
    const start = at + (from - place) / this.#pace;
    this.#pieces = this.#play(start, from, section, repeats, from > section.from ? SMOOTH : from > 0 ? EDGE : 0);
    if (this.#fadeIn > 0) for (const { whole } of this.tracks) whole.fadeTo(this.#volume, this.#fadeIn, start);
    this.#fadeIn = 0;
    this.#plan(at);
  }

  /** Plays a section from a place in it. `fade` is how many seconds it takes to be there. */
  #play(start: number, from: number, section: Section, repeats: boolean, fade: number): Piece[] {
    const { sampleRate } = this.#context;
    const at = this.#whole(start);
    const isWhole = section.to === this.duration;
    // What is left out after the end would click.
    const end = repeats || isWhole ? Infinity : this.#whole(start + (section.to - from) / this.#pace);
    return this.tracks.flatMap((track): Piece[] => {
      const buffer = repeats ? track.filled(Math.round(section.to * sampleRate)) : track.buffer;
      if (buffer === null || from >= buffer.duration || at >= end) return [];
      const source = new AudioBufferSourceNode(this.#context, { buffer, loop: repeats, loopStart: section.from, loopEnd: section.to, playbackRate: this.#pace });
      // In Firefox a trace of a sound with another speed comes before its start.
      const gain = new GainNode(this.#context, { gain: from > 0 || fade > 0 ? 0 : 1 });
      gain.gain.setValueAtTime(fade > 0 ? 0 : 1, at);
      if (fade > 0) gain.gain.linearRampToValueAtTime(1, at + fade);
      source.connect(gain).connect(track.input);
      source.start(at, this.#whole(from));
      if (end < Infinity) {
        if (end - at > fade + EDGE) {
          gain.gain.setValueAtTime(1, end - EDGE);
          gain.gain.linearRampToValueAtTime(0, end);
        }
        source.stop(end);
      }
      source.onended = () => gain.disconnect();
      return [{ source, gain, start: at, end }];
    });
  }

  /** Tells the sound where it goes next, and when. `at` is a moment from which on the sound can still be changed. */
  #plan(at: number): void {
    const next = this.#next;
    if (next === null || (next.when !== null && next.when <= at)) return;
    const { place, section, repeats } = this.#head.stateAt(at);
    const leave = Math.min(next.leave, section.to);
    const ahead = leave === section.to ? leave - place : (distance(place, leave, section, repeats) ?? 0);
    const when = Math.max(this.#whole(at + Math.max(ahead, 0) / this.#pace), at);
    this.#head.dropAfter(at);
    this.#head.goTo(when, next.section, next.repeats);
    next.when = when;
    for (const piece of this.#pieces) if (piece.end > at) this.#finishPiece(piece, when, next.isSmooth);
    this.#pieces = [...this.#pieces, ...this.#play(when, next.section.from, next.section, next.repeats, next.isSmooth ? SMOOTH : 0)];
  }

  /** Ends one piece at the moment `at`, or a bit later if it goes over into the next one. */
  #finishPiece(piece: Piece, at: number, isSmooth: boolean): void {
    const { source, gain, start } = piece;
    // One that hasn't begun is never heard.
    if (start >= at) {
      gain.disconnect();
      source.stop();
      return;
    }
    // It may have been told to end at its own end.
    const now = Math.max(this.#context.currentTime, start + SMOOTH);
    if (now < at) gain.gain.cancelScheduledValues(now);
    if (isSmooth) {
      gain.gain.cancelScheduledValues(at);
      gain.gain.setValueAtTime(1, at);
      gain.gain.linearRampToValueAtTime(0, at + SMOOTH);
    }
    piece.end = at + (isSmooth ? SMOOTH : 0);
    source.stop(piece.end);
  }

  /** Ends what plays now, from `at` on. */
  #cut(at: number): void {
    for (const piece of this.#pieces) if (piece.end > at) this.#finishPiece(piece, at, true);
    this.#pieces = [];
  }

  /** What is played after a change that the sound can't make while it runs. */
  #again(at: number): void {
    this.#cut(at);
    this.#begin(at);
  }

  /** Stands still where the player hears it now, or at another place in the same section. */
  #stand(place?: number): void {
    const state = this.#head.stateAt(this.#heard());
    if (this.#next !== null) this.#next.when = null;
    this.#head.stand(place === undefined ? state : { ...state, place, first: state.section.from });
  }

  /** Seconds since the start of the song, as the player hears it. Setting it goes there. */
  get time(): number {
    return this.placeAt(this.#heard());
  }

  set time(time: number) {
    checkNumber(time, 'time');
    if (!this.playing) return;
    const { section: { from, to }, repeats } = this.#head.stateAt(this.#heard());
    this.#stand(repeats && time >= to ? from + ((time - from) % (to - from)) : Math.min(time, to));
    if (!this.#runs) return;
    this.#cut(this.#soon());
    this.#go();
  }

  /** Where the song is at a moment of the clock of the sound. */
  placeAt(at: number): number {
    return this.#head.at(at);
  }

  /** The moment, on the clock of the sound, in which it comes to a place. Null if it doesn't for now. */
  whenAt(place: number): number | null {
    return this.#runs ? this.#head.whenAt(place, this.#context.currentTime) : null;
  }

  /**
   * How many seconds it takes until it comes to the next of some places, such as the beats. `placeAfter` says which one
   * comes after a place. What repeats begins again with its first.
   */
  secondsUntil(placeAfter: (place: number) => number): number {
    const { place, section: { from, to }, repeats } = this.#head.stateAt(this.#context.currentTime);
    const next = placeAfter(place);
    // One that is exactly where it begins counts too.
    const ahead = repeats && next >= to ? to - place + placeAfter(from - 0.01) - from : next - place;
    return ahead / this.#pace;
  }

  steps(after: number, until: number): readonly Step[] {
    return this.#head.steps(after, until);
  }

  get region(): string | null {
    return this.#head.stateAt(this.#heard()).section.name;
  }

  goTo(region: string | RegionSpan, { loop = this.loop, leaveAt }: LeaveOptions = {}): void {
    const section = this.#find(region);
    if (!this.playing) return;
    const isNow = leaveAt === undefined;
    const at = this.#runs ? this.#soon() : 0;
    const { place, section: present } = this.#runs ? this.#head.stateAt(at) : this.#head.stateAt(this.#heard());
    const leave = isNow ? place : leaveAt(place);
    const next: Next = { section, repeats: loop, leave, isSmooth: leave < present.to, when: null };
    this.#next = this.#state === 'loading' ? next : this.#fitted(next);
    if (this.#next === null) return;
    if (this.#runs) {
      // What was planned before is off.
      for (const piece of this.#pieces) if (piece.start > at) this.#finishPiece(piece, at, false);
      this.#pieces = this.#pieces.filter((piece) => piece.start <= at);
      this.#plan(at);
    } else if (isNow) {
      this.#head.stand({ place: this.#next.section.from, section: this.#next.section, repeats: loop, first: this.#next.section.from });
      this.#next = null;
    }
  }

  get paused(): boolean {
    return this.#paused;
  }

  set paused(paused: boolean) {
    if (paused === this.#paused) return;
    this.#paused = paused;
    if (this.#state !== 'ready') return;
    if (paused) {
      this.#cut(this.#context.currentTime + SOON);
      // It stops where the player hears it stop, so it goes on from there too.
      this.#stand();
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
    const { place, first } = this.#head.stateAt(at);
    this.#head.change(at, { speed: this.#pace });
    // What begins or ends at a moment does so at another one now. And Firefox clicks when it has to begin to
    // convert a sound that it has only copied so far, which a short fade hides.
    if (place < first || was === 1 || this.#next !== null || this.#pieces.some(({ end }) => end < Infinity)) {
      this.#again(at);
      return;
    }
    // Half a sample sooner, or rounding could put it off by a whole block.
    const change = at - 0.5 / this.#context.sampleRate;
    for (const { source } of this.#pieces) source.playbackRate.setValueAtTime(this.#pace, change);
  }

  get loop(): boolean {
    return this.#head.stateAt(this.#heard()).repeats;
  }

  set loop(loop: boolean) {
    if (loop === this.loop && this.#next === null) return;
    if (this.#next !== null) this.#next = { ...this.#next, repeats: loop };
    if (!this.#runs) {
      this.#head.stand({ ...this.#head.stateAt(this.#heard()), repeats: loop });
      return;
    }
    const at = this.#soon();
    this.#head.change(at, { repeats: loop });
    this.#again(at);
  }

  get volume(): number {
    return this.#volume;
  }

  set volume(volume: number) {
    this.fadeTo(volume, 0);
  }

  fadeTo(volume: number, seconds: number): void {
    this.#volume = between(checkNumber(volume, 'volume'), 0, 1);
    // One that still has to fade in does that to this volume.
    if (this.#fadeIn === 0) for (const { whole } of this.tracks) whole.fadeTo(this.#volume, seconds);
  }

  stop(fadeSeconds = 0): void {
    if (!this.playing) return;
    if (!this.#runs) {
      this.#stand();
      this.#end();
      return;
    }
    this.#stand();
    this.#state = 'ending';
    const { currentTime } = this.#context;
    this.#endsAt = currentTime + SOON + Math.max(fadeSeconds, SMOOTH);
    for (const { whole } of this.tracks) whole.fadeTo(0, fadeSeconds);
    for (const { source, end } of this.#pieces) if (end > this.#endsAt) source.stop(this.#endsAt);
  }

  /** Call in each frame. */
  update(): void {
    const heard = this.#heard();
    // What has passed can be asked for a while later.
    this.#head.forget(heard - MEMORY);
    if (this.#state === 'ending' && this.#context.currentTime >= this.#endsAt) this.#end();
    if (!this.#runs) return;
    if (this.#next !== null && this.#next.when !== null && heard >= this.#next.when) this.#next = null;
    this.#pieces = this.#pieces.filter(({ end }) => end > heard);
    const { place, section, repeats } = this.#head.stateAt(heard);
    if (this.#next === null && !repeats && place >= section.to) this.#end();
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
