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
        clips: {
          ...{ long: { bpm: 120 }, short: { bus: 'Echo' }, broken: {}, none: {} },
          soft: { bus: 'Side', fadeIn: 0.5, fadeOut: 0.5 },
          streamed: { bus: 'Side', stream: true, fadeOut: 0.5 },
        },
        buses: {
          Music: { duck: { by: 'Echo', db: 12 } },
          SFX: {},
          Echo: { effects: [{ kind: 'delay', time: 0.3, feedback: 0, mix: 1 }] },
          Side: { pan: -1, output: 'SFX' },
        },
      },
      loadFile: async (path) => {
        if (path === 'none') throw new Error('none could not be loaded');
        return path === 'broken' ? new ArrayBuffer(8) : tone(path === 'short' ? 0.1 : 1);
      },
    });
    const { audio } = window;
    audio.playMusic('long', { fade: 0 });
    for (const clip of ['long', 'wrong', 'wrong', 'broken', 'music/long']) audio.play(clip);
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
    'There is no sound "music/long" under audio.clips in the project, but there is "long"',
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

test('a bus and the master can be up to twice as loud, also while they fade', async ({ page }) => {
  await openQuietMixer(page);
  const { plain, loud, faded, master, both, most, levels } = await page.evaluate(async () => {
    const { audio } = window;
    const bus = audio.play('long', { loop: true, volume: 0.2 })!.bus;
    const heard = async (name: string) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return audio.levels(name)[0];
    };
    await heard(bus.name);
    const plain = await heard(bus.name);
    bus.volume = 2;
    const loud = [bus.volume, await heard(bus.name)];
    bus.volume = 1;
    bus.fadeTo(1.5, 0.05);
    const faded = [bus.volume, await heard(bus.name)];
    bus.volume = 1;
    audio.master.volume = 2;
    await heard('Master');
    const master = [audio.master.volume, await heard('Master')];
    bus.volume = 2;
    const both = await heard('Master');
    bus.volume = 9;
    const most = bus.volume;
    // Above 1, a meter shows it, and `level` ends there.
    for (let i = 1; i < 5; i++) audio.play('long', { loop: true, delay: i / 48, volume: 0.6 });
    await heard(bus.name);
    return { plain, loud, faded, master, both, most, levels: [bus.level, await heard(bus.name)] };
  });
  expect(plain).toBeGreaterThan(0.05);
  expect(loud).toEqual([2, expect.closeTo(plain * 2, 2)]);
  expect(faded).toEqual([1.5, expect.closeTo(plain * 1.5, 2)]);
  expect(master).toEqual([2, expect.closeTo(plain * 2, 2)]);
  expect(both).toBeCloseTo(plain * 4, 1);
  expect(most).toBe(2);
  expect(levels).toEqual([1, expect.any(Number)]);
  expect(levels[1]).toBeGreaterThan(1.2);
});

