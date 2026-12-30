import { type Channel, findBus, MixerBus, MixerMaster } from './bus.ts';
import { CEILING } from './effects.ts';
import { findRegion } from './regions.ts';
import type { AudioSystem, Bus, BusDef, MasterBus, MixerDef, MusicOptions, PlayOptions, Sounding, SoundPlace, SyncedOptions, SyncedTrackDef, SyncedTracks, Voice } from './types.ts';
import { PlayingVoice } from './voice.ts';

/** For browsers without sound. Everything can be called and set, and nothing plays. */
export class SilentAudio implements AudioSystem {
  readonly master: MasterBus;
  readonly playing: readonly Voice[] = [];
  readonly sounding: readonly Sounding[] = [];
  readonly sampleRate = 0;
  readonly bufferBytes = 0;
  readonly unlocked = false;
  listener: SoundPlace | null = null;
  readonly time = 0;
  readonly latency = 0;
  readonly heard = 0;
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

  levels(): readonly [number, number] {
    return [0, 0];
  }

  play(clip: string, options: PlayOptions = {}): Voice {
    const { volume = 1, pitch = 1, pan = 0, priority = 0, region } = options;
    if (region !== undefined) findRegion(region, [clip], this.#mixer);
    return new PlayingVoice({
      ...{ clip, volume, pitch, priority },
      bus: this.bus(options.bus ?? this.#mixer.clips[clip]?.bus ?? 'SFX'),
      duration: 0,
      loops: false,
      source: null,
      reach: null,
      heard: { gain: 1, pan },
      fadedAt: 0,
      now: () => 0,
    });
  }

  playOneShot(clip: string): void {
    this.play(clip);
  }

  playMusic(clip: string | null, { volume = 1, region }: MusicOptions = {}): Voice | null {
    return clip === null ? null : this.play(clip, { bus: 'Music', volume, ...(region !== undefined && { region }) });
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

  passed(): readonly [] {
    return [];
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
    steps: () => [],
    region: null,
    goTo: () => {},
  };
  return song;
}

function silentChannel({ volume = 1, pan = 0, maxVoices = 16 }: BusDef): Channel {
  const channel: Channel = {
    ...{ volume, pan, maxVoices },
    muted: false,
    fadeTo: (goal) => void (channel.volume = goal),
    meter: () => [0, 0],
    setEffects: () => {},
  };
  return channel;
}
