import type { AudioSystem, PlayOptions, SyncedOptions, SyncedTrack, SyncedTracks, Voice } from '../audio/types.ts';
import { type Tempo, TempoMap } from '../audio/tempo.ts';
import { NameError } from '../errors.ts';
import { current } from './running.ts';
import { Signal, type Unsubscribe } from './signal.ts';

/** How to play a song. */
export interface SongOptions extends SyncedOptions {
  /** Default that of the first clip that has one in the project. */
  readonly tempo?: Tempo;
}

/** How to play a sound at a place of a song. */
export type SongSoundOptions = Omit<PlayOptions, 'at' | 'delay' | 'when'>;

/** Sounds are handed to the browser this many seconds ahead, so that a slow frame doesn't make them late. */
const AHEAD = 0.3;

/** A sound that waits for its place in a song. */
interface Cue {
  readonly place: number;
  readonly clip: string;
  readonly options: SongSoundOptions;
  /** Set once the browser has it. */
  given: { readonly voice: Voice; readonly when: number } | null;
}

/** Something that listeners are told when the song gets there. */
interface Mark {
  readonly time: number;
  readonly tell: () => void;
}

/**
 * Tracks that play as one, with a clock that counts their beats. `time` is what the player hears in this
 * frame, and not what the browser mixes, which is some hundredths of a second ahead.
 */
export class Song {
  readonly #audio: AudioSystem;
  readonly #tracks: SyncedTracks;
  readonly #tempo: TempoMap | null;
  readonly #beats = new Map<number, Signal<number>>();
  readonly #bars = new Signal<number>();
  readonly #cues = new Set<Cue>();
  /** Beats before this place have been told. */
  #told: number;
  /** Counts how often it went to another place. */
  #jumps = 0;

  constructor(audio: AudioSystem, tracks: SyncedTracks, tempo: Tempo | null) {
    this.#audio = audio;
    this.#tracks = tracks;
    this.#tempo = tempo && new TempoMap(tempo);
    this.#told = tracks.time;
  }

  get tracks(): readonly SyncedTrack[] {
    return this.#tracks.tracks;
  }

  /** The track with this name, clip, or file. */
  track(name: string): SyncedTrack {
    const { tracks } = this;
    const found =
      tracks.find((track) => track.name === name) ??
      tracks.find(({ clip }) => clip === name || clip.endsWith(`/${name}`));
    if (found !== undefined) return found;
    const known = tracks.map((track) => track.name);
    throw new NameError(`This song has no track "${name}". Its tracks are: ${known.join(', ')}`, 'track', name, known);
  }

  get loaded(): Promise<void> {
    return this.#tracks.loaded;
  }

  get playing(): boolean {
    return this.#tracks.playing;
  }

  get finished(): Promise<void> {
    return this.#tracks.finished;
  }

  get duration(): number {
    return this.#tracks.duration;
  }

  get time(): number {
    return this.#tracks.time;
  }

  set time(time: number) {
    this.#tracks.time = time;
    this.#told = this.#tracks.time;
    this.#jumps += 1;
    this.#moved();
  }

  get paused(): boolean {
    return this.#tracks.paused;
  }

  set paused(paused: boolean) {
    this.#tracks.paused = paused;
    this.#moved();
  }

  get speed(): number {
    return this.#tracks.speed;
  }

  set speed(speed: number) {
    this.#tracks.speed = speed;
    this.#moved();
  }

  get loop(): boolean {
    return this.#tracks.loop;
  }

  set loop(loop: boolean) {
    this.#tracks.loop = loop;
    this.#moved();
  }

  get volume(): number {
    return this.#tracks.volume;
  }

  set volume(volume: number) {
    this.#tracks.volume = volume;
  }

  fadeTo(volume: number, seconds: number): void {
    this.#tracks.fadeTo(volume, seconds);
  }

  stop(fadeSeconds?: number): void {
    this.#tracks.stop(fadeSeconds);
    this.#takeBack();
    this.#cues.clear();
  }

  // Beats

  #counted(): TempoMap {
    if (this.#tempo !== null) return this.#tempo;
    const { clip } = this.tracks[0]!;
    throw new Error(`"${clip}" has no tempo. Set its beats per minute in the Audio sheet, or give Audio.playSynced a tempo`);
  }

  get beat(): number {
    return this.#counted().beatAt(this.time);
  }

