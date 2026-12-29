import { expect, test } from 'vitest';
import { betterEnd, seamOf, type Sound, withoutPause } from '../src/project/seam.ts';

const RATE = 48_000;

/** A sound by its value at each second. */
const make = (seconds: number, valueAt: (time: number) => number): Sound => ({ channels: [Float32Array.from({ length: seconds * RATE }, (_, index) => valueAt(index / RATE))], rate: RATE });

const tone = (pitch: number, loud = 0.5) => (time: number): number => loud * Math.sin(2 * Math.PI * pitch * time);

test('whole waves repeat without a jump, and a cut wave clicks', () => {
  const sound = make(2, tone(100));
  expect(seamOf(sound, 0, 1)).toBeNull();
  // A quarter of a wave more.
  const seam = seamOf(sound, 0, 1.0025);
  expect(seam).toMatchObject({ kind: 'click' });
  expect(seam!.amount).toBeGreaterThan(50);
});

test('the end moves to where the start goes on from it', () => {
  const sound = make(2, tone(100));
  const end = betterEnd(sound, 0, 1.0025)!;
  // A whole number of waves, and the nearest one.
  expect((end * 100) % 1).toBeCloseTo(0, 1);
  expect(Math.abs(end - 1.0025)).toBeLessThan(0.006);
  expect(seamOf(sound, 0, end)).toBeNull();
  // Also in the middle of the clip, from a place that is no zero.
  const middle = betterEnd(sound, 0.5025, 1)!;
  expect(seamOf(sound, 0.5025, 1)).toMatchObject({ kind: 'click' });
  expect(seamOf(sound, 0.5025, middle)).toBeNull();
});

test('a jump of a whole wave in all channels at once is found in each of them', () => {
  const [left, right] = [make(2, tone(100)), make(2, tone(130))];
  const both: Sound = { channels: [left.channels[0]!, right.channels[0]!], rate: RATE };
  // 100 whole waves on the left and 130 on the right.
  expect(seamOf(both, 0, 1)).toBeNull();
  expect(seamOf(both, 0, 1.01)).toMatchObject({ kind: 'click' });
});

test('noise has large steps everywhere, so none of them is a click', () => {
  let seed = 1;
  const noise = make(1, () => { seed = (seed * 16_807) % 2_147_483_647; return (seed / 2_147_483_647 - 0.5) * 0.6; });
  expect(seamOf(noise, 0.1, 0.7)).toBeNull();
});

test('silence at both ends is one pause, which can be cut out', () => {
  const sound = make(2, (time) => (time > 0.2 && time < 1.5 ? tone(100)(time) : 0));
  expect(seamOf(sound, 0, 2)).toEqual({ kind: 'pause', over: expect.closeTo(0.7 / 0.15, 1), amount: expect.closeTo(0.7, 2) });
  const cut = withoutPause(sound, 0, 2)!;
  expect([cut.from, cut.to]).toEqual([expect.closeTo(0.19, 2), expect.closeTo(1.51, 2)]);
  expect(seamOf(sound, cut.from, cut.to)).toBeNull();
  const silent = make(1, () => 0);
  expect([seamOf(silent, 0, 1), withoutPause(silent, 0, 1)]).toEqual([null, null]);
});

test('a start that is much louder than the end is heard, but not a fade into silence', () => {
  const fading = make(2, (time) => tone(100, 0.5 * 0.1 ** time)(time));
  // 20 dB in each second.
  expect(seamOf(fading, 0, 1)).toMatchObject({ kind: 'level', amount: expect.closeTo(18, 0) });
  expect(seamOf(fading, 0, 0.4)).toBeNull();
});

test('regions that are too short or out of the clip have no seam', () => {
  const sound = make(1, tone(100));
  expect(seamOf(sound, 0.5, 0.5)).toBeNull();
  expect(seamOf(sound, 3, 4)).toBeNull();
  expect(seamOf({ channels: [], rate: RATE }, 0, 1)).toBeNull();
});
