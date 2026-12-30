/** The contract between the sound and the rest of the engine. */
import type { Vec2 } from '../math.ts';
import type { Step } from './playhead.ts';

/** Something in the world that a sound can follow. Nodes fit. */
export interface SoundPlace {
  readonly alive: boolean;
  readonly worldPosition: Readonly<Vec2>;
}

/** A part of a clip, in seconds from its start. */
export interface RegionSpan {
  readonly from: number;
  readonly to: number;
}

/** When a sound goes to another region: at once, on its next beat or bar, or at the end of what it plays now. */
export type RegionStart = 'now' | 'beat' | 'bar' | 'end';

/** How to go to another region. */
export interface GoToOptions {
  /** Default `now`. For `beat` and `bar`, the clip needs a tempo. */
  readonly when?: RegionStart;
  /** Whether the region repeats. Default as before. */
  readonly loop?: boolean;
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
  /** Plays only this region of the clip, or this part of it. `loop` repeats it. */
  readonly region?: string | RegionSpan;
  /** Seconds to go from silence to `volume`. Default 0. */
  readonly fadeIn?: number;
  /** Seconds to wait first. Default 0. */
  readonly delay?: number;
  /** The exact moment to start at, in seconds on the clock of `time`. If it is over, it starts at once. */
  readonly when?: number;
  /** Seconds into the clip to start from. Default 0, or where the region begins. */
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
  /** The region that it plays, or null if it plays all of the clip or a part without a name. */
  readonly region: string | null;
  /** Goes on with another region of the clip. */
  goTo(region: string | RegionSpan, options?: GoToOptions): void;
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

/** A clip that plays together with others, with settings of its own. */
export interface SyncedTrackDef {
  readonly clip: string;
  /** What to call it. Default the name of the file without its ending. */
  readonly name?: string;
  /** Default that of the song. */
  readonly bus?: string;
  /** 0 to 1. Default 1. */
  readonly volume?: number;
  /** -1 is left, 1 is right. Default 0. */
  readonly pan?: number;
  /** Plays along without being heard. Default false. */
  readonly muted?: boolean;
}

export interface SyncedOptions {
  /** The bus of the tracks that name none. Default "Music". */
  readonly bus?: string;
  /** 0 to 1. Default 1. */
  readonly volume?: number;
  /** 2 is twice as fast and an octave higher. From 0.1 to 8. Default 1. */
  readonly speed?: number;
  /** Repeat until stopped. A shorter track waits for the longest one. Default false. */
  readonly loop?: boolean;
  /** Plays only this region of the first clip that has it, or this part of the song. `loop` repeats it. */
  readonly region?: string | RegionSpan;
  /** Seconds to go from silence to `volume`. Default 0. */
  readonly fadeIn?: number;
  /** Seconds of silence first, in which the time counts up to the start. Default 0. */
  readonly delay?: number;
  /** Seconds into the song to start from. Default 0, or where the region begins. */
  readonly from?: number;
  /** Waits until `paused` is set to false. Default false. */
  readonly paused?: boolean;
}

/** One of several clips that play as one. */
export interface SyncedTrack {
  readonly clip: string;
  readonly name: string;
  readonly bus: Bus;
  /** 0 to 1. */
  volume: number;
  /** Silences it. It goes on with the others. */
  muted: boolean;
  /** -1 is left, 1 is right. */
  pan: number;
  /** Goes to another volume within this many seconds. */
  fadeTo(volume: number, seconds: number): void;
}

/** How tracks go to another region. */
export interface LeaveOptions {
  /** Default as before. */
  readonly loop?: boolean;
  /** Where to leave, if the song would be at a place now. Default at once. The end of what plays is as far as it goes. */
  readonly leaveAt?: ((place: number) => number) | undefined;
}

/** Clips that play as one, to the exact sample. */
export interface SyncedTracks {
  readonly tracks: readonly SyncedTrack[];
  /** Done when all clips are there, just before they start. */
  readonly loaded: Promise<void>;
  /** False when it has ended or was stopped. */
  readonly playing: boolean;
  /** Done when it ends or is stopped. */
  readonly finished: Promise<void>;
  /** Seconds of the longest clip. 0 until all are loaded. */
  readonly duration: number;
  /** Where it is, in seconds, as the player hears it. Negative before the start. Setting it goes there. */
  time: number;
  paused: boolean;
  speed: number;
  loop: boolean;
  volume: number;
  fadeTo(volume: number, seconds: number): void;
  stop(fadeSeconds?: number): void;
  /** Where it is at a moment of the clock of the sound. */
  placeAt(at: number): number;
  /** The moment in which it comes to a place, on the clock of the sound. Null if it doesn't for now. */
  whenAt(place: number): number | null;
  /** The places that it goes through between two moments of the clock of the sound, in their order. */
  steps(after: number, until: number): readonly Step[];
  /** The region that is heard, or null if it plays everything or a part without a name. */
  readonly region: string | null;
  /** Goes on with another region of its clips. */
  goTo(region: string | RegionSpan, options?: LeaveOptions): void;
}

/** What the event of a region tells: that a sound has come into the region, or has left it. */
export interface RegionEvent<Sound> {
  /** The name of the region. */
  readonly region: string;
  /** The clip that has it. */
  readonly clip: string;
  /** True when the sound comes into the region, false when it leaves it or ends. */
  readonly entered: boolean;
  /** What plays the clip. */
  readonly sound: Sound;
}

/** The same with the name of the event. */
export interface RegionPassed extends RegionEvent<Voice | SyncedTracks> {
  readonly event: string;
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

/** A channel of the mixer. All buses lead to the master, some of them through another one. */
export interface Bus {
  readonly name: string;
  /** 0 to 2. 1 leaves the sound as it is. */
  volume: number;
  /** Silences it and keeps the volume. */
  muted: boolean;
  /** -1 is left, 1 is right. */
  pan: number;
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
  /** Plays only this region of the clip, or this part of it. */
  readonly region?: string | RegionSpan;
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
  /** Starts clips on the same sample and keeps them together. It waits until all of them are loaded. */
  playSynced(tracks: readonly (string | SyncedTrackDef)[], options?: SyncedOptions): SyncedTracks;
  /** Seconds on the clock of the sound, at which it is mixed now. */
  readonly time: number;
  /** Seconds from there to the ear, as far as the browser knows. */
  readonly latency: number;
  /** How much later than that the player hears it, in seconds. */
  offset: number;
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

/** A clip that plays, as the editor shows it. */
export interface Sounding {
  readonly clip: string;
  readonly bus: string;
  /** Seconds since the start of the clip. */
  readonly time: number;
  readonly duration: number;
  readonly loops: boolean;
}

/** The sound of one game. */
export interface AudioSystem extends AudioPlayer {
  /** Loads a sound that wasn't there from the start. One that can't be loaded is reported as a warning. */
  load(path: string): Promise<void>;
  /** Call at the start of each frame, with its time as `performance.now()` has it. */
  beginFrame(ms: number): void;
  /** The moment, on the clock of the sound, that the player hears at a time of `performance.now()`. */
  heardAt(ms: number): number;
  /** The one that is heard in this frame. */
  readonly heard: number;
  /** The regions with an event that the player has heard begin or end since the last call, in their order. */
  passed(): readonly RegionPassed[];
  /** Call once per frame. `camera` is where the world is heard from, unless there is a listener. */
  update(camera: Readonly<Vec2>): void;
  /** All clips that play now, those of songs too. */
  readonly sounding: readonly Sounding[];
  /** How loud a bus is now, left and right. 1 is 0 dB, and a bus can be louder than that. */
  levels(bus: string): readonly [left: number, right: number];
  /** What the clips take up that are ready to play. */
  readonly bufferBytes: number;
  /** Samples per second of what goes to the speakers. 0 without sound. */
  readonly sampleRate: number;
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
  /** 0 to 2. Default 1, which leaves the sound as it is. */
  readonly volume?: number;
  /** -1 is left, 1 is right. Default 0. */
  readonly pan?: number;
  /** The bus that it leads to. Default "Master". */
  readonly output?: string;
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

/** Where a song changes its tempo: at a beat, or at a time in seconds. */
export type TempoChange = (
  | { readonly beat: number; readonly time?: undefined }
  | { readonly time: number; readonly beat?: undefined }
) & {
  /** Beats per minute from there on. */
  readonly bpm: number;
  /** Begins a new bar there, with so many beats from then on. */
  readonly beatsPerBar?: number;
};

/** A part of a clip that has a name. */
export interface RegionDef extends RegionSpan {
  /** What it is called in `Events` when a sound comes into it or leaves it. */
  readonly event?: string;
  /** For the editor, such as "#FFB224". */
  readonly color?: string;
}

export interface ClipDef {
  /** The bus that it plays on. Default "SFX". */
  readonly bus?: string;
  /** For music: beats per minute, so that songs count their beats and music can change on one. */
  readonly bpm?: number;
  /** Default 4. */
  readonly beatsPerBar?: number;
  /** Seconds until the first beat of the first bar. Default 0. */
  readonly firstBeat?: number;
  /** Where the music gets faster or slower, in the order of the clip. */
  readonly tempoChanges?: readonly TempoChange[];
  /** Parts of the clip by name. They can overlap. */
  readonly regions?: Readonly<Record<string, RegionDef>>;
  /** Seconds at its start in which it goes from silence to its full volume. Default 0. */
  readonly fadeIn?: number;
  /** Seconds at its end in which it goes to silence. Default 0. */
  readonly fadeOut?: number;
  /**
   * Reads the file while it plays, for long music. A minute takes some 23 MB otherwise. It starts a few hundredths of a
   * second less exactly then. Clips with regions, and songs of `playSynced`, are always read as a whole. Default false.
   */
  readonly stream?: boolean;
  /** For exports: false leaves the file as it is. Default true. */
  readonly encode?: boolean;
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
  /** How long a sound is, where its file has more after that. */
  readonly secondsOf?: (path: string) => number | undefined;
  /** Told why something can't be heard, once for each reason. By default that goes to the browser's console. */
  readonly onWarning?: ((warning: Error) => void) | undefined;
}
