import { tempoOf } from '../audio/tempo.ts';
import type { AudioPlayer, Bus, MasterBus, MusicOptions, PlayOptions as MixerPlayOptions, SyncedTrackDef, Voice } from '../audio/types.ts';
import { type Point, toVec2 } from '../math.ts';
import { Node2D } from './node.ts';
import { api, current } from './running.ts';
import { Song, type SongOptions } from './song.ts';

export interface PlayOptions extends Omit<MixerPlayOptions, 'at'> {
  /** Plays it at a place in the world, or at a node and follows it. Far away it is quieter. */
  readonly at?: Node2D | Point;
}

const audio = (): AudioPlayer => current('Audio').audio;

/** The path of a clip whose name is short, such as `jump.wav`. */
const pathOf = (clip: string): string => current('Audio').assets.resolve(clip);

const placeOf = (at: Node2D | Point): MixerPlayOptions['at'] => (at instanceof Node2D ? at : toVec2(at));

/** Sounds and the mixer of the running game. */
export const Audio = api({
  play(clip: string, { at, ...options }: PlayOptions = {}): Voice {
    return audio().play(pathOf(clip), at === undefined ? options : { ...options, at: placeOf(at) });
  },
  playOneShot(clip: string, volume?: number): void {
    audio().playOneShot(pathOf(clip), volume);
  },
  playMusic(clip: string | null, options?: MusicOptions): Voice | null {
    return audio().playMusic(clip === null ? null : pathOf(clip), options);
  },
  playSynced(tracks: readonly (string | SyncedTrackDef)[], { tempo, ...options }: SongOptions = {}): Song {
    const { audio, project, songs } = current('Audio');
    if (tracks.length === 0) throw new Error('Audio.playSynced needs at least one clip');
    const defs = tracks.map((each) => (typeof each === 'string' ? { clip: pathOf(each) } : { ...each, clip: pathOf(each.clip) }));
    const tempos = defs.map(({ clip }) => tempoOf(project.audio.clips[clip] ?? {}));
    const synced = audio.playSynced(defs, options);
    return songs.add(new Song(audio, synced, tempo ?? tempos.find((each) => each !== null) ?? null), synced);
  },
  get time(): number {
    return audio().time;
  },
  get latency(): number {
    return audio().latency;
  },
  get offset(): number {
    return audio().offset;
  },
  set offset(offset: number) {
    if (!Number.isFinite(offset)) throw new TypeError(`Audio.offset must be a number of seconds, not ${offset}`);
    const { audio, storage } = current('Audio');
    audio.offset = offset;
    storage.setSetting('sound', { offset });
  },
  pauseAll(bus?: string): void {
    audio().pauseAll(bus);
  },
  resumeAll(bus?: string): void {
    audio().resumeAll(bus);
  },
  stopAll(bus?: string): void {
    audio().stopAll(bus);
  },
  bus: (name: string): Bus => audio().bus(name),
  onUnlock: (listener: () => void): (() => void) => audio().onUnlock(listener),
  get playing(): readonly Voice[] {
    return audio().playing;
  },
  get master(): MasterBus {
    return audio().master;
  },
  get listener(): Node2D | null {
    return audio().listener as Node2D | null;
  },
  set listener(node: Node2D | null) {
    audio().listener = node;
  },
  get unlocked(): boolean {
    return audio().unlocked;
  },
});
