import { createEngine, type Engine, type Sound } from '@schmooky/zvuk';
import type { Vec2 } from '../math.ts';
import { LoadError } from '../errors.ts';
import { type Channel, findBus, MixerBus, MixerMaster } from './bus.ts';
import { CEILING, LIMITER_DELAY } from './effects.ts';
import { EffectsInsert, loadEffects } from './effectsInsert.ts';
import type { EffectState } from './effects.worklet.ts';
import { HeardClock } from './heard-clock.ts';
import { insertOnMaster, openMaster } from './master.ts';
import { SilentAudio } from './silent-audio.ts';
import { PlayingTracks, type TrackParts } from './synced.ts';
import { TempoMap, tempoOf } from './tempo.ts';
import type {
  AudioOptions,
  AudioSystem,
  Bus,
  DuckDef,
  MasterBus,
  MixerDef,
  MusicOptions,
  PlayOptions,
  SoundPlace,
  SyncedOptions,
  SyncedTrackDef,
  SyncedTracks,
  Voice,
} from './types.ts';
import { hear, PlayingVoice } from './voice.ts';

/** What a player does that makes browsers allow sound. */
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const;

const DEFAULT_VOICES = 16;

const ignore = (): void => {};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** `amount` is how far from `value` the result can be. */
const varied = (value: number, amount = 0): number => value + (Math.random() * 2 - 1) * amount;

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');

/** How many voices a bus takes. Of equally important ones, the oldest has to go first. */
const limitOf = (max: number) => ({ max, steal: 'lowest-priority' as const });

/** Loads what the game plays, once per file. What fails is reported as a warning. */
class Sounds {
  readonly #engine: Engine;
  readonly #loadFile: AudioOptions['loadFile'];
  readonly #loading = new Map<string, Promise<void>>();
  readonly #ready = new Map<string, Sound>();
  readonly #buffers = new Map<string, AudioBuffer>();

  constructor(engine: Engine, loadFile: AudioOptions['loadFile']) {
    this.#engine = engine;
    this.#loadFile = loadFile;
  }

  get(path: string): Sound | undefined {
    return this.#ready.get(path);
  }

  /** What a clip sounds like, as soon as it is there. Null if it can't be loaded. */
  buffer(path: string): AudioBuffer | null | Promise<AudioBuffer | null> {
    return this.#buffers.get(path) ?? this.load(path).then(() => this.#buffers.get(path) ?? null);
  }

  /** Whether loading it was tried. */
  has(path: string): boolean {
    return this.#loading.has(path);
  }

  load(path: string): Promise<void> {
    let loading = this.#loading.get(path);
    if (loading === undefined) {
      loading = this.#load(path).catch((error: unknown) => console.warn(messageOf(error)));
      this.#loading.set(path, loading);
    }
    return loading;
  }

  async #load(path: string): Promise<void> {
    const file = await this.#loadFile(path);
    let buffer: AudioBuffer;
    try {
      buffer = await this.#engine.context.decodeAudioData(file);
    } catch (error) {
      throw new LoadError(path, `${path} is not a sound that the browser can read`, { cause: error });
    }
    this.#buffers.set(path, buffer);
    this.#ready.set(path, this.#engine.createSound(path, buffer));
  }
}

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

