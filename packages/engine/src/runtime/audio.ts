import type { AudioPlayer, Bus, MasterBus, MusicOptions, PlayOptions as MixerPlayOptions, Voice } from '../audio/types.ts';
import { type Point, toVec2 } from '../math.ts';
import { Node2D } from './node.ts';
import { api, current } from './running.ts';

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
