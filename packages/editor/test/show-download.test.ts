import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { newestOf } from '../show-download.ts';

let folder = '';
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'downloads-')); });
afterEach(() => rm(folder, { recursive: true }));

test('the download that is shown is the newest with this name, also with the number that a browser gives it', async () => {
  const now = Date.now();
  const put = async (name: string, secondsAgo: number): Promise<void> => {
    await writeFile(join(folder, name), '');
    await utimes(join(folder, name), now / 1000, now / 1000 - secondsAgo);
  };
  const found = async (name: string): Promise<string | undefined> => (await newestOf(folder, name, now))?.slice(folder.length + 1);
  expect(await found('game.html')).toBeUndefined();
  await put('game.html', 30);
  expect(await found('game.html')).toBe('game.html');
  // Chrome, and then Firefox.
  await put('game (1).html', 20);
  await put('game(2).html', 10);
  for (const other of ['game.html.part', 'game-debug.html', 'game (1).zip', 'my game.html', 'game (old).html']) await put(other, 1);
  expect(await found('game.html')).toBe('game(2).html');
  // One from last week is something else.
  await put('level.zip', 7 * 86_400);
  expect(await found('level.zip')).toBeUndefined();
  expect(await newestOf(join(folder, 'none'), 'game.html')).toBeNull();
});
