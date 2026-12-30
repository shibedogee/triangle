import type { AssetPath, BusName, RegionName } from './names.js';
import type { Node2D } from './node.js';
import type { Point } from './math.js';
import type { Unsubscribe } from './events.js';

/** A part of a clip without a name, in seconds from the start of the clip. */
export interface RegionSpan {
  /** Where it begins. */
  readonly from: number;
  /** Where it ends. */
  readonly to: number;
}

/**
 * When a sound goes to another region: at once, on its next beat or bar, or at the end of the region that plays now. The end
 * joins the two to the sample, so nothing is heard of it.
 */
export type RegionStart = 'now' | 'beat' | 'bar' | 'end';

/** How to go to another region. */
export interface GoToOptions {
  /** Default `now`. For `beat` and `bar`, the clip needs a tempo in the Audio sheet. */
  readonly when?: RegionStart;
  /** Whether the new region repeats. Default as the sound did before. */
  readonly loop?: boolean;
}

/**
 * What the event of a region tells. The Audio sheet gives a region its event, and scripts listen with
 * `Events.on('boss-music', ({ region, entered }) => …)`.
 *
 * It is told in the frame in which the player hears the sound come into the region or leave it. A sound also leaves its
 * regions when it ends, is stopped or goes elsewhere. One that repeats in its region doesn't leave it each time.
 */
export interface RegionEvent {
  /** The name of the region. */
  readonly region: string;
  /** The clip that has it. */
  readonly clip: AssetPath;
  /** True when the sound comes into the region, false when it leaves it. */
  readonly entered: boolean;
  /** What plays the clip: a `Voice`, or a `Song` for clips of `Audio.playSynced`. */
  readonly sound: Voice | Song;
}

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
  /** Plays only this region of the clip, or a part such as `{ from: 2, to: 3.5 }`. `loop` repeats just that. */
  readonly region?: RegionName | RegionSpan;
  /** Seconds to go from silence to `volume`. Default 0. */
  readonly fadeIn?: number;
  /** Seconds to wait first. Default 0. */
  readonly delay?: number;
  /**
   * The exact moment to start at, in seconds as `Audio.time` counts them, such as `Audio.time + 0.5`. If it is
   * over, the sound starts at once. For a place in a song there is `song.playAt`.
   */
  readonly when?: number;
  /** Seconds into the clip to start from. Default 0, or where the region begins. */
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
  /** The region that is heard, or null if all of the clip plays, or a part without a name. */
  readonly region: string | null;
  /**
   * Goes on with another region of the clip, or a part such as `{ from: 2, to: 3.5 }`. That works for clips that have
   * regions, and for sounds that were started with one.
   */
  goTo(region: RegionName | RegionSpan, options?: GoToOptions): void;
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
  /** 0 to 2. 1 leaves the sound as it is. The mixer shows it in decibels: 0.5 is about -6 dB, and 2 about +6 dB. */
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
  /** Plays only this region of the clip, or a part such as `{ from: 2, to: 30 }`. */
  readonly region?: RegionName | RegionSpan;
  /**
   * When to change: at once, or on the next beat or bar of the old music. For that, the project says
   * how fast that music is: `"bpm": 120` at its clip. Default `now`.
   */
  readonly when?: 'now' | 'beat' | 'bar';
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

/** How fast a song is, and where its beats are. */
export interface Tempo {
  /** Beats per minute. */
  readonly bpm: number;
  /** Default 4. */
  readonly beatsPerBar?: number;
  /** Seconds until the first beat of the first bar, which is beat 0. Default 0. */
  readonly firstBeat?: number;
  /** Where the song gets faster or slower, in the order of the song. */
  readonly changes?: readonly TempoChange[];
}

/** A clip that plays together with others, with settings of its own. */
export interface SyncedTrackDef {
  /** The sound. */
  readonly clip: AssetPath;
  /** What to call it in `song.track(name)`. Default the name of the file without its ending. */
  readonly name?: string;
  /** Default that of the song. */
  readonly bus?: BusName;
  /** 0 to 1. Default 1. */
  readonly volume?: number;
  /** -1 is left, 1 is right. Default 0. */
  readonly pan?: number;
  /** Plays along without being heard. Default false. */
  readonly muted?: boolean;
}

/** How to play a song. */
export interface SongOptions {
  /** The mixer bus of the tracks that name none. Default "Music". */
  readonly bus?: BusName;
  /** 0 to 1. Default 1. */
  readonly volume?: number;
  /** 2 is twice as fast and an octave higher. From 0.1 to 8. Default 1. */
  readonly speed?: number;
  /** Repeat until stopped. A shorter track waits for the longest one. Default false. */
  readonly loop?: boolean;
  /**
   * Plays only this region, or a part such as `{ from: 2, to: 30 }`. `loop` repeats just that. The first of the clips that has a
   * region of this name says where it is, and all tracks go along.
   */
  readonly region?: RegionName | RegionSpan;
  /** Seconds to go from silence to `volume`. Default 0. */
  readonly fadeIn?: number;
  /** Seconds of silence first, in which `time` counts up to 0. For a "3, 2, 1". Default 0. */
  readonly delay?: number;
  /** Seconds into the song to start from. Default 0, or where the region begins. */
  readonly from?: number;
  /** Waits until `paused` is set to false. Default false. */
  readonly paused?: boolean;
  /** Default the one that the project gives the first clip that has one. */
  readonly tempo?: Tempo;
}

