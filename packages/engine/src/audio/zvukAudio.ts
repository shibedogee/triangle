import { createEngine, type Engine, type Sound } from '@schmooky/zvuk';
import type { Vec2 } from '../math.ts';
import { LoadError, NameError } from '../errors.ts';
import { type Channel, findBus, LOUDEST, MixerBus, MixerMaster } from './bus.ts';
import { CEILING, LIMITER_DELAY } from './effects.ts';
import { EffectsInsert, loadEffects } from './effectsInsert.ts';
import type { EffectState } from './effects.worklet.ts';
import { HeardClock } from './heard-clock.ts';
import { insertOnMaster, openMaster } from './master.ts';
import { SilentAudio } from './silent-audio.ts';
import { findRegion, hasRegions, marksOf, RegionWatch } from './regions.ts';
import { Route } from './route.ts';
import { ClipSource, RegionSource, type Source } from './source.ts';
import { fadeAt, openStream, type Stream, StreamSource } from './stream.ts';
import type { Section } from './playhead.ts';
import { PlayingTracks, type TrackParts, type TracksOptions } from './synced.ts';
import { TempoMap, tempoOf } from './tempo.ts';
import type {
  AudioOptions,
  AudioSystem,
  Bus,
  BusDef,
  ClipDef,
  DuckDef,
  MasterBus,
  MixerDef,
  MusicOptions,
  PlayOptions,
  RegionPassed,
  RegionSpan,
  Sounding,
  SoundPlace,
  SyncedOptions,
  SyncedTrackDef,
  SyncedTracks,
  Voice,
} from './types.ts';
import { hear, leastOf, PlayingVoice } from './voice.ts';

/** What a player does that makes browsers allow sound. */
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const;

const DEFAULT_VOICES = 16;
/**
 * A single sound is there this many seconds after it was asked for. Nothing has to be in step with it, so it needn't wait
 * longer. What Firefox is asked for begins 19 to 40 ms later, and then its end would be cut off. It is the
 * one that tells of no base latency, and has to wait as long as songs do.
 */
const VOICE_LEAD = 0.01;
const voiceLead = ({ baseLatency }: AudioContext): { readonly lead?: number } => (baseLatency > 0 ? { lead: VOICE_LEAD } : {});

const ignore = (): void => {};

const logWarning = ({ message }: Error): void => console.warn(message);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** `amount` is how far from `value` the result can be. */
const varied = (value: number, amount = 0): number => value + (Math.random() * 2 - 1) * amount;

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');

/** How many voices a bus takes. Of equally important ones, the oldest has to go first. */
const limitOf = (max: number) => ({ max, steal: 'lowest-priority' as const });

/** Takes off what a file has after its end. */
function cutTo(buffer: AudioBuffer, seconds: number | undefined, context: BaseAudioContext): AudioBuffer {
  const length = seconds === undefined ? buffer.length : Math.max(Math.round(seconds * buffer.sampleRate), 1);
  if (length >= buffer.length) return buffer;
  const cut = context.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) cut.copyToChannel(buffer.getChannelData(channel).subarray(0, length), channel);
  return cut;
}

/** Takes the fades of a clip into its samples, so that they are heard in the same way however it is played. */
function shape(buffer: AudioBuffer, def: ClipDef): void {
  const { fadeIn = 0, fadeOut = 0 } = def;
  const { length, sampleRate, duration } = buffer;
  const [start, end] = [Math.min(Math.ceil(fadeIn * sampleRate), length), Math.max(length - Math.ceil(fadeOut * sampleRate), 0)];
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < length; index++) {
      if (index === start && end > start) index = end;
      if (index < length) data[index]! *= fadeAt(index / sampleRate, duration, def);
    }
  }
}

/**
 * Whether a clip is read while it plays. One with regions isn't, since they need the exact sample. A native game reads
 * all of them at the start, since the player for that is a part of browsers.
 */
const isStreamed = (def: ClipDef = {}): boolean => def.stream === true && !hasRegions(def) && typeof HTMLAudioElement === 'function';

