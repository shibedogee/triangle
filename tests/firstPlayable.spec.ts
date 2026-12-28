import { expect, test, type Page } from '@playwright/test';
import type { Game } from '../packages/engine/src/runtime/game.ts';

declare global {
  interface Window {
    game: Game;
  }
}

async function open(page: Page, renderer: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (entry) => {
    if (entry.type() === 'error') problems.push(entry.text());
  });
  await page.goto(`/games/first-playable/index.html?renderer=${renderer}`);
  await page.waitForFunction(() => 'game' in window);
  // Frames are made by hand from here on, so the test doesn't depend on the speed of the machine.
  await page.evaluate(() => window.game.pause());
  return problems;
}

/** Plays for a while and returns where the player is and how many coins it has. */
function play(page: Page, seconds: number) {
  return page.evaluate((frames) => {
    const { game } = window;
    for (let frame = 0; frame < frames; frame++) game.advance(1 / 60);
    const { x, y } = game.scene.find('Player')!.position;
    const slots = game.scene.find('Coins')!.children;
    return { x, y, coins: slots.filter(({ sprite }) => sprite.alpha === 1).length };
  }, seconds * 60);
}

for (const renderer of ['webgpu', 'webgl2']) {
  test(`the game can be played on ${renderer}`, async ({ page }, testInfo) => {
    const problems = await open(page, renderer);
    expect(await page.evaluate(() => window.game.backend)).toBe(renderer);

    const landed = await play(page, 1);
    expect(landed.y).toBeCloseTo(19 - 0.875, 1);

    await page.keyboard.down('KeyD');
    const running = await play(page, 0.1);
    expect(running.x).toBeGreaterThan(landed.x);
    await page.keyboard.down('Space');
    const jumping = await play(page, 0.3);
    expect(jumping.y).toBeLessThan(landed.y - 2);
    await page.keyboard.up('Space');
    // The jump ends on the first platform, where two coins are.
    const onPlatform = await play(page, 0.8);
    expect(onPlatform.y).toBeCloseTo(15.25 - 0.875, 1);
    expect(onPlatform.coins).toBeGreaterThan(0);
    // Down onto the pile of crates, which gives way.
    const crates = () =>
      page.evaluate(() =>
        [1, 2, 3].map((number) => window.game.scene.find(`Crate ${number}`)!.position.x),
      );
    const before = await crates();
    await play(page, 1.5);
    await page.keyboard.up('KeyD');
    const after = await crates();
    expect(Math.max(...after.map((x, i) => Math.abs(x - before[i]!)))).toBeGreaterThan(0.1);

    const picture = await page.evaluate(async () => {
      const { width, height, data } = await window.game.capture();
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
      const blob = await canvas.convertToBlob();
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    await testInfo.attach('picture', { body: Buffer.from(picture), contentType: 'image/png' });
    expect(problems).toEqual([]);
  });
}

test('the game can switch between WebGPU and WebGL2 while it runs', async ({ page }) => {
  const problems = await open(page, 'webgpu');
  for (const [name, backend] of [['WebGL2', 'webgl2'], ['WebGPU', 'webgpu']]) {
    await page.getByRole('button', { name: `Switch to ${name}` }).click();
    await page.waitForFunction((expected) => window.game.backend === expected, backend);
    expect((await play(page, 1)).y).toBeCloseTo(19 - 0.875, 1);
  }
  expect(problems).toEqual([]);
});
