import { createEngine, type Engine, type Sound } from '@schmooky/zvuk';
import type { Vec2 } from '../math.ts';
import { EffectsInsert, loadEffects } from './effectsInsert.ts';
import type {
  AudioOptions,
  AudioSystem,
  Bus,
  MixerDef,
  MusicOptions,
  PlayOptions,
  Voice,
} from './types.ts';
import { hear, PlayingVoice } from './voice.ts';

/** What a player does that makes browsers allow sound. */
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const;

const ignore = (): void => {};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** `amount` is how far from `value` the result can be. */
const varied = (value: number, amount = 0): number => value + (Math.random() * 2 - 1) * amount;

/** What zvuk's buses and its master have in common, once `level` and `volume` have one name. */
interface Channel {
  volume: number;
  muted: boolean;
  fadeTo(volume: number, seconds: number): Promise<void>;
  /** The highest sample of the last 20 ms. The first call only starts it, and gives 0. */
  meter(): number;
}

class MixerBus implements Bus {
  readonly name: string;
  readonly #channel: Channel;

  constructor(name: string, channel: Channel) {
    this.name = name;
    this.#channel = channel;
  }

  get volume(): number {
    return this.#channel.volume;
  }

  set volume(volume: number) {
    this.#channel.volume = volume;
  }

  get muted(): boolean {
    return this.#channel.muted;
  }

  set muted(muted: boolean) {
    this.#channel.muted = muted;
  }

  get level(): number {
    return Math.min(this.#channel.meter(), 1);
  }

  fadeTo(volume: number, seconds: number): void {
    void this.#channel.fadeTo(volume, seconds);
  }
}

/** zvuk loads, plays and mixes. No object of it gets out of this folder. */
class ZvukAudio implements AudioSystem {
  readonly master: Bus;
  readonly #engine: Engine;
  readonly #context: AudioContext;
  readonly #mixer: MixerDef;
  readonly #buses: ReadonlyMap<string, Bus>;
  readonly #sounds: ReadonlyMap<string, Sound>;
  readonly #voices = new Map<PlayingVoice, string>();
  readonly #unlockListeners = new Set<() => void>();
  /** Clips that a warning was given for. */
  readonly #missed = new Set<string>();
  #music: Voice | null = null;
  #ear: Readonly<Vec2> = { x: 0, y: 0 };
  #unlocked = false;
  #paused = false;

  constructor(engine: Engine, mixer: MixerDef, sounds: ReadonlyMap<string, Sound>) {
    this.#engine = engine;
    this.#context = engine.context;
    this.#mixer = mixer;
    this.#sounds = sounds;
    const { master } = engine;
    this.master = new MixerBus('Master', {
      get volume() {
        return master.volume;
      },
      set volume(volume) {
        master.volume = volume;
      },
      get muted() {
        return master.muted;
      },
      set muted(muted) {
        master.muted = muted;
      },
      fadeTo: (volume, seconds) => master.fadeTo(volume, seconds),
      // Unlike a bus, the master measures what comes in and not what goes out.
      meter: () => master.meter().peak * (master.muted ? 0 : master.volume),
    });
    this.#buses = new Map(
      Object.keys(mixer.buses).map((name) => {
        const bus = engine.bus(name);
        const channel: Channel = {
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
          fadeTo: (volume, seconds) => bus.fadeTo(volume, seconds),
          meter: () => bus.meter().peak,
        };
        return [name, new MixerBus(name, channel)];
      }),
    );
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

