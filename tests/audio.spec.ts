import { expect, test, type Page } from '@playwright/test';
import type { AudioSystem } from '../packages/engine/src/audio/types.ts';
import type { Game } from '../packages/engine/src/runtime/game.ts';

declare global {
  interface Window {
    game: Game;
    audio: AudioSystem;
    /** What was going on before the first click. */
    before: { unlocked: boolean; playing: string[] };
  }
}

function warningsOf(page: Page): string[] {
  const warnings: string[] = [];
  page.on('pageerror', (error) => warnings.push(error.message));
  page.on('console', (entry) => {
    // Chrome says the first when a page makes sound before the first click, which is what is
    // tested, and the second about its software renderer.
    const expected = /AudioContext was not allowed to start|GL Driver Message/.test(entry.text());
    if (['error', 'warning'].includes(entry.type()) && !expected) warnings.push(entry.text());
  });
  return warnings;
}

/** The loudest that a bus was within this time, and the quietest. */
function listen(page: Page, bus: string, seconds: number) {
  return page.evaluate(
    async ([name, end]) => {
      const { audio } = window;
      const channel = name === 'Master' ? audio.master : audio.bus(name);
      const levels: number[] = [];
      for (const start = performance.now(); performance.now() - start < end * 1000; ) {
        levels.push(channel.level);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return { most: Math.max(...levels), least: Math.min(...levels) };
    },
    [bus, seconds] as const,
  );
}

/**
 * A mixer with a steady tone and a short one, both at half volume. Playwright's `evaluate` counts
 * as a click, so what comes before the first click has to be in here.
 */
async function openMixer(page: Page): Promise<string[]> {
  const warnings = warningsOf(page);
  const ready = page.waitForEvent('console', (entry) => entry.text() === 'mixer ready');
  await page.addInitScript(async () => {
    const path = '/packages/engine/src/audio/index.ts';
    const { createAudio } = (await import(path)) as typeof import('../packages/engine/src/audio/index.ts');
    const tone = (seconds: number): ArrayBuffer => {
      const count = 48000 * seconds;
      const wav = new DataView(new ArrayBuffer(44 + count * 2));
      const text = (at: number, letters: string) =>
        [...letters].forEach((letter, i) => wav.setUint8(at + i, letter.charCodeAt(0)));
      text(0, 'RIFF');
      wav.setUint32(4, 36 + count * 2, true);
      text(8, 'WAVEfmt ');
      wav.setUint32(16, 16, true);
      wav.setUint16(20, 1, true);
      wav.setUint16(22, 1, true);
      wav.setUint32(24, 48000, true);
      wav.setUint32(28, 96000, true);
      wav.setUint16(32, 2, true);
      wav.setUint16(34, 16, true);
      text(36, 'data');
      wav.setUint32(40, count * 2, true);
      for (let i = 0; i < count; i++) {
        wav.setInt16(44 + i * 2, 16384 * Math.sin((2 * Math.PI * 480 * i) / 48000), true);
      }
      return wav.buffer;
    };
    window.audio = await createAudio({
      mixer: {
        clips: { long: {}, short: { bus: 'Echo' }, broken: {}, none: {} },
        buses: {
          Music: { duck: { by: 'Echo', db: 12 } },
          SFX: {},
          Echo: { effects: [{ kind: 'delay', time: 0.3, feedback: 0, mix: 1 }] },
        },
      },
      loadFile: async (path) => {
        if (path === 'none') throw new Error('none could not be loaded');
        return path === 'broken' ? new ArrayBuffer(8) : tone(path === 'long' ? 1 : 0.1);
      },
    });
    const { audio } = window;
    audio.playMusic('long', { fade: 0 });
    for (const clip of ['long', 'wrong', 'wrong', 'broken']) audio.play(clip);
    window.before = { unlocked: audio.unlocked, playing: audio.playing.map(({ clip }) => clip) };
    console.info('mixer ready');
  });
  await page.goto('/tests/blank.html');
  await ready;
  return warnings;
}

test('music waits for the first key, short sounds before it are left out', async ({ page }) => {
  const warnings = await openMixer(page);
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => window.audio.unlocked);
  expect(await page.evaluate(() => window.before)).toEqual({ unlocked: false, playing: ['long'] });
  // At half volume, and at 0.7 of that on each side.
  expect((await listen(page, 'Music', 0.3)).most).toBeGreaterThan(0.3);
  expect((await listen(page, 'SFX', 0.1)).most).toBe(0);
  expect(warnings.sort()).toEqual([
    'There is no sound "wrong" under audio.clips in the project',
    'broken is not a sound that the browser can read',
    'none could not be loaded',
  ]);
});

