import { expect, type Page, test } from '@playwright/test';

/** Runs something of `tests/audio/synced.ts` in a page that may make sound. */
async function inPage<T>(page: Page, name: 'commands' | 'details' | 'regions'): Promise<T> {
  await page.goto('/tests/blank.html');
  await page.keyboard.press('KeyA');
  return page.evaluate(async (run) => {
    const path = '/tests/audio/synced.ts';
    return ((await import(path)) as Record<string, () => Promise<unknown>>)[run]!() as Promise<never>;
  }, name);
}

test('tracks start, stop, move and change their speed on the same sample, and when they say', async ({ page }) => {
  const { seen, ...rest } = await inPage<Awaited<ReturnType<typeof import('./audio/synced.ts')['commands']>>>(page, 'commands');
  expect(Object.keys(seen)).toEqual(['start', 'faster', 'slower', 'resumed', 'sought', 'looped', 'round', 'once more']);
  for (const [name, { off, apart, steepest }] of Object.entries(seen)) {
    // Not even by a rounding.
    expect(apart, `${name}: the two tracks`).toBe(0);
    // Chrome sometimes counts a block more than it plays, which is 128 samples.
    expect(Math.abs(off - 128 * Math.round(off / 128)), `${name}: samples too late`).toBeLessThan(1);
    expect(Math.abs(off), `${name}: samples too late`).toBeLessThan(130);
    // The clip itself jumps at its start and when it repeats.
    if (name !== 'start' && name !== 'round') expect(steepest, `${name}: a click`).toBeLessThan(0.005);
  }
  expect(rest).toEqual({ stood: true, wentTo: 0.5, ended: { time: 3, playing: false, duration: 3 }, silent: expect.closeTo(0, 9) });
});

test('silence before the start, mute, and other sounds at a place of the song are exact too', async ({ page }) => {
  const seen = await inPage<Awaited<ReturnType<typeof import('./audio/synced.ts')['details']>>>(page, 'details');
  const { starts, clicks, steepest, alone, ...rest } = seen;
  // As above, Chrome's count may be a block ahead.
  for (const off of [starts, clicks]) expect([0, 128, -128]).toContain(Math.round(off));
  expect(steepest.closed).toBeLessThan(0.005);
  expect(steepest.opened).toBeLessThan(0.005);
  expect(alone[0]).toBeCloseTo(2.5, 2);
  expect(rest).toEqual({ before: -0.4, together: 0, silent: expect.closeTo(0, 9), again: 0 });
  expect(alone[1]).toBeCloseTo(0, 9);
});

test('regions begin, repeat and follow each other on the exact sample, and tell when they are heard', async ({ page }) => {
  const seen = await inPage<Awaited<ReturnType<typeof import('./audio/synced.ts')['regions']>>>(page, 'regions');
  // Each is as long as the region to the sample, but for the 2 ms at its two ends in which it fades, so that it doesn't click.
  const [verse, chorus] = [{ from: 24_000, to: 43_200 }, { from: 72_000, to: 84_000 }];
  const EDGE = 96;
  expect(seen.during).toEqual(['verse', true, 3]);
  expect(seen.after).toEqual(['verse', false]);
  const near = (samples: number): unknown => expect.closeTo(samples, -0.5);
  expect(seen.single).toEqual([{ from: verse.from + EDGE, samples: near(verse.to - verse.from - 2 * EDGE), gap: expect.any(Number) }]);
  // Four rounds or so, each beginning right after the last sample of the one before, and then the verse in the same way.
  const [first, ...others] = seen.joined;
  const next = others.pop();
  expect(first).toMatchObject({ from: chorus.from + EDGE, samples: chorus.to - chorus.from - EDGE });
  expect(others.length).toBeGreaterThan(1);
  for (const round of others) expect(round).toEqual({ from: chorus.from, samples: chorus.to - chorus.from, gap: 1 });
  expect(next).toEqual({ from: verse.from, samples: near(verse.to - verse.from - EDGE), gap: 1 });
  // In the middle of something, the two go over into each other for 8 ms.
  expect(seen.now).toBe('end');
  expect(seen.jumped).toEqual([{ from: 0, samples: expect.any(Number), gap: expect.any(Number) }, { from: 124_800 + 384, samples: 19_200 - 384, gap: 384 }]);
  expect(seen.apart).toBe(0);
  expect(seen.onBeat).toHaveLength(2);
  expect(seen.onBeat[0]!.samples % 12_000).toBe(1);
  expect(seen.onBeat[1]!.from).toBe(124_800 + 384);
  expect(seen.loud).toBeGreaterThan(0.1);
  expect(seen.inside).toBeGreaterThanOrEqual(0.6);
  expect(seen.inside).toBeLessThan(1);
  expect(seen.isStill).toBe(true);
  expect(seen.last).toBe('chorus');
  expect(seen.room).toEqual([false, true, false, true, false]);
  expect(seen.errors).toEqual(['"parts.wav" has no region "versee". Its regions are: whole, verse, chorus, end', expect.stringContaining('give the clip regions in the Audio sheet')]);

  const told = seen.told.map((line) => line.replace(' parts.wav part', ''));
  const of = (name: string): string[] => told.filter((line) => line.startsWith(`${name} `)).map((line) => line.slice(name.length + 1));
  expect(of('once')).toEqual(['in verse', 'out of verse']);
  // Not once for each round.
  expect(of('looped')).toEqual(['in chorus', 'out of chorus', 'in verse', 'out of verse']);
  expect(of('moved')).toEqual(['in end', 'out of end']);
  expect(of('part').slice(0, 3)).toEqual(['in verse', 'out of verse', 'in verse']);
  expect(of('part').slice(-3)).toEqual(['out of verse', 'in chorus', 'out of chorus']);
});