/** Loads what the game plays, once per file. What fails is reported as a warning. */
class Sounds {
  readonly #engine: Engine;
  readonly #loadFile: AudioOptions['loadFile'];
  readonly #secondsOf: AudioOptions['secondsOf'];
  readonly #clips: MixerDef['clips'];
  readonly #warn: (warning: Error) => void;
  readonly #loading = new Map<string, Promise<void>>();
  readonly #ready = new Map<string, Sound>();
  readonly #streams = new Map<string, Stream>();
  readonly #buffers = new Map<string, AudioBuffer>();
  /** Streamed clips that something needs as a whole. */
  readonly #reading = new Map<string, Promise<void>>();

  constructor(engine: Engine, { loadFile, secondsOf, mixer }: AudioOptions, warn: (warning: Error) => void) {
    this.#engine = engine;
    this.#loadFile = loadFile;
    this.#secondsOf = secondsOf;
    this.#clips = mixer.clips;
    this.#warn = warn;
  }

  get(path: string): Sound | undefined {
    return this.#ready.get(path);
  }

  stream(path: string): Stream | undefined {
    return this.#streams.get(path);
  }

  /** What a clip sounds like, as soon as it is there. Null if it can't be loaded. */
  buffer(path: string): AudioBuffer | null | Promise<AudioBuffer | null> {
    return this.#buffers.get(path) ?? this.#whole(path).then(() => this.#buffers.get(path) ?? null);
  }

  async #whole(path: string): Promise<void> {
    await this.load(path);
    if (!this.#streams.has(path)) return;
    let reading = this.#reading.get(path);
    if (reading === undefined) this.#reading.set(path, (reading = this.#tell(this.#decode(path))));
    await reading;
  }

  readonly #tell = (loading: Promise<void>): Promise<void> => loading.catch((error: unknown) => this.#warn(error instanceof Error ? error : new Error(String(error))));

  /** Each sample is a number of 4 bytes. */
  get bytes(): number {
    let bytes = 0;
    for (const { length, numberOfChannels } of this.#buffers.values()) bytes += length * numberOfChannels * 4;
    return bytes;
  }

  /** Whether loading it was tried. */
  has(path: string): boolean {
    return this.#loading.has(path);
  }

  load(path: string): Promise<void> {
    let loading = this.#loading.get(path);
    if (loading === undefined) {
      loading = this.#tell(isStreamed(this.#clips[path]) ? this.#open(path) : this.#decode(path));
      this.#loading.set(path, loading);
    }
    return loading;
  }

  async #open(path: string): Promise<void> {
    const file = await this.#loadFile(path);
    try {
      const { url, duration } = await openStream(path, file);
      this.#streams.set(path, { url, duration: this.#secondsOf?.(path) ?? duration });
    } catch (error) {
      throw cantRead(path, error);
    }
  }

