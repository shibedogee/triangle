import { expect, test } from 'vitest';
import { createEffect, Ducker, type Effect, readSettings } from '../../src/audio/effects.ts';

const RATE = 48000;
const BLOCK = 128;

/** Sends one click of full volume through an effect and returns what comes out on the left. */
function click(effect: Effect, seconds: number, first = 1): Float32Array {
  const blocks = Math.ceil((seconds * RATE) / BLOCK);
  const out = new Float32Array(blocks * BLOCK);
  for (let block = 0; block < blocks; block++) {
    const left = new Float32Array(BLOCK);
    if (block === 0) left[0] = first;
    const right = left.slice();
    effect.process(left, right);
    out.set(left, block * BLOCK);
  }
  return out;
}

function loudest(samples: Float32Array, from: number, to: number): number {
  return Math.max(...samples.subarray(from * RATE, to * RATE).map(Math.abs));
}

test('a delay repeats the sound, each time quieter', () => {
  const out = click(createEffect({ kind: 'delay', time: 0.1, feedback: 0.5, mix: 0.4 }, RATE), 0.4);
  expect(out[0]).toBeCloseTo(1);
  expect(out[4800]).toBeCloseTo(0.4);
  expect(out[9600]).toBeCloseTo(0.2);
  expect(out[14400]).toBeCloseTo(0.1);
  expect(loudest(out, 0.01, 0.099)).toBeLessThan(1e-6);
});

test('a reverb rings out, longer in a bigger room', () => {
  const small = click(createEffect({ kind: 'reverb', size: 0, mix: 1 }, RATE), 2);
  const big = click(createEffect({ kind: 'reverb', size: 1, mix: 1 }, RATE), 2);
  for (const room of [small, big]) expect(loudest(room, 1.5, 2)).toBeLessThan(loudest(room, 0, 0.5));
  expect(loudest(big, 1.5, 2)).toBeGreaterThan(20 * loudest(small, 1.5, 2));
});

test.each(['delay', 'reverb'] as const)('a broken sample does not silence a %s', (kind) => {
  const effect = createEffect({ kind, mix: 1 }, RATE);
  click(effect, 0.5, NaN);
  const out = click(effect, 0.5);
  expect(out.every(Number.isFinite)).toBe(true);
  expect(loudest(out, 0.01, 0.5)).toBeGreaterThan(0);
});

/** How loud a steady tone of full volume is after an effect, once that has settled. */
function toneThrough(effect: Effect, hertz: number, volume = 1): number {
  let most = 0;
  for (let block = 0; block < RATE / BLOCK; block++) {
    const left = Float32Array.from(
      { length: BLOCK },
      (_, i) => volume * Math.sin((2 * Math.PI * hertz * (block * BLOCK + i)) / RATE),
    );
    effect.process(left, left.slice());
    if (block > (0.8 * RATE) / BLOCK) most = Math.max(most, loudest(left, 0, 1));
  }
  return most;
}

test('filters take away what is above or below their cutoff', () => {
  const low = () => createEffect({ kind: 'lowPass', cutoff: 1000 }, RATE);
  const high = () => createEffect({ kind: 'highPass', cutoff: 1000 }, RATE);
  expect(toneThrough(low(), 100)).toBeCloseTo(1, 1);
  expect(toneThrough(low(), 1000)).toBeCloseTo(Math.SQRT1_2, 1);
  expect(toneThrough(low(), 7000)).toBeLessThan(0.02);
  expect(toneThrough(high(), 7000)).toBeCloseTo(1, 1);
  expect(toneThrough(high(), 100)).toBeLessThan(0.02);
});

test('a compressor makes only loud sounds quieter', () => {
  const effect = () => createEffect({ kind: 'compressor', threshold: -20, ratio: 4 }, RATE);
  expect(toneThrough(effect(), 440, 0.05)).toBeCloseTo(0.05, 3);
  // 20 dB over the threshold become 5 dB.
  expect(toneThrough(effect(), 440)).toBeCloseTo(10 ** (-15 / 20), 1);
});

test('a limiter lets no sample past its ceiling and leaves quiet sounds alone', () => {
  const effect = createEffect({ kind: 'limiter', ceiling: -6 }, RATE);
  const ceiling = 10 ** (-6 / 20);
  const noise = Array.from({ length: 300 }, (_, block) =>
    Float32Array.from({ length: BLOCK }, (_, i) => Math.sin(block * i * 12.9898) * (block % 20 === 0 ? 4 : 0.3)),
  );
  for (const left of noise) {
    effect.process(left, left.slice());
    expect(loudest(left, 0, 1)).toBeLessThanOrEqual(ceiling + 1e-6);
  }
  expect(toneThrough(effect, 440, 0.3)).toBeCloseTo(0.3, 2);
});

test('settings can change while an effect runs, and stay in range', () => {
  const echo = createEffect({ kind: 'delay', time: 0.1, feedback: 0, mix: 1 }, RATE);
  click(echo, 1);
  echo.set(readSettings('delay', { time: 0.2, feedback: 0, mix: 0.5 }));
  const out = click(echo, 0.5);
  expect(out[4800]).toBeCloseTo(0);
  expect(out[9600]).toBeCloseTo(0.5);
  expect(readSettings('delay', { time: 60, mix: NaN })).toEqual({ time: 2, feedback: 0.35, mix: 0.3 });
});

test('ducking goes down while the key plays and comes back after it', () => {
  const ducker = new Ducker(RATE, { db: 12, attack: 0.05, release: 0.2 });
  const run = (seconds: number, key?: Float32Array): number => {
    const left = new Float32Array(BLOCK);
    for (let block = 0; block < (seconds * RATE) / BLOCK; block++) {
      left.fill(1);
      ducker.process(left, left.slice(), key);
    }
    return left[BLOCK - 1]!;
  };
  expect(run(0.1)).toBeCloseTo(1);
  expect(run(0.5, new Float32Array(BLOCK).fill(0.1))).toBeCloseTo(10 ** (-12 / 20), 2);
  expect(run(0.1, new Float32Array(BLOCK))).toBeLessThan(0.7);
  expect(run(2)).toBeCloseTo(1, 2);
});
