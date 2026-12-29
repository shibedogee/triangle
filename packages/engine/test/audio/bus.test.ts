import { expect, test, vi } from 'vitest';
import { type Channel, MixerBus } from '../../src/audio/bus.ts';
import { SilentAudio } from '../../src/audio/silent-audio.ts';

const createChannel = () => ({
  ...{ volume: 1, muted: false, maxVoices: 16 },
  fadeTo: vi.fn(),
  meter: () => 0.5,
  setEffects: vi.fn<NonNullable<Channel['setEffects']>>(),
});

test('effects can be added, changed, turned off and taken away, and are told once', async () => {
  const channel = createChannel();
  const bus = new MixerBus('SFX', channel, [{ kind: 'reverb', size: 0.9 }]);
  const [reverb] = bus.effects;
  expect(reverb).toMatchObject({ kind: 'reverb', enabled: true, size: 0.9, mix: 0.3 });
  const muffle = bus.addEffect('lowPass', { cutoff: 800 });
  muffle.cutoff = 400;
  muffle.cutoff = 1e9;
  expect(muffle.cutoff).toBe(20_000);
  bus.effects[0]!.enabled = false;
  expect(channel.setEffects).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(channel.setEffects.mock.calls).toEqual([
    [
      [
        { id: expect.any(Number), kind: 'reverb', enabled: false, settings: { size: 0.9, mix: 0.3 } },
        { id: expect.any(Number), kind: 'lowPass', enabled: true, settings: { cutoff: 20_000 } },
      ],
    ],
  ]);
  bus.removeEffect(reverb!);
  await Promise.resolve();
  expect(channel.setEffects.mock.lastCall![0]).toHaveLength(1);
  expect(bus.effects).toEqual([muffle]);
});

test('mistakes with effects and limits are found', () => {
  const bus = new MixerBus('SFX', createChannel());
  expect(() => bus.addEffect('echo' as 'delay')).toThrow('There is no effect "echo". The kinds are: lowPass,');
  const delay = bus.addEffect('delay');
  expect(() => (delay.time = NaN)).toThrow('The time of an effect must be a number, not NaN');
  expect(() => (bus.maxVoices = 0)).toThrow('at least 1 sound');
  const master = new MixerBus('Master', { ...createChannel(), setEffects: null });
  expect(() => master.addEffect('reverb')).toThrow("Master can't have effects beside its limiter");
});

test('a browser without sound only leaves the sound out', () => {
  const audio = new SilentAudio({ clips: {}, buses: { Music: {}, SFX: { volume: 0.5 } } });
  const voice = audio.play('a.wav', { volume: 0.7 });
  voice.volume = 0.2;
  voice.stop(1);
  expect([voice.playing, voice.time, voice.volume, voice.bus.volume]).toEqual([false, 0, 0.2, 0.5]);
  expect(audio.playMusic('b.mp3')!.bus.name).toBe('Music');
  expect(() => audio.play('a.wav', { bus: 'Sfx' })).toThrow('There is no bus "Sfx"');
});
