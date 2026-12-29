import { expect, test } from 'vitest';
import { HeardClock, type SoundClock } from '../../src/audio/heard-clock.ts';

/** The clock of the sound runs in blocks, as in browsers, and begins half a second after the other. */
const blocks = (now: number, block: number): number => Math.floor((now - 0.5) / block + 1e-9) * block;

/** Like Chrome 159 with a virtual sound card: it tells which moment of the sound comes out now. */
const chrome = (now: number): SoundClock => ({
  currentTime: blocks(now, 0.01),
  baseLatency: 0.01,
  outputLatency: 0.032,
  getOutputTimestamp: () => {
    const last = Math.floor(now * 100) / 100;
    // It is off by up to 0.15 ms.
    return { performanceTime: last * 1000, contextTime: last - 0.542 + 0.00015 * Math.sin(now * 777) };
  },
});

/** Like Firefox 146: larger blocks, and a timestamp that leaves the latency out. */
const firefox = (now: number): SoundClock => {
  const currentTime = blocks(now, 1024 / 48000);
  return {
    currentTime,
    baseLatency: 0,
    outputLatency: 0.047,
    getOutputTimestamp: () => ({ performanceTime: (now - 0.047) * 1000, contextTime: currentTime - 0.047 }),
  };
};

const safari = (now: number): SoundClock => ({ currentTime: blocks(now, 0.01), baseLatency: 0.003 });

/** Frames of a screen with 60 Hz. The last seconds of them count. */
function follow(clockAt: (now: number) => SoundClock, seconds: number, clock = new HeardClock()): { now: number; heard: number }[] {
  const frames: { now: number; heard: number }[] = [];
  for (let frame = 0; frame < seconds * 60; frame++) {
    const now = 2 + frame / 60.3;
    clock.read(clockAt(now), now * 1000);
    frames.push({ now, heard: clock.at(now * 1000) });
  }
  return frames;
}

test.each([
  ['Chrome', chrome, 0.542, 0.0003],
  ['Firefox', firefox, 0.547, 0.0015],
  ['a browser that tells little', safari, 0.503, 0.001],
] as const)('in %s it says what is heard now, without the steps of the sound', (_name, clockAt, behind, near) => {
  const frames = follow(clockAt, 6).slice(120);
  for (const { now, heard } of frames) expect(Math.abs(now - behind - heard)).toBeLessThan(near);
});

test('it never goes back, and never faster or slower than the music by much', () => {
  const frames = follow(firefox, 10);
  for (let i = 60; i < frames.length; i++) {
    const [before, after] = [frames[i - 1]!, frames[i]!];
    const pace = (after.heard - before.heard) / (after.now - before.now);
    expect(pace).toBeGreaterThan(0.95);
    expect(pace).toBeLessThan(1.05);
  }
});

test('a moment that is over is asked for in the same way', () => {
  const clock = new HeardClock();
  const { now, heard } = follow(chrome, 3, clock).at(-1)!;
  expect(clock.at((now - 0.1) * 1000)).toBeCloseTo(heard - 0.1, 6);
});

test('it finds back at once after the sound has stumbled, or other headphones are on', () => {
  const clock = new HeardClock();
  follow(chrome, 3, clock);
  const late = (now: number): SoundClock => ({ ...chrome(now - 0.3), outputLatency: 0.032 });
  const after = (now: number): SoundClock => {
    const { getOutputTimestamp, ...rest } = late(now);
    return { ...rest, getOutputTimestamp: () => ({ ...getOutputTimestamp!(), performanceTime: getOutputTimestamp!().performanceTime! + 300 }) };
  };
  const frames: number[] = [];
  for (let frame = 0; frame < 60; frame++) {
    const now = 5 + frame / 60;
    clock.read(after(now), now * 1000);
    frames.push(now - 0.842 - clock.at(now * 1000));
  }
  expect(Math.abs(frames.at(-1)!)).toBeLessThan(0.0005);
  expect(frames.filter((off) => Math.abs(off) > 0.01).length).toBeLessThan(30);
});

test('it stands still while the sound does', () => {
  const clock = new HeardClock();
  const { heard, now } = follow(chrome, 3, clock).at(-1)!;
  clock.stop(now * 1000);
  expect(clock.at((now + 5) * 1000)).toBe(heard);
  // Before that moment it still knows.
  expect(clock.at((now - 0.1) * 1000)).toBeCloseTo(heard - 0.1, 6);
  // From here on, the clock of the sound is 5 s further behind.
  const later = (at: number): SoundClock => chrome(at - 5);
  for (let frame = 0; frame < 30; frame++) {
    const at = now + 5 + frame / 60;
    const { getOutputTimestamp, ...rest } = later(at);
    clock.read({ ...rest, getOutputTimestamp: () => ({ ...getOutputTimestamp!(), performanceTime: getOutputTimestamp!().performanceTime! + 5000 }) }, at * 1000);
  }
  expect(clock.at((now + 5.5) * 1000)).toBeCloseTo(now + 0.5 - 0.542, 2);
});

test('before any sound it is at the beginning', () => {
  expect(new HeardClock().at(12_345)).toBe(0);
});
