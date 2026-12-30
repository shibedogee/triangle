/** Clips that are read while they play, instead of all at once. */
import { Fader } from './fader.ts';
import type { Source } from './source.ts';
import type { ClipDef } from './types.ts';

/** A file that was opened, and not read any further yet. */
export interface Stream {
  readonly url: string;
  /** Seconds. */
  readonly duration: number;
}

const TYPES: Readonly<Record<string, string>> = { wav: 'audio/wav', ogg: 'audio/ogg', mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', webm: 'audio/webm' };

/** Has to be let go with `URL.revokeObjectURL`. */
export async function openStream(path: string, file: ArrayBuffer): Promise<Stream> {
  const type = TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()];
  const url = URL.createObjectURL(new Blob([file], type === undefined ? {} : { type }));
  const element = new Audio();
  element.preload = 'metadata';
  try {
    await new Promise<void>((resolve, reject) => {
      element.onloadedmetadata = () => resolve();
      element.onerror = () => reject(new Error(element.error?.message || 'The browser gave no reason'));
      element.src = url;
    });
    return { url, duration: element.duration };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    element.removeAttribute('src');
  }
}

/** How loud a clip is at a place in it, by its own fades. */
export function fadeAt(time: number, duration: number, { fadeIn = 0, fadeOut = 0 }: Pick<ClipDef, 'fadeIn' | 'fadeOut'>): number {
  const [start, end] = [fadeIn > 0 ? time / fadeIn : 1, fadeOut > 0 ? (duration - time) / fadeOut : 1];
  return Math.min(Math.max(Math.min(start, end), 0), 1);
}

export interface StreamOptions {
  readonly def: ClipDef;
  readonly input: AudioNode;
  /** With what the place in the world leaves of it. */
  readonly volume: number;
  readonly pan: number;
  readonly pitch: number;
  readonly loop: boolean;
  readonly fadeIn: number;
  /** Seconds into the clip. */
  readonly from: number;
  /** When to start, on the clock of the sound. */
  readonly at: number;
}

/** The browser's own player, whose sound goes through a bus. It stands still for as long as the sound of the game does. */
export class StreamSource implements Source {
  readonly region = null;
  readonly ended: Promise<void>;
  readonly #context: BaseAudioContext;
  readonly #element = new Audio();
  readonly #duration: number;
  readonly #loop: boolean;
  readonly #def: ClipDef;
  readonly #volume: Fader;
  /** The fades of the clip itself. */
  readonly #edge: GainNode;
  readonly #pan: StereoPannerNode;
  readonly #at: number;
  #finish: () => void = () => {};
  #timer: ReturnType<typeof setTimeout> | undefined;
  #paused = false;
  #over = false;

  constructor(context: AudioContext, { url, duration }: Stream, { def, input, volume, pan, pitch, loop, fadeIn, from, at }: StreamOptions) {
    this.#context = context;
    this.#duration = duration;
    this.#loop = loop;
    this.#def = def;
    this.#at = at;
    this.ended = new Promise((resolve) => (this.#finish = resolve));
    this.#volume = new Fader(context, fadeIn > 0 ? 0 : volume);
    if (fadeIn > 0) this.#volume.fadeTo(volume, fadeIn, at);
    this.#edge = new GainNode(context, { gain: fadeAt(from, duration, def) });
    this.#pan = new StereoPannerNode(context, { pan });
    const element = this.#element;
    element.src = url;
    element.loop = loop;
    element.preservesPitch = false;
    element.playbackRate = pitch;
    if (from > 0) element.currentTime = from;
    for (const event of ['playing', 'seeked', 'ratechange']) element.addEventListener(event, this.#shape);
    element.addEventListener('ended', this.#end);
    element.addEventListener('error', this.#end);
    new MediaElementAudioSourceNode(context, { mediaElement: element }).connect(this.#edge).connect(this.#volume.node).connect(this.#pan).connect(input);
    context.addEventListener('statechange', this.#go);
    this.#go();
  }

  /** Plays if it may. Before a gesture the browser refuses, and tells when that has changed. */
  readonly #go = (): void => {
    clearTimeout(this.#timer);
    if (this.#over) return;
    if (this.#context.state === 'closed') return this.#end();
    if (this.#paused || this.#context.state !== 'running') return this.#element.pause();
    const wait = this.#at - this.#context.currentTime;
    if (wait > 0) this.#timer = setTimeout(this.#go, wait * 1000);
    else this.#element.play().catch(() => {});
  };

  /** Lets the fades of the clip follow from where it is. */
  readonly #shape = (): void => {
    const { currentTime: now } = this.#context;
    const { currentTime: time, playbackRate } = this.#element;
    const { fadeIn = 0, fadeOut = 0 } = this.#def;
    const { gain } = this.#edge;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(fadeAt(time, this.#duration, this.#def), now);
    for (const place of [fadeIn, this.#duration - fadeOut, this.#duration]) {
      if (place > time) gain.linearRampToValueAtTime(fadeAt(place, this.#duration, this.#def), now + (place - time) / playbackRate);
    }
  };

  readonly #end = (): void => {
    if (this.#over) return;
    this.#over = true;
    clearTimeout(this.#timer);
    this.#context.removeEventListener('statechange', this.#go);
    this.#element.pause();
    this.#element.removeAttribute('src');
    this.#pan.disconnect();
    this.#finish();
  };

  get over(): boolean {
    return this.#over;
  }

  get time(): number {
    return this.#element.currentTime;
  }

  get paused(): boolean {
    return this.#paused;
  }

  set paused(paused: boolean) {
    this.#paused = paused;
    this.#go();
  }

  setPitch(pitch: number): void {
    this.#element.playbackRate = pitch;
  }

  setPan(pan: number): void {
    this.#pan.pan.value = pan;
  }

  fade(volume: number, gain: number, seconds: number): void {
    this.#volume.fadeTo(volume * gain, seconds);
  }

  stop(fadeSeconds = 0): void {
    this.#volume.fadeTo(0, fadeSeconds);
    // What stands still can't fade out.
    setTimeout(this.#end, this.#context.state === 'running' ? fadeSeconds * 1000 + 40 : 0);
  }

  goTo(): void {
    throw new Error('This sound plays its whole clip. To go to a part of it, give the clip regions in the Audio sheet, or start the sound with one');
  }

  secondsUntil(placeAfter: (time: number) => number): number {
    const { time } = this;
    const next = placeAfter(time);
    const wraps = this.#loop && next >= this.#duration;
    return ((wraps ? this.#duration + placeAfter(-Infinity) : next) - time) / this.#element.playbackRate;
  }
}
