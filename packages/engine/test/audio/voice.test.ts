import type { Voice as ZvukVoice } from '@schmooky/zvuk';
import { expect, test } from 'vitest';
import { TempoMap } from '../../src/audio/tempo.ts';
import { type Bus } from '../../src/audio/types.ts';
import { ClipSource } from '../../src/audio/source.ts';
import { leastOf, PlayingVoice } from '../../src/audio/voice.ts';

let now = 0;

function createVoice(parts: { loop?: boolean; pitch?: number; startsAt?: number; from?: number }): PlayingVoice {
  now = 0;
  const zvuk = {
    isPaused: false,
    isDone: false,
    pause: () => void (zvuk.isPaused = true),
    resume: () => void (zvuk.isPaused = false),
    setPlaybackRate: () => {},
  };
  const { loop = false, pitch = 1, startsAt = 0, from = 0 } = parts;
  return new PlayingVoice({
    ...{ clip: 'a.wav', bus: {} as Bus, duration: 10, volume: 1, pitch, priority: 0, loops: loop },
    source: new ClipSource(zvuk as unknown as ZvukVoice, { ...{ loop, duration: 10, pitch, from }, at: startsAt, now: () => now }),
    reach: null,
    heard: { gain: 1, pan: 0 },
    fadedAt: 0,
    now: () => now,
  });
}

test('the time in the clip follows pauses, pitch, a late start and repeats', () => {
  const voice = createVoice({ loop: true, startsAt: 2, from: 1 });
  now = 1;
  expect(voice.time).toBe(1);
  now = 4;
  expect(voice.time).toBe(3);
  voice.pitch = 2;
  now = 5;
  expect(voice.time).toBe(5);
  voice.paused = true;
  now = 50;
  expect(voice.time).toBe(5);
  voice.paused = false;
  now = 53;
  expect(voice.time).toBe(1);
  const once = createVoice({});
  now = 11;
  expect(once.time).toBe(10);
});

test('it knows when the next beat and bar come', () => {
  const voice = createVoice({ loop: true, pitch: 2 });
  now = 0.6;
  const tempo = new TempoMap({ bpm: 120, firstBeat: 0.1 });
  const until = (what: 'beat' | 'bar'): number => voice.secondsUntil((time) => tempo.timeOfNext(what, time));
  // At 1.2 in the clip, with a beat every half second from 0.1 on, heard at double speed.
  expect(until('beat')).toBeCloseTo(0.2);
  expect(until('bar')).toBeCloseTo(0.45);
  now = 4.9;
  // The clip starts again before the next beat.
  expect(until('beat')).toBeCloseTo(0.15);
});

test('a sound that plays its whole clip says what it needs to go to a region', () => {
  expect(() => createVoice({}).goTo('chorus')).toThrow('give the clip regions in the Audio sheet');
});

test('for one more sound the least important one goes, or else the oldest', () => {
  const voices = [2, 1, 1, 3].map((priority) => ({ priority }) as PlayingVoice);
  expect(leastOf(voices, 1)).toBe(voices[1]);
  expect(leastOf(voices, 0)).toBeNull();
  expect(leastOf([], 5)).toBeNull();
});
