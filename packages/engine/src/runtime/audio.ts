import type { AudioPlayer, MusicOptions, PlayOptions } from '../audio/types.ts';

let running: AudioPlayer | null = null;

/** Makes `Audio` use this mixer. With several games on a page, each does it in its turn. */
export function bindAudio(audio: AudioPlayer): void {
  running = audio;
}

export function unbindAudio(audio: AudioPlayer): void {
  if (running === audio) running = null;
}

function current(): AudioPlayer {
  if (running === null) throw new Error('Audio can only be used while a game runs');
  return running;
}

/** Sounds and the mixer of the running game. */
export const Audio: AudioPlayer = Object.freeze({
  play: (clip: string, options?: PlayOptions) => current().play(clip, options),
  playOneShot: (clip: string, volume?: number) => current().playOneShot(clip, volume),
  playMusic: (clip: string | null, options?: MusicOptions) => current().playMusic(clip, options),
  stopAll: (bus?: string) => current().stopAll(bus),
  bus: (name: string) => current().bus(name),
  onUnlock: (listener: () => void) => current().onUnlock(listener),
  get playing() {
    return current().playing;
  },
  get master() {
    return current().master;
  },
  get unlocked() {
    return current().unlocked;
  },
});
