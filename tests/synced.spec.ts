import { expect, type Page, test } from '@playwright/test';

/** Runs something of `tests/audio/synced.ts` in a page that may make sound. */
async function inPage<T>(page: Page, name: 'commands' | 'details'): Promise<T> {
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