test('a bus leads to another one, to one side, and a clip fades by itself, also while it is read', async ({ page }) => {
  const warnings = await openMixer(page);
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => window.audio.unlocked);
  await page.evaluate(() => window.audio.stopAll());
  const follow = (clip: string, options: object) =>
    page.evaluate(
      async ([clip, options]) => {
        const { audio } = window;
        const levels: { time: number; side: readonly number[]; next: readonly number[] }[] = [];
        // The first look only starts the meters.
        for (const bus of ['Side', 'SFX']) audio.levels(bus);
        const voice = audio.play(clip, options);
        const { duration } = voice;
        while (voice.playing && voice.time < 5) {
          levels.push({ time: voice.time, side: audio.levels('Side'), next: audio.levels('SFX') });
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return { duration, levels };
      },
      [clip, options] as const,
    );
  for (const clip of ['soft', 'streamed']) {
    const { duration, levels } = await follow(clip, {});
    expect(duration).toBeCloseTo(1, 1);
    const most = (from: number, to: number, bus: 'side' | 'next' = 'side') => Math.max(...levels.filter(({ time }) => time >= from && time < to).map((each) => each[bus][0]!));
    expect(most(0.4, 0.6), clip).toBeGreaterThan(0.6);
    expect(most(0.4, 0.6, 'next'), clip).toBeGreaterThan(0.6);
    expect(most(0.9, 1), clip).toBeLessThan(0.3);
    if (clip === 'soft') expect(most(0, 0.1)).toBeLessThan(0.3);
    // Both sides of what was in the middle are on the left now.
    expect(Math.max(...levels.map(({ side: [, right] }) => right!))).toBeLessThan(0.001);
  }

  // The browser's own player stands still, moves and stops like any other.
  const streamed = await page.evaluate(async () => {
    const { audio } = window;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const voice = audio.play('streamed', { loop: true, from: 0.5, pitch: 0.5 });
    const { sounding, playing } = audio;
    await wait(400);
    voice.paused = true;
    const { time } = voice;
    await wait(200);
    const stood = voice.time === time;
    voice.paused = false;
    await wait(1200);
    const goesOn = voice.playing && voice.time < time;
    audio.pause();
    await wait(200);
    const held = voice.time;
    await wait(200);
    const waits = voice.time === held;
    audio.resume();
    voice.stop();
    await voice.finished;
    // As part of a song it is read as a whole.
    const song = audio.playSynced(['streamed']);
    await song.loaded;
    const { duration } = song;
    song.stop();
    return { listed: playing.includes(voice), sounding: sounding.map(({ clip, bus, loops }) => [clip, bus, loops]), stood, goesOn, waits, isOver: !voice.playing, duration, rate: audio.sampleRate };
  });
  expect(streamed).toEqual({ listed: true, sounding: [['streamed', 'Side', true]], stood: true, goesOn: true, waits: true, isOver: true, duration: expect.closeTo(1, 3), rate: expect.any(Number) });
  expect(warnings.filter((each) => !/none|wrong|broken|music\/long/.test(each))).toEqual([]);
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

/** Has a running mixer whose music has stopped. */
async function openQuietMixer(page: Page): Promise<string[]> {
  const warnings = await openMixer(page);
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => window.audio.unlocked);
  await page.evaluate(() => window.audio.stopAll());
  warnings.length = 0;
  return warnings;
}

test('effects can be added, changed and taken away while a sound plays', async ({ page }) => {
  const warnings = await openQuietMixer(page);
  const levels = await page.evaluate(async () => {
    const { audio } = window;
    const wait = () => new Promise((resolve) => setTimeout(resolve, 300));
    const bus = audio.bus('SFX');
    void bus.level;
    audio.play('long', { loop: true });
    await wait();
    const plain = bus.level;
    const filter = bus.addEffect('highPass', { cutoff: 9000 });
    await wait();
    const thin = bus.level;
    filter.cutoff = 20;
    await wait();
    const whole = bus.level;
    const limiter = bus.addEffect('limiter', { ceiling: -20 });
    await wait();
    const limited = bus.level;
    limiter.enabled = false;
    await wait();
    const open = bus.level;
    bus.removeEffect(filter);
    return { plain, thin, whole, limited, open, left: bus.effects.map(({ kind }) => kind) };
  });
  expect(levels.plain).toBeGreaterThan(0.3);
  expect(levels.thin).toBeLessThan(0.02);
  expect(levels.whole).toBeCloseTo(levels.plain, 1);
  expect(levels.limited).toBeCloseTo(0.1, 2);
  expect(levels.open).toBeCloseTo(levels.plain, 1);
  expect(levels.left).toEqual(['limiter']);
  expect(warnings).toEqual([]);
});

test('many loud sounds at once stay below the ceiling of the master', async ({ page }) => {
  // What goes to the speakers is measured there, and not where the engine measures.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
    Object.assign(AudioNode.prototype, {
      connect(this: AudioNode, to: AudioNode, ...rest: []) {
        if (to instanceof AudioDestinationNode) Object.assign(window, { last: this });
        return connect.call(this, to, ...rest);
      },
    });
  });
  const warnings = await openQuietMixer(page);
  const seen = await page.evaluate(async () => {
    const { audio } = window;
    const { master } = audio;
    const { last } = window as unknown as { last: AudioNode };
    const speakers = new AnalyserNode(last.context, { fftSize: 16_384 });
    last.connect(speakers);
    const samples = new Float32Array(speakers.fftSize);
    /** The loudest sample of about a third of a second. */
    const loudest = async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      speakers.getFloatTimeDomainData(samples);
      return samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
    };
    void master.level;
    const quiet = [await loudest(), master.reduction];
    // Whole waves apart, so that they add up to more than four times of what speakers can play.
    for (let i = 0; i < 12; i++) audio.play('long', { loop: true, delay: i / 48 });
    const loud = [await loudest(), master.level, master.reduction];
    master.ceiling = -12;
    await loudest();
    const lower = [await loudest(), master.level, master.reduction];
    master.volume = 0.01;
    await loudest();
    const down = [await loudest(), master.reduction];
    master.volume = 1;
    master.addEffect('highPass', { cutoff: 20_000 });
    await loudest();
    const thin = await loudest();
    audio.pauseAll('Master');
    const paused = audio.playing.every((voice) => voice.paused);
    return { quiet, loud, lower, down, thin, paused, same: audio.bus('Master') === master };
  });
  const [ceiling, low] = [10 ** (-1 / 20), 10 ** (-12 / 20)];
  expect(seen.quiet[0]).toBeLessThan(1e-9);
  expect(seen.quiet[1]).toBe(0);
  expect(seen.loud[0]).toBeLessThanOrEqual(ceiling + 1e-6);
  expect(seen.loud[0]).toBeGreaterThan(0.8);
  expect(seen.loud[1]).toBeCloseTo(ceiling, 5);
  expect(seen.loud[2]).toBeGreaterThan(10);
  expect(seen.lower[0]).toBeCloseTo(low, 2);
  expect(seen.lower[1]).toBeCloseTo(low, 5);
  expect(seen.lower[2]).toBeCloseTo(seen.loud[2]! + 11, 0);
  expect(seen.down[0]).toBeCloseTo(0.042, 2);
  expect(seen.down[1]).toBe(0);
  expect(seen.thin).toBeLessThan(0.05);
  expect([seen.paused, seen.same]).toEqual([true, true]);
  await expect(page.evaluate(() => void window.audio.play('long', { bus: 'Master' }))).rejects.toThrow('No sound can play on the Master itself');
  expect(warnings).toEqual([]);
});

