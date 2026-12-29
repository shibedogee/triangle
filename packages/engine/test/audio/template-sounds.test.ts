import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const games = join(import.meta.dirname, '../../../../games');

function samplesOf(path: string): Float32Array {
  const wav = readFileSync(path);
  const start = wav.indexOf('data') + 8;
  return Float32Array.from({ length: (wav.length - start) / 2 }, (_, i) => wav.readInt16LE(start + i * 2) / 32768);
}

/**
 * How much more the wave bends at one place than anywhere within a millisecond of it. A wave that
 * jumps bends far more there than it does by itself, which is heard as a pop.
 */
function sharpestBend(samples: Float32Array): number {
  const peak = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  const bends = samples.map((value, i) => Math.abs((samples[i - 1] ?? 0) - 2 * value + (samples[i + 1] ?? 0)));
  return Math.max(
    ...bends.map((bend, i) => {
      const around = [...bends.subarray(Math.max(i - 44, 0), Math.max(i - 2, 0)), ...bends.subarray(i + 3, i + 45)];
      return bend / (Math.max(...around) + peak * 0.01);
    }),
  );
}

test.each(globSync('*/sounds/*.wav', { cwd: games }))('%s has no pop in it', (name) => {
  const samples = samplesOf(join(games, name));
  // Corners of a triangle wave bend up to 5 times as much.
  expect(sharpestBend(samples)).toBeLessThan(6);
  for (const end of [samples[0]!, samples.at(-1)!]) expect(Math.abs(end)).toBeLessThan(0.001);
});
