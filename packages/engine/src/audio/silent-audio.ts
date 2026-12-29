import { type Channel, findBus, MixerBus, MixerMaster } from './bus.ts';
import { CEILING } from './effects.ts';
import type { AudioSystem, Bus, BusDef, MasterBus, MixerDef, MusicOptions, PlayOptions, SoundPlace, SyncedOptions, SyncedTrackDef, SyncedTracks, Voice } from './types.ts';
import { PlayingVoice } from './voice.ts';

/** For browsers without sound. Everything can be called and set, and nothing plays. */
export class SilentAudio implements AudioSystem {
  readonly master: MasterBus;
  readonly playing: readonly Voice[] = [];
  readonly unlocked = false;
  listener: SoundPlace | null = null;
  readonly time = 0;
  readonly latency = 0;
  offset = 0;
  readonly #mixer: MixerDef;
  readonly #buses: ReadonlyMap<string, Bus>;

  constructor(mixer: MixerDef) {
    this.#mixer = mixer;
    const { ceiling = CEILING, ...def } = mixer.master ?? {};
    this.master = new MixerMaster(Object.assign(silentChannel(def), { ceiling, reduction: () => 0 }), def.effects);
    const buses = Object.entries(mixer.buses).map(([name, def]) => new MixerBus(name, silentChannel(def), def.effects));
    this.#buses = new Map([...buses, this.master].map((bus) => [bus.name, bus]));
  }

  bus(name: string): Bus {
    return findBus(this.#buses, name);
  }

  play(clip: string, options: PlayOptions = {}): Voice {
    const { loop = false, volume = 1, pitch = 1, pan = 0 } = options;
    return new PlayingVoice({
      ...{ clip, loop, volume, pitch },
      bus: this.bus(options.bus ?? this.#mixer.clips[clip]?.bus ?? 'SFX'),
      duration: 0,
      source: null,
      reach: null,
      heard: { gain: 1, pan },
      from: 0,
      startsAt: 0,
      fadedAt: 0,
      now: () => 0,
    });
  }

  playOneShot(clip: string): void {
    this.play(clip);
  }

  playMusic(clip: string | null, { volume = 1 }: MusicOptions = {}): Voice | null {
    return clip === null ? null : this.play(clip, { bus: 'Music', volume });
  }

  /** A song that is over at once, as every sound here is. */
  playSynced(tracks: readonly (string | SyncedTrackDef)[], options: SyncedOptions = {}): SyncedTracks {
    return silentTracks(
      tracks.map((each) => {
        const { clip, name = clip, volume = 1, pan = 0, muted = false, bus = options.bus ?? 'Music' } = typeof each === 'string' ? { clip: each } : each;
        const track = { clip, name, bus: this.bus(bus), volume, pan, muted, fadeTo: (goal: number) => void (track.volume = goal) };
        return track;
      }),
      options,
    );
  }

  heardAt(): number {
    return 0;
  }

  beginFrame(): void {}
  pauseAll(): void {}
  resumeAll(): void {}
  stopAll(): void {}

  /** Never calls it, because there will be no sound. */
  onUnlock(): () => void {
    return () => {};
  }

  async load(): Promise<void> {}
  update(): void {}
  pause(): void {}
  resume(): void {}
  destroy(): void {}
}

function silentTracks(tracks: SyncedTracks['tracks'], { paused = false, speed = 1, loop = false, volume = 1 }: SyncedOptions): SyncedTracks {
  const song = {
    ...{ tracks, paused, speed, loop, volume, playing: false, duration: 0, time: 0 },
    loaded: Promise.resolve(),
    finished: Promise.resolve(),
    fadeTo: (goal: number) => void (song.volume = goal),
    stop: () => {},
    placeAt: () => song.time,
    whenAt: () => null,
  };
  return song;
}

function silentChannel({ volume = 1, maxVoices = 16 }: BusDef): Channel {
  const channel = {
    ...{ volume, maxVoices },
    muted: false,
    fadeTo: (goal: number) => void (channel.volume = goal),
    meter: () => 0,
    setEffects: () => {},
  };
  return channel;
}
