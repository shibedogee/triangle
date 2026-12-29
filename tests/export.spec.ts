import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import * as esbuild from 'esbuild';
import { dartTools } from '../packages/dart/src/node.ts';
import { openFolder } from '../packages/export/src/folder.ts';
import { exportGame, type ExportOptions } from '../packages/export/src/index.ts';
import type { Game } from '../packages/engine/src/runtime/game.ts';
import type { Node2D } from '../packages/engine/src/runtime/node.ts';

declare global {
  interface Window {
    game: Game;
  }
}

const root = join(import.meta.dirname, '..');
const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm' };

const exported = (name: string, options: Partial<ExportOptions> = {}) =>
  exportGame({
    esbuild, dart: dartTools,
    source: openFolder(join(root, 'games', name), (folder) => folder === 'dist' || folder === 'node_modules'),
    engine: openFolder(join(root, 'packages/export/dist')),
    ...options,
  });

function problemsOf(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (entry) => {
    const expected = /AudioContext was not allowed to start|GL Driver Message/.test(entry.text());
    if (['error', 'warning'].includes(entry.type()) && !expected) problems.push(entry.text());
  });
  return problems;
}

interface Site {
  readonly address: string;
  /** What was asked for and isn't there. */
  readonly missing: string[];
  close(): void;
}

/** A web server that has the exported files in some folder. */
async function serve(files: ReadonlyMap<string, Uint8Array>): Promise<Site> {
  const missing: string[] = [];
  const server = createServer(({ url = '' }, response) => {
    const path = decodeURIComponent(url).replace(/^\/some\/folder\//, '').replace(/\?.*$/, '') || 'index.html';
    const body = files.get(path);
    if (body === undefined) missing.push(path);
    const type = TYPES[path.slice(path.lastIndexOf('.') + 1)] ?? 'application/octet-stream';
    response.writeHead(body === undefined ? 404 : 200, { 'content-type': type }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const close = (): void => {
    server.close();
    server.closeAllConnections();
  };
  return { address: `http://127.0.0.1:${port}/some/folder/`, missing, close };
}

/** Plays the game with a script in each language for a while and looks at what they did. */
async function checkFourLanguages(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() => 'game' in window);
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => window.game.scene.findAll({ tag: 'drop' }).length === 9);
  await page.waitForFunction(() => (window.game.scene.find('Lamp') as Node2D & { flashes: number }).flashes > 0);
  const { turned, sounds } = await page.evaluate(() => {
    window.game.pause();
    return { turned: ['Wheel', 'Moons'].map((each) => window.game.scene.find(each)!.rotation), sounds: window.game.audio.playing.length };
  });
  expect(turned[0]).toBeGreaterThan(0.5);
  // In Dart, with the class in TypeScript that it extends.
  expect(turned[1]).toBeGreaterThan(0.1);
  expect(sounds).toBeGreaterThan(0);
  const png = await page.evaluate(async () => {
    const { width, height, data } = await window.game.capture();
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
    return btoa(String.fromCharCode(...bytes));
  });
  const pictures = join(root, 'test-results/pictures');
  await mkdir(pictures, { recursive: true });
  await writeFile(join(pictures, `export-${name}.png`), Buffer.from(png, 'base64'));
}

for (const renderer of ['webgpu', 'webgl2'] as const) {
  test(`an exported folder runs scripts in four languages on ${renderer}`, async ({ page }) => {
    const problems = problemsOf(page);
    const { files, warnings, unused } = await exported('four-languages', { renderer });
    expect([warnings, unused]).toEqual([[], []]);
    const site = await serve(files);
    await page.goto(site.address);
    await checkFourLanguages(page, renderer);
    expect(await page.evaluate(() => window.game.backend)).toBe(renderer);
    expect(await page.title()).toBe('Four languages');
    expect([problems, site.missing]).toEqual([[], []]);
    site.close();
  });
}

test('a game in one HTML file runs from the disk', async ({ page }) => {
  const problems = problemsOf(page);
  const { files } = await exported('four-languages', { shape: 'html', title: 'All <in> one' });
  const folder = await mkdtemp(join(tmpdir(), 'triangle-'));
  try {
    const file = join(folder, 'game.html');
    await writeFile(file, files.get('index.html')!);
    await page.goto(pathToFileURL(file).href);
    await checkFourLanguages(page, 'html');
    expect(await page.title()).toBe('All <in> one');
    expect(problems).toEqual([]);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test('the first playable game can be exported, and says so when a browser is too old', async ({ page, context }) => {
  const problems = problemsOf(page);
  const { files } = await exported('first-playable');
  const site = await serve(files);
  await page.goto(site.address);
  await page.waitForFunction(() => 'game' in window && window.game.scene.find('Player')!.position.y > 18);
  expect([problems, site.missing]).toEqual([[], []]);

  const old = await context.newPage();
  await old.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined });
    HTMLCanvasElement.prototype.getContext = () => null;
    OffscreenCanvas.prototype.getContext = () => null;
  });
  await old.goto(site.address);
  await expect(old.getByRole('alert')).toContainText('neither WebGPU nor WebGL2 works here');
  site.close();
});

for (const [renderer, name] of [['webgpu', 'WebGPU'], ['webgl2', 'WebGL2']] as const) {
  test(`a game for ${name} only says so where the browser doesn't have it`, async ({ page }) => {
    await page.addInitScript((without) => {
      if (without === 'webgpu') return void delete (Navigator.prototype as { gpu?: unknown }).gpu;
      HTMLCanvasElement.prototype.getContext = () => null;
      OffscreenCanvas.prototype.getContext = () => null;
    }, renderer);
    const { files } = await exported('first-playable', { renderer });
    const site = await serve(files);
    await page.goto(site.address);
    const message = page.getByRole('alert');
    await expect(message).toContainText(`This game needs ${name}, which doesn’t work in this browser.`);
    await expect(message).toBeInViewport({ ratio: 1 });
    await expect(page.locator('progress')).toHaveCount(0);
    await page.screenshot({ path: `test-results/pictures/export-no-${renderer}.png` });
    site.close();
  });
}