/** One track of a song. */
export interface SyncedTrack {
  /** The clip that it plays. */
  readonly clip: AssetPath;
  /** What `song.track(name)` finds it by. */
  readonly name: string;
  /** The bus that it plays on. */
  readonly bus: Bus;
  /** 0 to 1. */
  volume: number;
  /** Silences it. It goes on with the others, so it is at the right place when it is heard again. */
  muted: boolean;
  /** -1 is left, 1 is right. */
  pan: number;
  /** Goes to another volume within this many seconds. */
  fadeTo(volume: number, seconds: number): void;
}

/** How to play a sound at a place in a song. */
export type SongSoundOptions = Omit<PlayOptions, 'at' | 'delay' | 'when'>;

/**
 * Clips that play as one, from `Audio.playSynced`. They start, pause, repeat and change their speed on the same
 * sample of the sound, so they can't drift apart.
 *
 * Its clock follows the sound and not the frames: `time` and `beat` are what the player hears right now. Place notes
 * by them in every frame, instead of adding up `Time.delta`.
 */
export interface Song {
  /** Its tracks, in the order in which they were given. */
  readonly tracks: readonly SyncedTrack[];
  /** The track with this name, or with this clip. Throws if there is none. */
  track(name: string): SyncedTrack;
  /** Done when all clips are loaded. The song starts then, unless it is paused. */
  readonly loaded: Promise<void>;
  /** False once it has ended or was stopped. It is over then: play it again with `Audio.playSynced`. */
  readonly playing: boolean;
  /** Done when it ends or is stopped. */
  readonly finished: Promise<void>;
  /** Seconds of the longest clip. 0 until all are loaded. */
  readonly duration: number;
  /** Seconds into the song that the player hears now. Negative before the start. Setting it goes there. */
  time: number;
  /** While true, it stands still. `Game.pause()` doesn't do that by itself. */
  paused: boolean;
  /** 2 is twice as fast and an octave higher. From 0.1 to 8. */
  speed: number;
  /** Whether it begins again at its end. */
  loop: boolean;
  /** The region that is heard, or null if all of the song plays, or a part without a name. */
  readonly region: string | null;
  /** Goes on with another region of its clips, or a part such as `{ from: 2, to: 30 }`. All tracks go along. */
  goTo(region: RegionName | RegionSpan, options?: GoToOptions): void;
  /** 0 to 1, for all tracks. */
  volume: number;
  /** Goes to another volume within this many seconds. */
  fadeTo(volume: number, seconds: number): void;
  /** Ends it, and fades it out first if seconds are given. */
  stop(fadeSeconds?: number): void;

  /** The beat that the player hears now, with its fraction: 4.5 is halfway from beat 4 to beat 5. The first is 0. */
  readonly beat: number;
  /** The bar that the player hears now, with its fraction. The first is 0. */
  readonly bar: number;
  /** Beats per minute at this place of the song. `speed` doesn't change it. */
  readonly bpm: number;
  /** Seconds into the song at which a beat is. */
  beatToTime(beat: number): number;
  /** The beat, with its fraction, at so many seconds into the song. */
  timeToBeat(time: number): number;
  /**
   * Called in the frame in which a beat is heard, and once for each beat even if a frame was slow. With
   * `every` 0.5 also on the half beats, with 2 on every other beat.
   */
  onBeat(listener: (beat: number) => void, every?: number): Unsubscribe;
  /** Called in the frame in which a bar begins. */
  onBar(listener: (bar: number) => void): Unsubscribe;

  /**
   * Seconds into the song that the player heard when something happened, to the millisecond. What happened is
   * one of `Input.events`, a pointer, or anything else with a `time` on the clock of `Time.clock`.
   */
  timeOf(event: { readonly time: number }): number;
  /**
   * Plays a sound at the exact moment in which the song gets to `time`. Ask for it 0.1 seconds ahead or more. It
   * plays once, and moves along if the song is paused or goes elsewhere. Returns what calls it off.
   */
  playAt(time: number, clip: AssetPath, options?: SongSoundOptions): Unsubscribe;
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
  /**
   * Plays several clips as one song. They wait for each other to load and then start on the same sample. A
   * track is a clip, or a clip with settings of its own.
   */
  playSynced(tracks: readonly (AssetPath | SyncedTrackDef)[], options?: SongOptions): Song;
  /** Seconds on the exact clock of the sound, for `when` in `Audio.play`. What starts now is heard `latency` later. */
  readonly time: number;
  /** Seconds that sound takes from the game to the ear, as far as the browser knows, and `offset`. */
  readonly latency: number;
  /**
   * How many seconds later than the browser says the player hears the sound, as with some wireless headphones. Songs count
   * with it. It is remembered for the next visit. Default 0.
   */
  offset: number;
  /** Pauses all sounds, or those on one bus. Sounds that start later play. */
  pauseAll(bus?: BusName): void;
  /** Goes on with what `pauseAll` has paused. */
  resumeAll(bus?: BusName): void;
  /** Stops all sounds, or those on one bus. */
  stopAll(bus?: BusName): void;
  /** What is playing now, without the songs of `playSynced`. */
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
  /** Plays only this region of it. */
  readonly region?: RegionName;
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
  /** Which region of it the next `play()` plays. Null is all of the clip. */
  region: RegionName | null;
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
