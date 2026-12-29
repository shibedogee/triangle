/** The contract between the sound and the rest of the engine. */
import type { Vec2 } from '../math.ts';

/** Something in the world that a sound can follow. Nodes fit. */
export interface SoundPlace {
  readonly alive: boolean;
  readonly worldPosition: Readonly<Vec2>;
}

/** How to play a sound. */
export interface PlayOptions {
  /** Default the bus that the project gives the clip, or else "SFX". */
  readonly bus?: string;
  /** 0 to 1. Default 1. */
  readonly volume?: number;
  /** 2 is an octave higher and twice as fast. Default 1. */
  readonly pitch?: number;
  /** -1 is left, 1 is right. Default 0. It isn't used together with `at`. */
  readonly pan?: number;
  /** Repeat until stopped. Default false. */
  readonly loop?: boolean;
  /** Seconds to go from silence to `volume`. Default 0. */
  readonly fadeIn?: number;
  /** Seconds to wait first. Default 0. */
  readonly delay?: number;
  /** Seconds into the clip to start from. Default 0. */
  readonly from?: number;
  /** Changes volume and pitch by up to this much at random, so that steps don't sound the same. */
  readonly vary?: { readonly volume?: number; readonly pitch?: number };
  /** When a bus is full, higher ones push out lower ones, and the oldest of equal ones. Default 0. */
  readonly priority?: number;
  /** Plays it at a place in the world, or at a node and follows it. Far away it is quieter. */
  readonly at?: SoundPlace | Readonly<Vec2>;
  /** Up to this many meters away it has its full volume. Default 2. */
  readonly minDistance?: number;
  /** From this many meters on it can't be heard. Default 20. */
  readonly maxDistance?: number;
}

/** A sound that is playing. */
export interface Voice {
  /** The path of the clip that it plays. */
  readonly clip: string;
  /** The bus that it plays on. */
  readonly bus: Bus;
  /** False when it has ended, was stopped, or never got to play. */
  readonly playing: boolean;
  /** Seconds since the start of the clip. */
  readonly time: number;
  /** Length of the clip in seconds. */
  readonly duration: number;
  /** While true, it stands still. */
  paused: boolean;
  /** 0 to 1. */
  volume: number;
  /** 2 is an octave higher and twice as fast. */
  pitch: number;
  /** -1 is left, 1 is right. */
  pan: number;
  /** Goes to another volume within this many seconds. */
  fadeTo(volume: number, seconds: number): void;
  /** Ends it, and fades it out first if seconds are given. */
  stop(fadeSeconds?: number): void;
  /** Done when it ends or is stopped. */
  readonly finished: Promise<void>;
}

/** An effect on a bus. Its settings can be changed at any time. */
export type AudioEffect = {
  /** False lets the sound pass unchanged. */
  enabled: boolean;
} & (
  | /** Takes away what is above `cutoff`, in hertz. Sounds muffled. */ { readonly kind: 'lowPass'; cutoff: number }
  | /** Takes away what is below `cutoff`, in hertz. Sounds thin. */ { readonly kind: 'highPass'; cutoff: number }
  | /** A room. `size` and `mix` are 0 to 1. */ { readonly kind: 'reverb'; size: number; mix: number }
  | /** An echo after `time` seconds, at most 2. `feedback` and `mix` are 0 to 1. */ {
      readonly kind: 'delay';
      time: number;
      feedback: number;
      mix: number;
    }
  | /** Makes loud sounds quieter from `threshold` decibels on. */ {
      readonly kind: 'compressor';
      threshold: number;
      ratio: number;
    }
  | /** Doesn't let anything be louder than `ceiling` decibels. */ { readonly kind: 'limiter'; ceiling: number }
);

export type AudioEffectKind = AudioEffect['kind'];

/** The effect of one kind. */
export type AudioEffectOf<K extends AudioEffectKind> = Extract<AudioEffect, { kind: K }>;

/** A channel of the mixer. All buses lead to the master. */
export interface Bus {
  readonly name: string;
  /** 0 to 1. */
  volume: number;
  /** Silences it and keeps the volume. */
  muted: boolean;
  /** Goes to another volume within this many seconds. */
  fadeTo(volume: number, seconds: number): void;
  /** How loud it is now, 0 to 1. For meters and mouths that move. */
  readonly level: number;
  /** The most sounds at a time. */
  maxVoices: number;
  /** The effects from the mixer and from scripts. The first runs first. */
  readonly effects: readonly AudioEffect[];
  /** Adds an effect at the end. Settings that are left out get usual values. */
  addEffect<K extends AudioEffectKind>(
    kind: K,
    settings?: Partial<Omit<AudioEffectOf<K>, 'kind'>>,
  ): AudioEffectOf<K>;
  /** Takes an effect away. */
  removeEffect(effect: AudioEffect): void;
}