  async #decode(path: string): Promise<void> {
    const file = await this.#loadFile(path);
    let buffer: AudioBuffer;
    try {
      const { context } = this.#engine;
      buffer = cutTo(await context.decodeAudioData(file), this.#secondsOf?.(path), context);
    } catch (error) {
      throw cantRead(path, error);
    }
    const { [path]: def = {} } = this.#clips;
    if (def.fadeIn || def.fadeOut) shape(buffer, def);
    this.#buffers.set(path, buffer);
    if (!this.#streams.has(path)) this.#ready.set(path, this.#engine.createSound(path, buffer));
  }

  destroy(): void {
    for (const { url } of this.#streams.values()) URL.revokeObjectURL(url);
  }
}

const cantRead = (path: string, cause: unknown): LoadError => new LoadError(path, `${path} is not a sound that the browser can read`, { cause });

/** The effects and the ducking of one bus. They are put into zvuk when the first is needed. */
class BusEffects {
  readonly #engine: Engine;
  readonly #place: (insert: EffectsInsert) => void;
  readonly #duck: DuckDef | undefined;
  readonly #onError: (error: unknown) => void;
  #insert: Promise<EffectsInsert> | null = null;
  #latest: readonly EffectState[] = [];

  /** `place` puts them where the sound of the bus goes through. */
  constructor(
    engine: Engine,
    place: (insert: EffectsInsert) => void,
    onError: (error: unknown) => void,
    duck?: DuckDef,
  ) {
    this.#engine = engine;
    this.#place = place;
    this.#onError = onError;
    this.#duck = duck;
  }

  readonly set = (effects: readonly EffectState[]): Promise<void> => this.#set(effects).catch(this.#onError);

  async #set(effects: readonly EffectState[]): Promise<void> {
    this.#latest = effects;
    if (this.#insert !== null) {
      const insert = await this.#insert;
      // Only the last of several changes while it was loading.
      if (this.#latest === effects) insert.setEffects(effects);
    } else if (effects.length > 0 || this.#duck !== undefined) {
      this.#insert = this.#open(effects);
      await this.#insert;
    }
  }

  async #open(effects: readonly EffectState[]): Promise<EffectsInsert> {
    const engine = this.#engine;
    await loadEffects(engine.context);
    const duck = this.#duck ?? null;
    const insert = new EffectsInsert(engine.context, { effects, duck }, duck && engine.bus(duck.by).output);
    this.#place(insert);
    return insert;
  }
}

/** Music that goes on until the beat on which the next one begins. */
interface Leaving {
  readonly voice: PlayingVoice;
  /** Seconds on the clock of the sound. */
  readonly at: number;
  readonly fade: number;
}

/** A sound whose clips have regions with events. */
interface Watched {
  readonly tracks: PlayingTracks;
  readonly sound: Voice | SyncedTracks;
  readonly watch: RegionWatch;
  /** What it went through before this moment has been told. */
  told: number;
}

/** zvuk loads, plays and mixes. No object of it gets out of this folder. */
class ZvukAudio implements AudioSystem {
  readonly master: MasterBus;
  listener: SoundPlace | null = null;
  offset = 0;
  readonly #engine: Engine;
  readonly #context: AudioContext;
  readonly #mixer: MixerDef;
  readonly #buses: ReadonlyMap<string, MixerBus>;
  readonly #sounds: Sounds;
  readonly #warn: (warning: Error) => void;
  readonly #voices = new Set<PlayingVoice>();
  /** Those that `pauseAll` has paused. */
  readonly #held = new Set<PlayingVoice | PlayingTracks>();
  readonly #songs = new Set<PlayingTracks>();
  /** What plays the voices whose clips have regions. zvuk knows nothing of them. */
  readonly #sectioned = new Map<PlayingVoice, PlayingTracks>();
  /** Those that the browser's own player plays. zvuk knows nothing of them either. */
  readonly #streamed = new Set<PlayingVoice>();
  readonly #watched = new Set<Watched>();
  readonly #clock = new HeardClock();
  /** The time of the frame that runs now, so that everything in it is at the same place of a song. */
  #frame = 0;
  readonly #unlockListeners = new Set<() => void>();
  /** Clips that a warning was given for. */
  readonly #missed = new Set<string>();
  #music: PlayingVoice | null = null;
  #leaving: Leaving | null = null;
  #ear: Readonly<Vec2> = { x: 0, y: 0 };
  #unlocked = false;
  #paused = false;

