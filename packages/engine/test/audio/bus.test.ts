import { expect, test, vi } from 'vitest';
import { type Channel, MixerBus, MixerMaster } from '../../src/audio/bus.ts';
import { SilentAudio } from '../../src/audio/silent-audio.ts';

const createChannel = () => ({
  ...{ volume: 1, pan: 0, muted: false, maxVoices: 16 },
  fadeTo: vi.fn(),
  meter: () => [0.5, 1.5] as const,
  setEffects: vi.fn<Channel['setEffects']>(),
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
});

test('a bus stays between left and right, and its level is that of the louder side', () => {
  const bus = new MixerBus('SFX', createChannel());
  bus.pan = -3;
  expect(bus.pan).toBe(-1);
  expect(() => (bus.pan = NaN)).toThrow('The pan of a bus must be a number, not NaN');
  expect(bus.levels).toEqual([0.5, 1.5]);
  expect(bus.level).toBe(1);
});

test('the master has effects like any bus, and a ceiling that stays in range', () => {
  const channel = { ...createChannel(), ceiling: -1, reduction: () => 2.5 };
  const master = new MixerMaster(channel, [{ kind: 'lowPass' }]);
  expect(master).toMatchObject({ name: 'Master', ceiling: -1, reduction: 2.5, effects: [{ kind: 'lowPass' }] });
  master.ceiling = -6;
  expect(channel.ceiling).toBe(-6);
  master.ceiling = 3;
  expect(channel.ceiling).toBe(0);
  expect(() => (master.ceiling = NaN)).toThrow('The ceiling must be a number, not NaN');
});

test('a browser without sound only leaves the sound out', () => {
  const audio = new SilentAudio({ clips: {}, buses: { Music: {}, SFX: { volume: 0.5 } }, master: { volume: 0.8 } });
  const voice = audio.play('a.wav', { volume: 0.7 });
  voice.volume = 0.2;
  voice.stop(1);
  expect([voice.playing, voice.time, voice.volume, voice.bus.volume]).toEqual([false, 0, 0.2, 0.5]);
  expect(audio.playMusic('b.mp3')!.bus.name).toBe('Music');
  expect(audio.bus('Master')).toBe(audio.master);
  audio.master.fadeTo(0.1, 1);
  expect([audio.master.volume, audio.master.ceiling]).toEqual([0.1, -1]);
  expect(() => audio.play('a.wav', { bus: 'Sfx' })).toThrow('There is no bus "Sfx"');
});