/** The bus that all others lead to. A limiter at its end keeps loud sounds from crackling. */
export interface MasterBus extends Bus {
  /** The limiter doesn't let the game get louder than this, in decibels from -40 to 0. Default -1. */
  ceiling: number;
  /** By how many decibels the limiter turns the sound down now. 0 while there is no need to. */
  readonly reduction: number;
}

/** How to change the music. */
export interface MusicOptions {
  /** Seconds in which the old music fades out and the new one in. Default 1. */
  readonly fade?: number;
  /** 0 to 1. Default 1. */
  readonly volume?: number;
  /** Default true. */
  readonly loop?: boolean;
  /**
   * When to change: at once, or on the next beat or bar of the old music, whose `bpm` has to be in
   * the project. Default `now`.
   */
  readonly when?: 'now' | 'beat' | 'bar';
}

/**
 * Sounds and the mixer, as scripts see them. Browsers allow no sound before the first click or key
 * press. What is played before that is left out, except loops and music, which start then. The
 * same holds while the game is paused.
 *
 * A clip that the project doesn't have is reported as a warning and plays nothing.
 */
export interface AudioPlayer {
  /** Starts a clip and returns the voice, so it can be stopped or faded later. */
  play(clip: string, options?: PlayOptions): Voice;
  /** Plays a clip once, for sounds that need no more care. */
  playOneShot(clip: string, volume?: number): void;
  /** Plays music on the bus "Music", in place of what plays there. Null fades it out. */
  playMusic(clip: string | null, options?: MusicOptions): Voice | null;
  /** Pauses all sounds, or those on one bus. Sounds that start later play. */
  pauseAll(bus?: string): void;
  /** Goes on with what `pauseAll` has paused. */
  resumeAll(bus?: string): void;
  /** Stops all sounds, or those on one bus. */
  stopAll(bus?: string): void;
  /** What is playing now. */
  readonly playing: readonly Voice[];
  /** A bus of the mixer, or the master as "Master". Throws if there is none with this name. */
  bus(name: string): Bus;
  /** Everything goes through this one. */
  readonly master: MasterBus;
  /** Whose place counts for sounds in the world. Null is the camera. */
  listener: SoundPlace | null;
  /** Whether the browser allows sound yet. */
  readonly unlocked: boolean;
  /** Called when the browser allows sound, or at once if it does already. */
  onUnlock(listener: () => void): () => void;
}

/** The sound of one game. */
export interface AudioSystem extends AudioPlayer {
  /** Loads a sound that wasn't there from the start. One that can't be loaded is reported as a warning. */
  load(path: string): Promise<void>;
  /** Call once per frame. `camera` is where the world is heard from, unless there is a listener. */
  update(camera: Readonly<Vec2>): void;
  /** Holds everything where it is until `resume`. */
  pause(): void;
  resume(): void;
  destroy(): void;
}

/** An effect on a bus, as the project file has it. */
export type EffectDef = {
  readonly [K in AudioEffectKind]: { readonly kind: K } & Partial<Readonly<Omit<AudioEffectOf<K>, 'kind'>>>;
}[AudioEffectKind];

/** Turns a bus down while another one makes sound. */
export interface DuckDef {
  /** The other bus. */
  readonly by: string;
  /** How much quieter, in decibels. Default 9. */
  readonly db?: number;
  /** Seconds to go down. Default 0.05. */
  readonly attack?: number;
  /** Seconds to come back. Default 0.4. */
  readonly release?: number;
}

export interface BusDef {
  /** 0 to 1. Default 1. */
  readonly volume?: number;
  /** The most sounds at a time. One more ends the least important, or else the oldest. Default 16. */
  readonly maxVoices?: number;
  /** The first runs first. */
  readonly effects?: readonly EffectDef[];
  readonly duck?: DuckDef;
}

export interface MasterDef extends Pick<BusDef, 'volume' | 'effects'> {
  /** What the limiter at the end lets through at most, in decibels. Default -1. */
  readonly ceiling?: number;
}

export interface ClipDef {
  /** The bus that it plays on. Default "SFX". */
  readonly bus?: string;
  /** For music: beats per minute, so that it can be changed on a beat. */
  readonly bpm?: number;
  /** Default 4. */
  readonly beatsPerBar?: number;
  /** Seconds until the first beat of the first bar. Default 0. */
  readonly firstBeat?: number;
}

export interface MixerDef {
  /** The sounds of the game by path. */
  readonly clips: Readonly<Record<string, ClipDef>>;
  /** Has at least "Music" and "SFX". */
  readonly buses: Readonly<Record<string, BusDef>>;
  readonly master?: MasterDef;
}

export interface AudioOptions {
  readonly mixer: MixerDef;
  readonly loadFile: (path: string) => Promise<ArrayBuffer>;
}
