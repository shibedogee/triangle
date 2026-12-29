import type { AssetPath, BusName } from './names.js';
import type { Node2D } from './node.js';
import type { Point } from './math.js';
import type { Unsubscribe } from './events.js';

/** How to play a sound. */
export interface PlayOptions {
  /** Mixer bus. Default the one that the project gives the clip, or else "SFX". */
  readonly bus?: BusName;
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
  readonly at?: Node2D | Point;
  /** Up to this many meters away it has its full volume. Default 2. */
  readonly minDistance?: number;
  /** From this many meters on it can't be heard. Default 20. */
  readonly maxDistance?: number;
}

/** A sound that is playing. */
export interface Voice {
  /** The clip that it plays. */
  readonly clip: AssetPath;
  /** The bus that it plays on. */
  readonly bus: Bus;
  /** False when it has ended, was stopped, or never got a place on a full bus. */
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
  /** Takes away what is above `cutoff`, in hertz. Sounds muffled. */
  | { readonly kind: 'lowPass'; cutoff: number }
  /** Takes away what is below `cutoff`, in hertz. Sounds thin. */
  | { readonly kind: 'highPass'; cutoff: number }
  /** A room. `size` and `mix` are 0 to 1. */
  | { readonly kind: 'reverb'; size: number; mix: number }
  /** An echo after `time` seconds, at most 2. `feedback` and `mix` are 0 to 1. */
  | { readonly kind: 'delay'; time: number; feedback: number; mix: number }
  /** Makes loud sounds quieter from `threshold` decibels on. */
  | { readonly kind: 'compressor'; threshold: number; ratio: number }
  /** Doesn't let anything be louder than `ceiling` decibels. */
  | { readonly kind: 'limiter'; ceiling: number }
);

/** The kinds of effect. */
export type AudioEffectKind = AudioEffect['kind'];

/** A channel of the mixer. All buses lead to the master. */
export interface Bus {
  /** Its name. */
  readonly name: BusName;
  /** 0 to 1. The mixer shows it in decibels: 0.5 is about -6 dB. */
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
    settings?: Partial<Omit<Extract<AudioEffect, { kind: K }>, 'kind'>>,
  ): Extract<AudioEffect, { kind: K }>;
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
   * When to change: at once, or on the next beat or bar of the old music. For that, the project says
   * how fast that music is: `"bpm": 120` at its clip. Default `now`.
   */
  readonly when?: 'now' | 'beat' | 'bar';
}

/**
 * Sounds and the mixer. Browsers allow no sound before the first click or key press. What is
 * played before that is left out, except loops and music, which start then. In a browser that can't
 * play sound at all, everything here still works and stays silent.
 *
 * A clip that doesn't exist is reported as a warning and plays nothing. It doesn't stop the script.
 */
export declare const Audio: {
  /** Starts a clip on the mixer and returns the voice, so it can be stopped or faded later. */
  play(clip: AssetPath, options?: PlayOptions): Voice;
  /** Plays a clip once, for sounds that need no more care. */
  playOneShot(clip: AssetPath, volume?: number): void;
  /** Plays music on the bus "Music", in place of what plays there. Null fades it out. */
  playMusic(clip: AssetPath | null, options?: MusicOptions): Voice | null;
  /** Pauses all sounds, or those on one bus. Sounds that start later play. */
  pauseAll(bus?: BusName): void;
  /** Goes on with what `pauseAll` has paused. */
  resumeAll(bus?: BusName): void;
  /** Stops all sounds, or those on one bus. */
  stopAll(bus?: BusName): void;
  /** What is playing now. */
  readonly playing: readonly Voice[];
  /** A bus of the mixer, or the master as "Master". Throws if there is none with this name. */
  bus(name: BusName): Bus;
  /** Everything goes through this one. No sound plays on it directly, so it has no `maxVoices`. */
  readonly master: MasterBus;
  /** Whose place counts for sounds in the world. Null is the camera. */
  listener: Node2D | null;
  /** Whether the browser allows sound yet. */
  readonly unlocked: boolean;
  /** Called when the browser allows sound, or at once if it does already. */
  onUnlock(listener: () => void): Unsubscribe;
};

/** What the sound at a node is made from. */
export interface AudioEmitterDef {
  /** The sound. */
  readonly clip: AssetPath;
  /** Default the one that the project gives the clip, or else "SFX". */
  readonly bus?: BusName;
  /** 0 to 1. Default 1. */
  readonly volume?: number;
  /** Default 1. */
  readonly pitch?: number;
  /** Default false. */
  readonly loop?: boolean;
  /** Starts with the node. Default false. */
  readonly autoplay?: boolean;
  /** Gets quieter with distance. Default true. */
  readonly spatial?: boolean;
  /** Up to this many meters away it has its full volume. Default 2. */
  readonly minDistance?: number;
  /** From this many meters on it can't be heard. Default 20. */
  readonly maxDistance?: number;
}

/** A sound at the place of its node. It stops when the node is destroyed. */
export interface AudioEmitter {
  /** What the next `play()` plays. */
  clip: AssetPath;
  /** 0 to 1. */
  volume: number;
  /** 2 is an octave higher and twice as fast. */
  pitch: number;
  /** Whether the next `play()` repeats it until it is stopped. */
  loop: boolean;
  /** Whether it is playing. */
  readonly playing: boolean;
  /** Plays it from the start. What it played before is stopped. */
  play(): Voice;
  /** Ends it, and fades it out first if seconds are given. */
  stop(fadeSeconds?: number): void;
}