  get bar(): number {
    return this.#counted().barAt(this.beat);
  }

  get bpm(): number {
    return this.#counted().bpmAt(this.time);
  }

  beatToTime(beat: number): number {
    return this.#counted().timeOf(beat);
  }

  timeToBeat(time: number): number {
    return this.#counted().beatAt(time);
  }

  onBeat(listener: (beat: number) => void, every = 1): Unsubscribe {
    this.#counted();
    if (!(every > 0 && Number.isFinite(every))) throw new RangeError(`onBeat needs every how many beats, not ${every}`);
    let signal = this.#beats.get(every);
    if (signal === undefined) this.#beats.set(every, (signal = new Signal()));
    return signal.on(listener);
  }

  onBar(listener: (bar: number) => void): Unsubscribe {
    this.#counted();
    return this.#bars.on(listener);
  }

  #marks(from: number, to: number): Mark[] {
    const tempo = this.#counted();
    const marks: Mark[] = [];
    if (this.#bars.used) {
      for (const bar of tempo.barsBetween(from, to)) marks.push({ time: tempo.timeOfBar(bar), tell: () => this.#bars.emit(bar) });
    }
    for (const [every, signal] of this.#beats) {
      if (!signal.used) continue;
      for (const beat of tempo.beatsBetween(from, to, every)) marks.push({ time: tempo.timeOf(beat), tell: () => signal.emit(beat) });
    }
    // Those at the same time stay as they are: the bar first.
    return marks.sort((one, other) => one.time - other.time);
  }

  #tellBeats(): void {
    const { time, duration } = this;
    const from = this.#told;
    const isRound = this.loop && from - time > duration / 2;
    // The clock may be put back a little when the sound has stumbled. Nothing is told twice then.
    if (time <= from && !isRound) return;
    this.#told = time;
    if (this.#tempo === null) return;
    const jumps = this.#jumps;
    const marks = isRound ? [...this.#marks(from, duration), ...this.#marks(0, time)] : this.#marks(from, time);
    for (const { tell } of marks) {
      tell();
      if (this.#jumps !== jumps) return;
    }
  }

  /** Where the song was when something happened, as the player heard it. */
  timeOf({ time }: { readonly time: number }): number {
    return this.#tracks.placeAt(this.#audio.heardAt(time * 1000));
  }

  // Sounds

  /** Plays a sound when the song gets to a place. Returns what calls it off. */
  playAt(time: number, clip: string, options: SongSoundOptions = {}): () => void {
    if (!Number.isFinite(time)) throw new TypeError(`playAt needs a time in seconds, not ${time}`);
    const cue: Cue = { place: time, clip: current('A song').assets.resolve(clip), options, given: null };
    this.#cues.add(cue);
    this.#giveSounds();
    return () => {
      if (!this.#cues.delete(cue)) return;
      cue.given?.voice.stop(0);
    };
  }

  #giveSounds(): void {
    if (this.#cues.size === 0 || !this.#audio.unlocked || !this.playing) return;
    const { time } = this.#audio;
    for (const cue of this.#cues) {
      if (cue.given !== null) {
        if (cue.given.when <= time) this.#cues.delete(cue);
        continue;
      }
      const when = this.#tracks.whenAt(cue.place);
      if (when === null || when > time + AHEAD) continue;
      cue.given = { voice: this.#audio.play(cue.clip, { ...cue.options, when }), when };
    }
  }

  /** Stops what the browser has and hasn't begun to play. */
  #takeBack(): void {
    const { time } = this.#audio;
    for (const cue of this.#cues) {
      if (cue.given === null || cue.given.when <= time) continue;
      cue.given.voice.stop(0);
      cue.given = null;
    }
  }

  /** Its places are at other times now. */
  #moved(): void {
    this.#takeBack();
    this.#giveSounds();
  }

  /** Call in each frame, once the sound knows its time. */
  update(): void {
    this.#giveSounds();
    this.#tellBeats();
  }
}

/** The songs of one game. */
export class SongList {
  readonly #songs = new Set<Song>();

  add(song: Song): Song {
    this.#songs.add(song);
    return song;
  }

  update(): void {
    for (const song of this.#songs) {
      // One that has ended has some last beats to tell.
      const isOver = !song.playing;
      song.update();
      if (isOver) this.#songs.delete(song);
    }
  }

  /** For a game that starts over. */
  clear(): void {
    this.#songs.clear();
  }
}