test('sounds start late, from a place in the clip, stand still and make room by priority', async ({ page }) => {
  await openQuietMixer(page);
  const seen = await page.evaluate(async () => {
    const { audio } = window;
    const wait = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    const late = audio.play('long', { delay: 0.3, from: 0.5 });
    await wait(0.1);
    const before = { time: late.time, playing: late.playing, level: audio.bus('SFX').level };
    await wait(0.35);
    const during = { time: late.time, level: audio.bus('SFX').level };
    await late.finished;

    const looped = audio.play('long', { loop: true });
    const other = audio.play('long', { loop: true, bus: 'Music' });
    audio.pauseAll('SFX');
    const stood = looped.time;
    await wait(0.1);
    const paused = [looped.paused, other.paused, looped.time === stood];
    audio.resumeAll();
    await wait(0.1);
    const resumed = [looped.paused, looped.time > stood];

    const bus = audio.bus('SFX');
    bus.maxVoices = 2;
    const important = audio.play('long', { loop: true, priority: 1 });
    const third = audio.play('long', { loop: true });
    const least = audio.play('long', { loop: true, priority: -1 });
    // One that has to go fades out for a few milliseconds.
    await wait(0.05);
    const full = [looped, important, third, least].map(({ playing }) => playing);
    return { before, during, paused, resumed, full, busOfThird: third.bus === bus };
  });
  expect(seen.before).toEqual({ time: 0.5, playing: true, level: 0 });
  expect(seen.during.time).toBeGreaterThan(0.55);
  expect(seen.during.time).toBeLessThan(0.8);
  expect(seen.during.level).toBeGreaterThan(0.3);
  expect(seen.paused).toEqual([true, false, true]);
  expect(seen.resumed).toEqual([false, true]);
  expect(seen.full).toEqual([false, true, true, false]);
  expect(seen.busOfThird).toBe(true);
});

test('music changes on the next beat of the old one', async ({ page }) => {
  await openQuietMixer(page);
  const seen = await page.evaluate(async () => {
    const { audio } = window;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const old = audio.playMusic('long', { fade: 0 })!;
    while (old.time < 0.1) await frame();
    const next = audio.playMusic('short', { fade: 0, when: 'beat' })!;
    const both = old.playing && next.playing && next.time === 0;
    // The one that waits is replaced, and the old one goes on until the beat.
    const last = audio.playMusic('long', { fade: 0, when: 'beat' })!;
    const replaced = !next.playing && old.playing;
    while (last.time === 0) {
      audio.update({ x: 0, y: 0 });
      await frame();
    }
    audio.update({ x: 0, y: 0 });
    // With 120 beats per minute, one comes every half second.
    return { both, replaced, oldAt: old.time - last.time, oldPlays: old.playing, lastPlays: last.playing };
  });
  expect(seen).toMatchObject({ both: true, replaced: true, oldPlays: false, lastPlays: true });
  expect(seen.oldAt).toBeCloseTo(0.5, 2);
});

test('a browser without sound runs the game anyway', async ({ page }) => {
  const warnings = warningsOf(page);
  await page.addInitScript(() => Reflect.deleteProperty(window, 'AudioContext'));
  await page.goto('/games/first-playable/index.html');
  await page.waitForFunction(() => 'game' in window && window.game.scene.find('Player')!.position.y > 18);
  expect(warnings).toEqual([expect.stringContaining('The game plays without sound: ')]);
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
