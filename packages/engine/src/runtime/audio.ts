import type { AudioPlayer, MusicOptions, PlayOptions } from '../audio/types.ts';
import { current } from './running.ts';


const audio = (): AudioPlayer => current('Audio').audio;

/** Sounds and the mixer of the running game. */
export const Audio: AudioPlayer = Object.freeze({
  play: (clip: string, options?: PlayOptions) => audio().play(clip, options),
  playOneShot: (clip: string, volume?: number) => audio().playOneShot(clip, volume),
  playMusic: (clip: string | null, options?: MusicOptions) => audio().playMusic(clip, options),
  stopAll: (bus?: string) => audio().stopAll(bus),
  bus: (name: string) => audio().bus(name),
  onUnlock: (listener: () => void) => audio().onUnlock(listener),
  get playing() {
    return audio().playing;
  },
  get master() {
    return audio().master;
  },
  get unlocked() {
    return audio().unlocked;
  },
});