/** zvuk loads, plays and mixes. No object of it gets out of this folder. */
class ZvukAudio implements AudioSystem {
  readonly master: MasterBus;
  listener: SoundPlace | null = null;
  offset = 0;
  readonly #engine: Engine;
  readonly #context: AudioContext;
  readonly #mixer: MixerDef;
  readonly #buses: ReadonlyMap<string, Bus>;
  readonly #sounds: Sounds;
  readonly #voices = new Set<PlayingVoice>();
  /** Those that `pauseAll` has paused. */
  readonly #held = new Set<PlayingVoice | PlayingTracks>();
  readonly #songs = new Set<PlayingTracks>();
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
  constructor(engine: Engine, mixer: MixerDef, sounds: Sounds, buses: ReadonlyMap<string, Bus>, master: MasterBus) {
    this.#engine = engine;
    this.#context = engine.context;
    this.#mixer = mixer;
    this.#sounds = sounds;
    this.#buses = buses;
    this.master = master;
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

  bus(name: string): Bus {
    return findBus(this.#buses, name);
  }

  play(clip: string, options: PlayOptions = {}): Voice {
    return this.#start(clip, options, options.loop === true);
  }

  playOneShot(clip: string, volume = 1): void {
    this.play(clip, { volume });
  }

  playMusic(clip: string | null, options: MusicOptions = {}): Voice | null {
    const { fade = 1, volume = 1, loop = true, when = 'now' } = options;
    // Music that waits for a beat of the one before it has not been heard yet.
    const heard = this.#leaving?.voice ?? this.#music;
    if (this.#music !== heard) this.#music?.stop(0);
    const delay = when === 'now' || !heard?.playing ? 0 : this.#untilBeat(heard, when);
    if (delay === 0) heard?.stop(fade);
    this.#leaving =
      delay === 0 || heard === null ? null : { voice: heard, at: this.#context.currentTime + delay, fade };
    this.#music =
      clip === null ? null : this.#start(clip, { bus: 'Music', volume, loop, fadeIn: fade, delay }, true);
    return this.#music;
  }

  playSynced(tracks: readonly (string | SyncedTrackDef)[], options: SyncedOptions = {}): SyncedTracks {
    if (tracks.length === 0) throw new Error('playSynced needs at least one clip');
    const parts = tracks.map((each): TrackParts => {
      const def = typeof each === 'string' ? { clip: each } : each;
      const { clip, name = nameOf(clip), volume = 1, pan = 0, muted = false } = def;
      const bus = this.#busOf(def.bus ?? options.bus ?? 'Music');
      const { input } = this.#engine.bus(bus.name);
      this.#checkClip(clip);
      return { clip, name, bus, input, volume, pan, muted, load: () => (this.#sounds.has(clip) ? this.#sounds.buffer(clip) : null) };
    });
    const song = new PlayingTracks(this.#context, () => this.heardAt(this.#frame), parts, options);
    this.#songs.add(song);
    return song;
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

  beginFrame(ms: number): void {
    this.#frame = ms;
    if (this.#context.state === 'running') this.#clock.read(this.#context, performance.now());
    else this.#clock.stop(ms);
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
    if (!this.#sounds.has(clip)) this.#warnOnce(clip, `There is no sound "${clip}" under audio.clips in the project`);
  }

  #untilBeat(music: PlayingVoice, when: 'beat' | 'bar'): number {
    const tempo = tempoOf(this.#mixer.clips[music.clip] ?? {});
    if (tempo === null) {
      this.#warnOnce(
        `${music.clip}: bpm`,
        `The music after "${music.clip}" can't wait for a ${when}, because audio.clips in the project doesn't say its bpm`,
      );
      return 0;
    }
    const map = new TempoMap(tempo);
    return music.secondsUntil((time) => map.timeOfNext(when, time));
  }

  /** `waits` is whether it starts later if there can be no sound now, or else is left out. */
  #start(clip: string, options: PlayOptions, waits: boolean): PlayingVoice {
    const { pan = 0, loop = false, fadeIn = 0, delay = 0, priority = 0, vary, at } = options;
    const { minDistance = 2, maxDistance = 20 } = options;
    const name = options.bus ?? this.#mixer.clips[clip]?.bus ?? 'SFX';
    // Also when it can't be heard, so that a wrong name is found.
    const bus = this.#busOf(name);
    const sound = this.#sounds.get(clip);
    this.#checkClip(clip);

    const duration = sound?.duration ?? 0;
    const from = Math.min(Math.max(options.from ?? 0, 0), duration);
    const volume = Math.min(Math.max(varied(options.volume ?? 1, vary?.volume), 0), 1);
    const pitch = Math.max(varied(options.pitch ?? 1, vary?.pitch), 0.01);
    const reach = at === undefined ? null : { at, minDistance, maxDistance };
    const heard = reach === null ? { gain: 1, pan } : hear(reach, this.#ear);
    const canStart = waits || this.#context.state === 'running';
    const now = (): number => this.#context.currentTime;
    const startsAt = Math.max(options.when ?? 0, now()) + Math.max(delay, 0);
    const source =
      sound === undefined || !canStart
        ? null
        : sound.play({
            bus: name,
            volume: volume * heard.gain,
            ...{ pitch, loop, fadeIn, priority },
            at: startsAt,
            offset: from,
            spatializer: { pan: heard.pan },
          });
    const voice = new PlayingVoice({
      ...{ clip, bus, duration, loop, source, volume, pitch, reach, heard, from, startsAt, now },
      fadedAt: startsAt + fadeIn,
    });
    if (source !== null) {
      this.#voices.add(voice);
      void source.ended.then(() => {
        this.#voices.delete(voice);
        this.#held.delete(voice);
      });
    }
    return voice;
  }

  #warnOnce(what: string, message: string): void {
    if (this.#missed.has(what)) return;
    this.#missed.add(what);
    console.warn(message);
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
    this.#engine.close().catch(ignore);
  }
}

function openEngine({ buses, master: { volume = 1, ceiling = CEILING } = {} }: MixerDef): Engine {
  const engine = createEngine({
    buses: Object.fromEntries(
      Object.entries(buses).map(([name, { volume = 1, maxVoices = DEFAULT_VOICES }]) => [
        name,
        { level: volume, concurrency: limitOf(maxVoices) },
      ]),
    ),
    master: { volume, limiter: { threshold: ceiling } },
  });
  // zvuk opens the sound when it is first used. This is where it fails if there is none.
  void engine.context;
  return engine;
}

/** What a bus of the mixer does with zvuk's bus of the same name. */
function channelOf(engine: Engine, name: string, setEffects: Channel['setEffects']): Channel {
  const bus = engine.bus(name);
  return {
    get volume() {
      return bus.level;
    },
    set volume(volume) {
      bus.level = volume;
    },
    get muted() {
      return bus.muted;
    },
    set muted(muted) {
      bus.muted = muted;
    },
    get maxVoices() {
      return bus.concurrency?.max ?? Infinity;
    },
    set maxVoices(count) {
      bus.setConcurrency(limitOf(count));
    },
    fadeTo: (volume, seconds) => void bus.fadeTo(volume, seconds),
    meter: () => bus.meter().peak,
    setEffects,
  };
}

/**
 * Loads the sounds of a game. What fails is reported as a warning, and the game goes on without. A
 * browser that has no sound at all, or not one more, gives a game that is silent.
 */
export async function createAudio({ mixer, loadFile }: AudioOptions): Promise<AudioSystem> {
  let engine: Engine;
  try {
    engine = openEngine(mixer);
  } catch (error) {
    console.warn(`The game plays without sound: ${messageOf(error)}`);
    return new SilentAudio(mixer);
  }
  let warned = false;
  const reportEffects = (error: unknown): void => {
    if (!warned) console.warn(`The game plays without effects on its buses, and loud sounds may crackle: ${messageOf(error)}`);
    warned = true;
  };
  const sounds = new Sounds(engine, loadFile);
  const opening = Object.keys(mixer.clips).map((path) => sounds.load(path));
  const buses = new Map<string, Bus>();
  for (const [name, { effects, duck }] of Object.entries(mixer.buses)) {
    const inserted = new BusEffects(engine, (insert) => engine.bus(name).addFx(insert), reportEffects, duck);
    const bus = new MixerBus(name, channelOf(engine, name, inserted.set), effects);
    buses.set(name, bus);
    opening.push(inserted.set(bus.effectStates));
  }
  const { master: def = {} } = mixer;
  const inserted = new BusEffects(engine, (insert) => insertOnMaster(engine, insert), reportEffects);
  const master = new MixerMaster(await openMaster(engine, def, inserted.set, reportEffects), def.effects);
  buses.set(master.name, master);
  opening.push(inserted.set(master.effectStates));
  await Promise.all(opening);
  return new ZvukAudio(engine, mixer, sounds, buses, master);
}