  get playing(): readonly Voice[] {
    return [...this.#voices.keys()].filter((voice) => voice.playing);
  }

  bus(name: string): Bus {
    const bus = this.#buses.get(name);
    if (bus === undefined) {
      const names = [...this.#buses.keys()].join(', ');
      throw new Error(`There is no bus "${name}". The mixer has: ${names}`);
    }
    return bus;
  }

  play(clip: string, options: PlayOptions = {}): Voice {
    return this.#start(clip, options, options.loop === true);
  }

  playOneShot(clip: string, volume = 1): void {
    this.play(clip, { volume });
  }

  playMusic(clip: string | null, options: MusicOptions = {}): Voice | null {
    const { fade = 1, volume = 1, loop = true } = options;
    this.#music?.stop(fade);
    this.#music =
      clip === null ? null : this.#start(clip, { bus: 'Music', volume, loop, fadeIn: fade }, true);
    return this.#music;
  }

  /** `waits` is whether it starts later if there can be no sound now, or else is left out. */
  #start(clip: string, options: PlayOptions, waits: boolean): Voice {
    const { pan = 0, loop = false, fadeIn = 0, vary, at } = options;
    const { minDistance = 2, maxDistance = 20 } = options;
    const bus = options.bus ?? this.#mixer.clips[clip]?.bus ?? 'SFX';
    // Also when it can't be heard, so that a wrong name is found.
    this.bus(bus);
    const sound = this.#sounds.get(clip);
    if (sound === undefined) this.#warnOf(clip);

    const volume = Math.min(Math.max(varied(options.volume ?? 1, vary?.volume), 0), 1);
    const pitch = Math.max(varied(options.pitch ?? 1, vary?.pitch), 0.01);
    const reach = at === undefined ? null : { at, minDistance, maxDistance };
    const heard = reach === null ? { gain: 1, pan } : hear(reach, this.#ear);
    const canStart = waits || this.#context.state === 'running';
    const source =
      sound === undefined || !canStart
        ? null
        : sound.play({
            bus,
            volume: volume * heard.gain,
            pitch,
            loop,
            fadeIn,
            spatializer: { pan: heard.pan },
          });
    const now = (): number => this.#context.currentTime;
    const voice = new PlayingVoice({
      clip,
      duration: sound?.duration ?? 0,
      source,
      volume,
      pitch,
      reach,
      heard,
      fadedAt: now() + fadeIn,
      now,
    });
    if (source !== null) {
      this.#voices.set(voice, bus);
      void source.ended.then(() => this.#voices.delete(voice));
    }
    return voice;
  }

  #warnOf(clip: string): void {
    if (this.#missed.has(clip)) return;
    this.#missed.add(clip);
    // One that is in the project has failed to load, which has been reported.
    if (clip in this.#mixer.clips) return;
    console.warn(`There is no sound "${clip}" under audio.clips in the project`);
  }

  stopAll(bus?: string): void {
    if (bus !== undefined) this.bus(bus);
    for (const [voice, on] of this.#voices) if (bus === undefined || on === bus) voice.stop();
  }

  update(ear: Readonly<Vec2>): void {
    this.#ear = { x: ear.x, y: ear.y };
    for (const voice of this.#voices.keys()) voice.follow(ear);
  }

  pause(): void {
    this.#paused = true;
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

/** Puts the effects and the ducking of the mixer into zvuk's buses. */
async function addEffects(engine: Engine, { buses }: MixerDef): Promise<void> {
  const withEffects = Object.entries(buses).filter(([, { effects, duck }]) => effects?.length || duck);
  if (withEffects.length === 0) return;
  await loadEffects(engine.context);
  for (const [name, { effects = [], duck = null }] of withEffects) {
    const key = duck && engine.bus(duck.by).output;
    engine.bus(name).addFx(new EffectsInsert(engine.context, { effects, duck }, key));
  }
}

/** Loads the sounds of a game. What fails is reported as a warning, and the game goes on without. */
export async function createAudio({ mixer, loadFile }: AudioOptions): Promise<AudioSystem> {
  const engine = createEngine({
    buses: Object.fromEntries(
      Object.entries(mixer.buses).map(([name, { volume = 1, maxVoices = 16 }]) => [
        name,
        { level: volume, concurrency: { max: maxVoices, steal: 'oldest' as const } },
      ]),
    ),
    master: { limiter: { threshold: -1 } },
  });
  const sounds = new Map<string, Sound>();
  const loadClip = async (path: string): Promise<void> => {
    try {
      const file = await loadFile(path);
      let buffer: AudioBuffer;
      try {
        buffer = await engine.context.decodeAudioData(file);
      } catch (error) {
        throw new Error(`${path} is not a sound that the browser can read`, { cause: error });
      }
      sounds.set(path, engine.createSound(path, buffer));
    } catch (error) {
      console.warn(messageOf(error));
    }
  };
  await Promise.all([
    ...Object.keys(mixer.clips).map(loadClip),
    addEffects(engine, mixer).catch((error: unknown) => {
      console.warn(`The game plays without sound effects on its buses: ${messageOf(error)}`);
    }),
  ]);
  return new ZvukAudio(engine, mixer, sounds);
}