  /** The master is among the buses too. */
  constructor(engine: Engine, mixer: MixerDef, sounds: Sounds, buses: ReadonlyMap<string, MixerBus>, master: MasterBus, warn: (warning: Error) => void) {
    this.#engine = engine;
    this.#context = engine.context;
    this.#mixer = mixer;
    this.#sounds = sounds;
    this.#buses = buses;
    this.master = master;
    this.#warn = warn;
    for (const gesture of GESTURES) window.addEventListener(gesture, this.#run, true);
    this.#context.addEventListener('statechange', this.#checkUnlocked);
    this.#checkUnlocked();
  }

  /** Lets the sound run, unless the game is paused. Until a gesture, the browser may refuse. */
  readonly #run = (): void => {
    if (this.#paused || this.#context.state === 'running') return;
    this.#engine.unlock().catch(ignore);
    // zvuk doesn't ask again while an earlier request waits, or right after a pause.
    this.#context.resume().catch(ignore);
  };

  readonly #checkUnlocked = (): void => {
    if (this.#unlocked || this.#context.state !== 'running') return;
    this.#unlocked = true;
    for (const listener of this.#unlockListeners) listener();
    this.#unlockListeners.clear();
  };

  get unlocked(): boolean {
    return this.#unlocked;
  }

  onUnlock(listener: () => void): () => void {
    if (this.#unlocked) listener();
    else this.#unlockListeners.add(listener);
    return () => this.#unlockListeners.delete(listener);
  }

  load(path: string): Promise<void> {
    return this.#sounds.load(path);
  }

  get playing(): readonly Voice[] {
    return [...this.#voices].filter((voice) => voice.playing);
  }

  get sounding(): readonly Sounding[] {
    return [
      ...[...this.#voices].filter((voice) => voice.playing).map(({ clip, bus, time, duration, loops }) => ({ clip, bus: bus.name, time, duration, loops })),
      ...[...this.#songs].filter((song) => song.playing).flatMap(({ tracks, time, duration, loop }) => tracks.map(({ clip, bus }) => ({ clip, bus: bus.name, time: Math.max(time, 0), duration, loops: loop }))),
    ];
  }

  get bufferBytes(): number {
    return this.#sounds.bytes;
  }

  get sampleRate(): number {
    return this.#context.sampleRate;
  }

  bus(name: string): Bus {
    return findBus(this.#buses, name);
  }

  levels(bus: string): readonly [number, number] {
    return findBus(this.#buses, bus).levels;
  }

  play(clip: string, options: PlayOptions = {}): Voice {
    return this.#start(clip, options, options.loop === true);
  }

  playOneShot(clip: string, volume = 1): void {
    this.play(clip, { volume });
  }

  playMusic(clip: string | null, options: MusicOptions = {}): Voice | null {
    const { fade = 1, volume = 1, loop = true, when = 'now', region } = options;
    // Music that waits for a beat of the one before it has not been heard yet.
    const heard = this.#leaving?.voice ?? this.#music;
    if (this.#music !== heard) this.#music?.stop(0);
    const delay = when === 'now' || !heard?.playing ? 0 : this.#untilBeat(heard, when);
    if (delay === 0) heard?.stop(fade);
    this.#leaving =
      delay === 0 || heard === null ? null : { voice: heard, at: this.#context.currentTime + delay, fade };
    this.#music =
      clip === null
        ? null
        : this.#start(clip, { bus: 'Music', volume, loop, fadeIn: fade, delay, ...(region !== undefined && { region }) }, true);
    return this.#music;
  }

  playSynced(tracks: readonly (string | SyncedTrackDef)[], { region, ...options }: SyncedOptions = {}): SyncedTracks {
    if (tracks.length === 0) throw new Error('playSynced needs at least one clip');
    const parts = tracks.map((each): TrackParts => {
      const def = typeof each === 'string' ? { clip: each } : each;
      const { clip, name = nameOf(clip), volume = 1, pan = 0, muted = false } = def;
      const bus = this.#busOf(def.bus ?? options.bus ?? 'Music');
      const { input } = this.#engine.bus(bus.name);
      this.#checkClip(clip);
      return { clip, name, bus, input, volume, pan, muted, load: () => (this.#sounds.has(clip) ? this.#sounds.buffer(clip) : null) };
    });
    const song = this.#open(parts, region, options);
    this.#songs.add(song);
    this.#watch(song, song);
    return song;
  }

  #open(parts: readonly TrackParts[], region: string | RegionSpan | undefined, options: Omit<TracksOptions, 'warn'>): PlayingTracks {
    const clips = parts.map(({ clip }) => clip);
    const find = (region: string | RegionSpan): Section => findRegion(region, clips, this.#mixer);
    const section = region === undefined ? undefined : find(region);
    return new PlayingTracks(this.#context, () => this.heard, find, parts, { ...options, section, warn: this.#warn });
  }

  /** Tells of the regions that a sound comes to, if any of them has an event. */
  #watch(tracks: PlayingTracks, sound: Voice | SyncedTracks): void {
    const marks = marksOf(tracks.tracks.map(({ clip }) => clip), this.#mixer, this.#context.sampleRate);
    if (marks.length > 0) this.#watched.add({ tracks, sound, watch: new RegionWatch(marks), told: -Infinity });
  }

  passed(): readonly RegionPassed[] {
    const { heard } = this;
    return [...this.#watched].flatMap((each) => {
      const { tracks, sound, watch, told } = each;
      const passed = watch.go(tracks.steps(told, heard));
      // The clock may be put back a little when the sound has stumbled. Nothing is told twice then.
      each.told = Math.max(told, heard);
      if (!tracks.playing) {
        passed.push(...watch.end());
        this.#watched.delete(each);
      }
      return passed.map(({ mark: { event, region, clip }, entered }) => ({ event, region, clip, entered, sound }));
    });
  }

  get time(): number {
    return this.#context.currentTime;
  }

  get latency(): number {
    const { baseLatency, outputLatency = 0, sampleRate } = this.#context;
    return baseLatency + outputLatency + LIMITER_DELAY / sampleRate;
  }

  heardAt(ms: number): number {
    return this.#clock.at(ms) - LIMITER_DELAY / this.#context.sampleRate - this.offset;
  }

  get heard(): number {
    return this.heardAt(this.#frame);
  }

  beginFrame(ms: number): void {
    this.#frame = ms;
    if (this.#context.state === 'running') this.#clock.read(this.#context, performance.now());
    else this.#clock.stop(ms);
    for (const tracks of this.#sectioned.values()) tracks.update();
    for (const song of this.#songs) {
      song.update();
      if (song.over) this.#songs.delete(song);
    }
  }

  /** The bus with this name, on which a sound can play. */
  #busOf(name: string): Bus {
    const bus = this.bus(name);
    if (bus === this.master) throw new Error('No sound can play on the Master itself. Choose one of the buses');
    return bus;
  }

  #checkClip(clip: string): void {
    // One that failed to load has been reported.
    if (this.#sounds.has(clip)) return;
    const known = Object.keys(this.#mixer.clips);
    const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    const near = known.find((each) => nameOf(each) === nameOf(clip));
    this.#warnOnce(clip, new NameError(`There is no sound "${clip}" under audio.clips in the project${near === undefined ? '' : `, but there is "${near}"`}`, 'sound', clip, known));
  }

  /** The beats of a clip, for something that waits for one of them. */
  #beatsOf(clip: string, when: 'beat' | 'bar'): TempoMap | null {
    const tempo = tempoOf(this.#mixer.clips[clip] ?? {});
    if (tempo !== null) return new TempoMap(tempo);
    this.#warnOnce(
      `${clip}: bpm`,
      new Error(`What comes after "${clip}" can't wait for a ${when}, because audio.clips in the project doesn't say its bpm`),
    );
    return null;
  }

  #untilBeat(music: PlayingVoice, when: 'beat' | 'bar'): number {
    const beats = this.#beatsOf(music.clip, when);
    return beats === null ? 0 : music.secondsUntil((time) => beats.timeOfNext(when, time));
  }

  /**
   * Whether one more sound can play on a bus. If it is full, a less important one ends. zvuk takes care of that by
   * itself, except for the sounds that it doesn't play.
   */
  #makeRoom(bus: Bus, priority: number): boolean {
    const others = [...this.#voices].filter((voice) => voice.bus === bus && voice.playing);
    if (others.length < bus.maxVoices) return true;
    const least = leastOf(others, priority);
    least?.stop(0);
    return least !== null;
  }

  /** `waits` is whether it starts later if there can be no sound now, or else is left out. */
  #start(clip: string, options: PlayOptions, waits: boolean): PlayingVoice {
    const { pan = 0, loop = false, fadeIn = 0, delay = 0, priority = 0, vary, at, region } = options;
    const { minDistance = 2, maxDistance = 20 } = options;
    const def = this.#mixer.clips[clip];
    // Wrong names are found also when it can't be heard.
    const bus = this.#busOf(options.bus ?? def?.bus ?? 'SFX');
    if (region !== undefined) findRegion(region, [clip], this.#mixer);
    const sound = this.#sounds.get(clip);
    const stream = this.#sounds.stream(clip);
    this.#checkClip(clip);

    const duration = sound?.duration ?? stream?.duration ?? 0;
    const volume = Math.min(Math.max(varied(options.volume ?? 1, vary?.volume), 0), 1);
    const pitch = Math.max(varied(options.pitch ?? 1, vary?.pitch), 0.01);
    const reach = at === undefined ? null : { at, minDistance, maxDistance };
    const heard = reach === null ? { gain: 1, pan } : hear(reach, this.#ear);
    const now = (): number => this.#context.currentTime;
    const startsAt = Math.max(options.when ?? 0, now()) + Math.max(delay, 0);

    let source: Source | null = null;
    let tracks: PlayingTracks | null = null;
    if ((sound ?? stream) !== undefined && (waits || this.#context.state === 'running')) {
      const isSectioned = region !== undefined || hasRegions(def);
      const isShared = isSectioned || sound === undefined || [...this.#sectioned.keys(), ...this.#streamed].some((voice) => voice.bus === bus);
      if (!isShared || this.#makeRoom(bus, priority)) {
        if (isSectioned) {
          const { input } = this.#engine.bus(bus.name);
          const track = { clip, name: clip, bus, input, volume: heard.gain, pan: heard.pan, muted: false, load: () => this.#sounds.buffer(clip) };
          const from = options.from === undefined ? {} : { from: Math.max(options.from, 0) };
          tracks = this.#open([track], region, { ...{ volume, loop, fadeIn }, speed: pitch, when: startsAt, ...voiceLead(this.#context), ...from });
          source = new RegionSource(tracks, { tempo: (when) => this.#beatsOf(clip, when), now });
        } else if (sound === undefined) {
          const { input } = this.#engine.bus(bus.name);
          const from = Math.min(Math.max(options.from ?? 0, 0), duration);
          source = new StreamSource(this.#context, stream!, { ...{ def: def ?? {}, input, volume: volume * heard.gain, pan: heard.pan, pitch, loop, fadeIn, from }, at: startsAt });
        } else {
          const from = Math.min(Math.max(options.from ?? 0, 0), duration);
          const voice = sound.play({
            ...{ bus: bus.name, volume: volume * heard.gain, pitch, loop, fadeIn, priority, at: startsAt },
            offset: from,
            spatializer: { pan: heard.pan },
          });
          source = new ClipSource(voice, { loop, duration, pitch, from, at: startsAt, now });
        }
      }
    }
    const voice = new PlayingVoice({ ...{ clip, bus, duration, source, volume, pitch, priority, reach, heard, now }, loops: loop, fadedAt: startsAt + fadeIn });
    if (source === null) return voice;
    this.#voices.add(voice);
    if (source instanceof StreamSource) this.#streamed.add(voice);
    if (tracks !== null) {
      this.#sectioned.set(voice, tracks);
      this.#watch(tracks, voice);
    }
    void source.ended.then(() => {
      this.#voices.delete(voice);
      this.#sectioned.delete(voice);
      this.#streamed.delete(voice);
      this.#held.delete(voice);
    });
    return voice;
  }

  #warnOnce(what: string, warning: Error): void {
    if (this.#missed.has(what)) return;
    this.#missed.add(what);
    this.#warn(warning);
  }

  /** All that play, or those on one bus. */
  #on(bus: string | undefined): (PlayingVoice | PlayingTracks)[] {
    const only = bus === undefined ? null : this.bus(bus);
    const all = only === null || only === this.master;
    return [
      ...[...this.#voices].filter((voice) => all || voice.bus === only),
      // The tracks of a song stay together, so one of them is enough.
      ...[...this.#songs].filter((song) => all || song.tracks.some((track) => track.bus === only)),
    ];
  }

  pauseAll(bus?: string): void {
    for (const voice of this.#on(bus)) {
      if (voice.paused) continue;
      voice.paused = true;
      this.#held.add(voice);
    }
  }

  resumeAll(bus?: string): void {
    for (const voice of this.#on(bus)) if (this.#held.delete(voice)) voice.paused = false;
  }

  stopAll(bus?: string): void {
    for (const voice of this.#on(bus)) voice.stop();
  }

  update(camera: Readonly<Vec2>): void {
    if (this.listener?.alive === false) this.listener = null;
    const { x, y } = this.listener?.worldPosition ?? camera;
    this.#ear = { x, y };
    for (const voice of this.#voices) voice.follow(this.#ear);
    const leaving = this.#leaving;
    if (leaving === null || this.#context.currentTime < leaving.at) return;
    this.#leaving = null;
    leaving.voice.stop(leaving.fade);
  }

  pause(): void {
    this.#paused = true;
    this.#clock.stop(performance.now());
    this.#engine.suspend().catch(ignore);
  }

  resume(): void {
    this.#paused = false;
    if (this.#unlocked) this.#run();
    // The browser may not have carried out the pause yet, and says that the sound still runs.
    if (this.#unlocked) this.#context.resume().catch(ignore);
  }

  destroy(): void {
    for (const gesture of GESTURES) window.removeEventListener(gesture, this.#run, true);
    this.#context.removeEventListener('statechange', this.#checkUnlocked);
    this.#unlockListeners.clear();
    this.#sounds.destroy();
    this.#engine.close().catch(ignore);
  }
}

function openEngine({ buses, master: { volume = 1, ceiling = CEILING } = {} }: MixerDef): Engine {
  const engine = createEngine({
    buses: Object.fromEntries(
      Object.entries(buses).map(([name, { volume = 1, maxVoices = DEFAULT_VOICES }]) => [
        name,
        { level: volume / LOUDEST, concurrency: limitOf(maxVoices) },
      ]),
    ),
    master: { volume: volume / LOUDEST, limiter: { threshold: ceiling } },
  });
  // zvuk opens the sound when it is first used. This is where it fails if there is none.
  void engine.context;
  return engine;
}

/** What a bus of the mixer does with zvuk's bus of the same name. */
function channelOf(engine: Engine, name: string, { pan = 0, output }: BusDef, setEffects: Channel['setEffects']): Channel {
  const bus = engine.bus(name);
  const { input: usual } = engine.master;
  const route = new Route(bus.output, { pan, usual, times: LOUDEST, to: output === undefined || output === 'Master' ? usual : engine.bus(output).input });
  return {
    get volume() {
      return bus.level * LOUDEST;
    },
    set volume(volume) {
      bus.level = volume / LOUDEST;
    },
    get muted() {
      return bus.muted;
    },
    set muted(muted) {
      bus.muted = muted;
    },
    get pan() {
      return route.pan;
    },
    set pan(pan) {
      route.pan = pan;
    },
    get maxVoices() {
      return bus.concurrency?.max ?? Infinity;
    },
    set maxVoices(count) {
      bus.setConcurrency(limitOf(count));
    },
    fadeTo: (volume, seconds) => void bus.fadeTo(volume / LOUDEST, seconds),
    meter: () => route.levels(),
    setEffects,
  };
}

/**
 * Loads the sounds of a game. What fails is reported as a warning, and the game goes on without. A
 * browser that has no sound at all, or not one more, gives a game that is silent.
 */
export async function createAudio(options: AudioOptions): Promise<AudioSystem> {
  const { mixer, onWarning = logWarning } = options;
  let engine: Engine;
  try {
    engine = openEngine(mixer);
  } catch (error) {
    onWarning(new Error(`The game plays without sound: ${messageOf(error)}`, { cause: error }));
    return new SilentAudio(mixer);
  }
  let warned = false;
  const reportEffects = (error: unknown): void => {
    if (!warned) onWarning(new Error(`The game plays without effects on its buses, and loud sounds may crackle: ${messageOf(error)}`, { cause: error }));
    warned = true;
  };
  const sounds = new Sounds(engine, options, onWarning);
  const opening = Object.keys(mixer.clips).map((path) => sounds.load(path));
  const buses = new Map<string, MixerBus>();
  for (const [name, def] of Object.entries(mixer.buses)) {
    const { effects, duck } = def;
    const inserted = new BusEffects(engine, (insert) => engine.bus(name).addFx(insert), reportEffects, duck);
    const bus = new MixerBus(name, channelOf(engine, name, def, inserted.set), effects);
    buses.set(name, bus);
    opening.push(inserted.set(bus.effectStates));
  }
  const { master: def = {} } = mixer;
  const inserted = new BusEffects(engine, (insert) => insertOnMaster(engine, insert), reportEffects);
  const master = new MixerMaster(await openMaster(engine, def, inserted.set, reportEffects), def.effects);
  buses.set(master.name, master);
  opening.push(inserted.set(master.effectStates));
  await Promise.all(opening);
  return new ZvukAudio(engine, mixer, sounds, buses, master, onWarning);
}