test('buses echo, duck, mute, pause and stop', async ({ page }) => {
  await openMixer(page);
  await page.keyboard.press('KeyA');
  await page.evaluate(() => window.audio.playMusic('long', { fade: 0 }));
  await page.waitForFunction(() => window.audio.bus('Music').level > 0.3);

  const start = await page.evaluate(async () => {
    const { audio } = window;
    const begun = performance.now();
    const music: { time: number; level: number }[] = [];
    const echo: { time: number; level: number }[] = [];
    audio.play('short');
    for (let time = 0; time < 2500; time = performance.now() - begun) {
      music.push({ time, level: audio.bus('Music').level });
      echo.push({ time, level: audio.bus('Echo').level });
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const most = (list: typeof music, from: number, to: number) =>
      Math.max(...list.filter(({ time }) => time >= from && time < to).map(({ level }) => level));
    const least = (list: typeof music) => Math.min(...list.map(({ level }) => level));
    return {
      echoed: most(echo, 320, 420),
      between: Math.min(...echo.filter(({ time }) => time > 120 && time < 320).map(({ level }) => level)),
      afterwards: most(echo, 700, 2500),
      ducked: least(music),
      back: most(music, 2200, 2500),
    };
  });
  expect(start.echoed).toBeGreaterThan(0.2);
  expect(start.between).toBeLessThan(0.01);
  expect(start.afterwards).toBeLessThan(0.01);
  expect(start.ducked).toBeLessThan(0.7 * start.back);

  await page.evaluate(() => void (window.audio.master.muted = true));
  await page.waitForTimeout(100);
  expect((await listen(page, 'Master', 0.1)).most).toBeLessThan(0.001);
  await page.evaluate(() => {
    window.audio.master.muted = false;
    window.audio.pause();
    window.audio.resume();
  });
  await page.waitForTimeout(100);
  expect((await listen(page, 'Master', 0.2)).most).toBeGreaterThan(0.2);
  await page.evaluate(() => window.audio.stopAll());
  await page.waitForTimeout(100);
  expect((await listen(page, 'Music', 0.1)).most).toBeLessThan(0.001);
  expect(await page.evaluate(() => window.audio.playing.length)).toBe(0);
});

test('sounds in the world get quieter with distance and follow their node', async ({ page }) => {
  await openMixer(page);
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => window.audio.unlocked);
  const heard = await page.evaluate(async () => {
    const { audio } = window;
    const node = { alive: true, worldPosition: { x: 1, y: 0 } };
    audio.update({ x: 0, y: 0 });
    const voice = audio.play('long', { at: node, loop: true });
    const wait = () => new Promise((resolve) => setTimeout(resolve, 200));
    const levels: number[] = [];
    const pans: number[] = [];
    // The first look at a meter starts it.
    void audio.bus('SFX').level;
    for (const x of [1, 11, 30]) {
      node.worldPosition = { x, y: 0 };
      audio.update({ x: 0, y: 0 });
      await wait();
      levels.push(audio.bus('SFX').level);
      pans.push(voice.pan);
    }
    return { levels, pans };
  });
  expect(heard.pans).toEqual([0.05, 0.55, 1]);
  expect(heard.levels[0]).toBeGreaterThan(0.3);
  expect(heard.levels[1]).toBeLessThan(0.75 * heard.levels[0]!);
  expect(heard.levels[2]).toBeLessThan(0.001);
});

for (const renderer of ['webgpu', 'webgl2']) {
  test(`the game makes its sounds on ${renderer}`, async ({ page }) => {
    const warnings = warningsOf(page);
    await page.goto(`/games/first-playable/index.html?renderer=${renderer}`);
    await page.waitForFunction(() => 'game' in window);
    await page.evaluate(() => {
      window.audio = window.game.audio as AudioSystem;
      const heard = new Set<string>();
      Object.assign(window, { heard });
      setInterval(() => window.audio.playing.forEach(({ clip }) => heard.add(clip)), 5);
    });
    const hears = (clip: string) =>
      page.waitForFunction(
        (path) => (window as unknown as { heard: Set<string> }).heard.has(path),
        `sounds/${clip}`,
      );
    // The key only lets the sound start. The player stands still until it has landed.
    await page.keyboard.press('KeyP');
    await page.waitForFunction(() => window.audio.unlocked && window.audio.master.level > 0.02);
    await hears('night.mp3');
    await page.waitForFunction(() => window.game.scene.find('Player')!.position.y > 18);
    // Up to the first platform, where two coins are, and down onto a pile of crates.
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(100);
    await page.keyboard.down('Space');
    for (const clip of ['jump.wav', 'coin.wav', 'land.wav', 'knock.wav', 'step.wav']) await hears(clip);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('Space');
    expect(warnings).toEqual([]);

    // Another renderer is another game, which goes on with the music by itself.
    await page.evaluate(() => Object.assign(window, { old: window.game }));
    await page.getByRole('button', { name: 'Switch to' }).click();
    await page.waitForFunction(() => window.game !== (window as unknown as { old: Game }).old);
    await page.waitForFunction(() => window.game.audio.bus('Music').level > 0.02);
    await page.getByRole('button', { name: 'Mute' }).click();
    await page.waitForFunction(() => window.game.audio.master.level < 0.001);
    expect(warnings).toEqual([]);
  });
}
