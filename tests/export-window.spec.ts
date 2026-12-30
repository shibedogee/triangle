/** The Export window: each of its controls changes what comes out. */
import { readFile } from 'node:fs/promises';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { type BrowserContext, type Download, expect, type Page, test } from '@playwright/test';
import type { Game } from '../packages/engine/src/runtime/game.ts';
import { unzip } from '../packages/editor/src/project/unzip.ts';
import { toWav } from '../packages/editor/src/project/wav.ts';
import { zip } from '../packages/export/src/zip.ts';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';
import { PNG } from './render/png.ts';

let editor: BuiltEditor;
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());
let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => expect(problems).toEqual([]));

type Bytes = Uint8Array<ArrayBuffer>;
const bytes = (value: string | object): Bytes => (value instanceof Uint8Array ? Uint8Array.from(value) : new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)));

/** The same noise each time, also where it is half transparent, so that any change of a pixel shows. */
function noise(width: number, height: number, seed: number): Bytes {
  let state = seed;
  const next = (): number => (state = (state * 16_807) % 2_147_483_647) % 256;
  return Uint8Array.from(PNG(width, height, Array.from({ length: width * height }, () => { const alpha = next(); return [next(), next(), next(), alpha < 60 ? 0 : alpha < 150 ? alpha : 255]; }).flat()));
}
const tone = toWav([Float32Array.from({ length: 48_000 }, (_, index) => 0.3 * Math.sin(index / 15))], 48_000);
const PROJECT = { format: 1, name: 'Window', startScene: 'scenes/main.scene', display: { width: 640, height: 360, background: '#203040' }, rendering: { renderer: 'webgl2' }, audio: { clips: { 'sounds/tone.wav': {} } } };
const FILES = {
  'project.triangle': PROJECT,
  'scenes/main.scene': { format: 1, name: 'Main', nodes: [
    { name: 'Camera', camera: {}, script: { file: 'scripts/count.js' } },
    ...[1, 2, 3].map((each) => ({ name: `Noise ${each}`, position: [each * 4 - 8, -2], sprite: { texture: `art/noise_${each}.png`, size: [3.3, 2.7] } })),
    { name: 'Tiles', position: [0, 3], sprite: { texture: 'art/noise_1.png', size: [14, 3], fit: 'tile' } },
  ] },
  'scenes/other.scene': { format: 1, name: 'Other', nodes: [{ name: 'Elsewhere' }] },
  'art/noise_1.png': noise(41, 23, 11), 'art/noise_2.png': noise(64, 64, 22), 'art/noise_3.png': noise(7, 90, 33), 'art/big.png': noise(600, 20, 44),
  'sounds/tone.wav': tone, 'scripts/count.js': 'export default class Count extends Node2D {\n  frames = 0;\n  onUpdate() { this.frames += 1; }\n}\n',
};

async function open(page: Page, files: Readonly<Record<string, string | object>> = FILES): Promise<void> {
  await page.goto(editor.address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles({ name: 'window.zip', mimeType: 'application/zip', buffer: Buffer.from(await zip(new Map(Object.entries(files).map(([path, data]) => [path, bytes(data)])))) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Export for the web' })).toBeVisible();
  // The game would open in a tab of its own.
  await page.getByLabel('Open the game in a browser').uncheck();
}
const button = (page: Page, name = 'Export') => page.locator('.export-foot').getByRole('button', { name, exact: true });
async function exported(page: Page, name?: string): Promise<{ download: Download; path: string; data: Bytes }> {
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
  const path = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(path);
  return { download, path, data: Uint8Array.from(await readFile(path)) };
}
async function play(context: BrowserContext, path: string): Promise<Page> {
  const game = await context.newPage();
  await game.goto(`file://${path}`);
  await game.waitForFunction(() => 'game' in window);
  return game;
}
const check = (page: Page, title: string) => page.locator('.check-row', { hasText: title });

test('the Export window has what its design sheet shows', async ({ page }) => {
  await open(page);
  // From the sheet, in its order.
  for (const heading of ['Output', 'Renderer', 'Page and canvas', 'Optimization']) await expect(page.locator('.exporting main').getByRole('heading', { name: heading, exact: true })).toBeVisible();
  await expect(page.locator('.exporting main .row > .label')).toHaveText(['Make', 'File', 'Page title', 'Start scene', 'No support page', 'Canvas', 'Loading screen', 'Icon', 'Options', 'Scripts', 'Textures', 'Audio', 'Compression', 'Unused assets']);
  await expect(page.getByLabel('Compression')).toBeDisabled();
  await expect(page.getByLabel('Compression')).toHaveCSS('opacity', '0.45');
  await expect(page.locator('.presets b')).toHaveText(['Release', 'Debug', 'Kiosk', 'Windows', 'Linux']);
  await expect(page.locator('.presets [role=radio] .mut')).toHaveText(['WebGL2 only · standalone HTML', 'Source maps · no compression', 'WebGL2 only · fixed 640 × 360', /^Triangle [\d.]+ · zip$/, /^Triangle [\d.]+ · zip$/]);
  for (const title of ['All scripts build', 'Start scene exists', 'Every referenced asset is in the project', 'Nothing names 2 files', 'Input actions have bindings', 'Textures fit the size limit']) await expect(check(page, title)).toBeVisible();
  await expect(page.locator('.checks .row .grow')).toHaveText(['Engine and Box2D', 'Game scripts', 'Textures', 'Audio', 'Scenes, fonts and others']);
  await expect(page.locator('.export-foot button')).toHaveText(['Close', 'Export debug build', 'Export']);
  await expect(page.locator('.status')).toHaveCount(0);
  // All of it stays reachable in a small window.
  await page.setViewportSize({ width: 1024, height: 600 });
  await expect(button(page)).toBeInViewport({ ratio: 1 });
  await page.getByLabel('Leave out files that nothing names').scrollIntoViewIfNeeded();
  await expect(page.getByLabel('Leave out files that nothing names')).toBeInViewport({ ratio: 1 });
  await button(page, 'Close').click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
});

test('atlases and WebP leave each pixel as it was, and sounds become smaller', async ({ page, context }) => {
  await open(page);
  const packed = await exported(page);
  await expect(page.getByLabel('Progress')).toContainText(/Pack 3 textures into 1 atlas \(\d+ × \d+\), and 1 texture as WebP/);
  await expect(page.getByLabel('Progress')).toContainText(/Encode 1 audio clip · \d\d % smaller/);
  await page.getByLabel('Pack atlases').uncheck();
  await page.getByLabel('Lossless WebP').uncheck();
  await page.getByLabel('Audio format').selectOption('Keep original files');
  await page.getByRole('textbox', { name: 'File' }).fill('plain');
  const plain = await exported(page);
  expect(packed.data.length).toBeLessThan(plain.data.length - 80_000);
  const pictures: Buffer[] = [];
  for (const { path } of [packed, plain]) {
    const game = await play(context, path);
    await game.setViewportSize({ width: 960, height: 540 });
    await game.waitForTimeout(500);
    pictures.push(await game.locator('canvas').screenshot());
    // The game asks for its files by the names that they have in the project.
    expect(await game.evaluate(async () => {
      const song = (window as unknown as { game: Game }).game.audio.playSynced(['sounds/tone.wav']);
      await song.loaded;
      return song.duration;
    })).toBeCloseTo(1, 4);
  }
  expect(new Set(pictures[0]).size).toBeGreaterThan(200);
  expect(pictures[0]!.equals(pictures[1]!)).toBe(true);
});

test('the page has the title, the icon, the picture while it loads, the size and the other page that were chosen', async ({ page, context }) => {
  await open(page);
  await page.getByLabel('Page title').fill('<Another> title');
  await page.getByRole('combobox', { name: 'Start scene' }).selectOption('scenes/other.scene');
  await page.getByLabel('Canvas sizing').selectOption('Fixed 640 × 360');
  await page.getByLabel('Loading screen').selectOption('Custom image…');
  await page.locator('.palette').getByRole('option', { name: /big\.png/ }).click();
  await expect(page.getByLabel('Loading screen')).toHaveValue('art/big.png');
  // A choice that is given up changes nothing.
  await page.getByLabel('Loading screen').selectOption('Custom image…');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Loading screen')).toHaveValue('art/big.png');
  await page.getByRole('button', { name: 'Icon: choose a picture' }).click();
  await page.locator('.palette').getByRole('option', { name: /noise_2\.png/ }).click();
  await expect(page.locator('.slot img')).toBeVisible();
  await expect(page.locator('.exporting main')).toContainText('noise_2.png · 64 × 64');
  const chooser = page.waitForEvent('filechooser');
  await page.getByLabel('Unsupported browser page').selectOption('Custom HTML…');
  await (await chooser).setFiles({ name: 'sorry.htm', mimeType: 'text/html', buffer: Buffer.from('<title>Sorry</title><h1>Not here</h1>') });
  await expect(page.getByLabel('Unsupported browser page')).toHaveValue('pages/sorry.html');
  const { path } = await exported(page);

  const game = await play(context, path);
  expect(await game.title()).toBe('<Another> title');
  expect(await game.evaluate(() => (window as unknown as { game: Game }).game.scene.find('Elsewhere')?.name)).toBe('Elsewhere');
  expect(await game.locator('link[rel=icon]').getAttribute('href')).toMatch(/^data:image\/png/);
  expect(await game.locator('canvas').boundingBox()).toEqual({ x: 320, y: 180, width: 640, height: 360 });
  await expect(game.locator('#loading')).toHaveCount(0);
  await game.getByRole('button', { name: 'Fullscreen' }).click();
  await expect.poll(() => game.evaluate(() => document.fullscreenElement?.tagName)).toBe('HTML');

  // While it loads, before anything of it has run.
  const still = await context.browser()!.newContext({ javaScriptEnabled: false });
  const loading = await still.newPage();
  await loading.goto(`file://${path}`);
  await expect(loading.locator('#loading img')).toBeVisible();
  expect(await loading.locator('#loading img').evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(600);
  await still.close();
  // In a browser that has no WebGL2.
  const old = await context.newPage();
  await old.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; OffscreenCanvas.prototype.getContext = () => null; });
  await old.goto(`file://${path}`);
  await expect(old.getByRole('heading', { name: 'Not here' })).toBeVisible();
  expect(await old.title()).toBe('Sorry');

  // What was chosen is gone, and each can be taken back.
  await page.getByRole('button', { name: 'Take the icon out' }).click();
  await page.getByLabel('Loading screen').selectOption('Progress bar on background color');
  await page.getByLabel('Unsupported browser page').selectOption('Built-in message');
  await page.getByLabel('Fullscreen').uncheck();
  const again = await play(context, (await exported(page)).path);
  await expect(again.getByRole('button', { name: 'Fullscreen' })).toHaveCount(0);
  expect(await again.locator('link[rel=icon]').getAttribute('href')).toBe('data:,');
});

test('a game goes on while its page is hidden only if that was chosen', async ({ page, context }) => {
  await open(page);
  const hide = async (path: string): Promise<number> => {
    const game = await play(context, path);
    const frame = () => game.evaluate(() => ((window as unknown as { game: Game }).game.scene.find('Camera') as unknown as { frames: number }).frames);
    await expect.poll(frame).toBeGreaterThan(3);
    await game.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true });
      Object.defineProperty(document, 'visibilityState', { value: 'hidden' });
      window.requestAnimationFrame = () => 0;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await game.waitForTimeout(200);
    const before = await frame();
    await game.waitForTimeout(1000);
    return (await frame()) - before;
  };
  expect(await hide((await exported(page)).path)).toBe(0);
  await page.getByLabel('Pause when hidden').uncheck();
  const frames = await hide((await exported(page)).path);
  expect(frames).toBeGreaterThan(20);
  expect(frames).toBeLessThan(80);
});

test('a zip has copies for web servers unless they are turned off, and a debug build can be read', async ({ page }) => {
  await open(page, { ...FILES, 'scripts/hero.ts': 'export default class Hero extends Node2D {\n  veryLongNameOfSomething = 1;\n  /** Moves. */\n  override onUpdate(dt: number) {\n    const anotherLongName = dt * this.veryLongNameOfSomething;\n    this.position.x += anotherLongName;\n  }\n}\n',
    'scenes/main.scene': { format: 1, name: 'Main', nodes: [{ name: 'Hero', script: { file: 'scripts/hero.ts' }, sprite: { texture: 'art/noise_1.png' } }] } });
  await page.getByLabel('Kind of export').selectOption('Zip, for web servers and hosting online');
  await expect(page.getByRole('textbox', { name: 'File' })).toHaveValue('window.zip');
  const read = async (name?: string) => new Map([...(await unzip((await exported(page, name)).data))]);
  const text = (data: Uint8Array | undefined): string => new TextDecoder().decode(data);
  const files = await read();
  const code = text(files.get('scripts.js'));
  expect(code).not.toContain('anotherLongName');
  expect(text(brotliDecompressSync(files.get('scripts.js.br')!))).toBe(code);
  expect(text(gunzipSync(files.get('scripts.js.gz')!))).toBe(code);
  expect([...files.keys()].filter((path) => /art|sounds|atlas/.test(path) && /\.(br|gz)$/.test(path))).toEqual([]);
  await expect(page.getByLabel('Compression')).toHaveCSS('opacity', '1');
  await page.getByLabel('Compression').selectOption('None');
  expect([...(await read()).keys()].filter((path) => /\.(br|gz|map)$/.test(path))).toEqual([]);
  await page.getByLabel('Minify scripts').uncheck();
  expect(text((await read()).get('scripts.js'))).toContain('anotherLongName');
  await page.getByLabel('Minify scripts').check();

  const debug = await read('Export debug build');
  await expect(page.getByLabel('Progress')).toContainText('Exported window-debug.zip');
  expect(text(debug.get('scripts.js'))).toContain('anotherLongName');
  expect(text(debug.get('scripts.js.map'))).toContain('override onUpdate(dt: number)');
  expect(text(debug.get('start.js'))).toContain('debug: true');
  // The preset itself is as it was.
  await expect(page.getByLabel('Minify scripts')).toBeChecked();
});

test('a folder and a place for a file are chosen, and an export over an earlier one leaves nothing old', async ({ page }) => {
  // The private folder of the page stands in for one that someone picks.
  await page.addInitScript(() => {
    const folder = async (name: string) => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    Object.assign(window, {
      showDirectoryPicker: async () => { Object.assign(window, { asked: ((window as { asked?: number }).asked ?? 0) + 1 }); return folder('Sites'); },
      showSaveFilePicker: async () => (await folder('Desktop')).getFileHandle('chosen.html', { create: true }),
    });
  });
  const list = (name: string): Promise<string[]> => page.evaluate(async (each) => {
    const found: string[] = [];
    const visit = async (at: FileSystemDirectoryHandle, before: string): Promise<void> => {
      for await (const [own, entry] of (at as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (entry.kind === 'directory') await visit(entry as FileSystemDirectoryHandle, `${before}${own}/`);
        else found.push(`${before}${own}`);
      }
    };
    await visit(await (await navigator.storage.getDirectory()).getDirectoryHandle(each), '');
    return found.sort();
  }, name);
  await open(page);
  await page.getByRole('button', { name: 'Browse…' }).click();
  await expect(page.getByRole('textbox', { name: 'File' })).toHaveValue('chosen.html');
  await button(page).click();
  await expect(page.locator('.toast', { hasText: 'Exported chosen.html' })).toContainText('It is in chosen.html');
  expect(await list('Desktop')).toEqual(['chosen.html']);

  await page.getByLabel('Kind of export').selectOption('Folder on this computer, for a web server');
  await expect(page.getByRole('textbox', { name: 'File' })).toHaveValue('chosen');
  await button(page).click();
  // The files with Brotli copies take a while on a busy computer.
  await expect(page.locator('.toast', { hasText: 'It is in Sites/chosen' })).toBeVisible({ timeout: 20_000 });
  const files = await list('Sites');
  expect(files).toEqual(expect.arrayContaining(['chosen/index.html', 'chosen/index.html.br', 'chosen/scripts.js.gz', 'chosen/game/project.triangle']));
  await page.getByLabel('Compression').selectOption('None');
  await button(page).click();
  await expect.poll(() => list('Sites')).not.toContain('chosen/index.html.br');
  await expect(page.getByLabel('Progress')).toContainText('Exported chosen');
  expect((await list('Sites')).filter((path) => /\.(br|gz)$/.test(path))).toEqual([]);
  expect(await page.evaluate(() => (window as { asked?: number }).asked)).toBe(1);
  // It never writes over something else.
  await page.evaluate(async () => {
    const own = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('Sites')).getDirectoryHandle('photos', { create: true });
    await own.getFileHandle('holiday.jpg', { create: true });
  });
  await page.getByRole('textbox', { name: 'File' }).fill('photos');
  await button(page).click();
  await expect(page.locator('.note.bad')).toContainText('The folder photos in Sites has files in it that are no earlier export');
  expect(problems.splice(0).join()).toContain('photos');
});

test('presets are added, renamed and removed, and are saved in the project', async ({ page }) => {
  await open(page);
  const names = page.locator('.presets b');
  const card = (name: string) => page.locator('.presets').getByRole('radio', { name: new RegExp(`^${name}`) });
  await page.getByRole('button', { name: 'Add a preset' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('Release');
  await expect(dialog).toContainText('There is one with this name');
  await dialog.getByRole('textbox').fill('For itch');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(names).toHaveText(['Release', 'Debug', 'Kiosk', 'Windows', 'Linux', 'For itch']);
  await expect(page.locator('.exporting main')).toContainText('Preset: For itch');
  await page.getByLabel('Kind of export').selectOption('zip');
  await page.getByRole('radio', { name: 'WebGPU only', exact: true }).click();
  await expect(card('For itch')).toContainText('WebGPU only · zip');
  await card('Release').click();
  await expect(page.getByLabel('Kind of export')).toHaveValue('html');
  await expect(page.getByRole('radio', { name: 'WebGL2 only', exact: true })).toBeChecked();

  await card('For itch').dblclick();
  await dialog.getByRole('textbox').fill('Itch');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(names).toHaveText(['Release', 'Debug', 'Kiosk', 'Windows', 'Linux', 'Itch']);
  await card('Kiosk').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await expect(names).toHaveText(['Release', 'Debug', 'Windows', 'Linux', 'Itch']);
  await page.locator('.toast', { hasText: 'Removed the preset Kiosk' }).getByRole('button', { name: 'Undo' }).click();
  await expect(names).toHaveText(['Release', 'Debug', 'Kiosk', 'Windows', 'Linux', 'Itch']);
  await card('Itch').click();
  await expect(page.locator('.exporting main')).toContainText('Preset: Itch');

  // What was chosen is still there when the project is opened again.
  await page.keyboard.press('Control+s');
  await page.getByTitle('All projects').click();
  await page.getByRole('list', { name: 'Projects' }).getByRole('listitem').first().getByRole('button').first().click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(names).toHaveText(['Release', 'Debug', 'Kiosk', 'Windows', 'Linux', 'Itch']);
  await expect(page.locator('.exporting main')).toContainText('Preset: Itch');
  await expect(page.getByLabel('Kind of export')).toHaveValue('zip');
});

test('an export is canceled at once, and the next one works', async ({ page }) => {
  // Enough sound to have the time.
  const long = toWav([Float32Array.from({ length: 48_000 * 60 }, (_, index) => 0.3 * Math.sin(index / 15 + Math.sin(index / 9000) * 20))], 48_000);
  await open(page, { ...FILES, 'sounds/long.wav': long });
  let count = 0;
  page.on('download', () => { count += 1; });
  await button(page).click();
  const progress = page.getByLabel('Progress');
  await expect(progress).toContainText('Encoding audio');
  await expect(button(page)).toBeDisabled();
  await progress.getByRole('button', { name: 'Cancel' }).click();
  await expect(progress).toHaveCount(0);
  await expect(button(page)).toBeEnabled();
  await expect(page.locator('.export-foot')).toContainText('Not exported yet');
  expect(count).toBe(0);
  await page.getByLabel('Audio format').selectOption('Keep original files');
  await exported(page);
  await expect(page.locator('.export-foot')).toContainText(/Last export: today \d\d:\d\d · \d+\.\d MB · window\.html/);
});

test('the checks find problems before an export, and each has a way out', async ({ page }) => {
  await open(page, { ...FILES,
    'project.triangle': { ...PROJECT, input: { actions: { jump: { kind: 'button', bindings: [] } } }, export: { presets: [{ name: 'Mine', icon: 'art/gone.png', startScene: 'scenes/gone.scene' }] } },
    'scripts/a.js': "export default class A extends Node2D {\n  onReady() { Audio.play('step.wav'); }\n}\n",
    'scenes/main.scene': { format: 1, name: 'Main', nodes: [{ name: 'A', script: { file: 'scripts/a.js' }, sprite: { texture: 'art/noise_1.png' } }] } });
  const head = page.locator('.checks .head').first();
  await expect(head).toContainText('2 errors');
  await expect(check(page, 'The game has no start scene')).toContainText('gone.scene');
  await check(page, 'The game has no start scene').getByRole('button', { name: 'Take “startScene” out' }).click();
  await check(page, 'The icon art/gone.png is not in the project').getByRole('button', { name: 'Take “icon” out' }).click();
  await expect(head).toContainText('2 warnings');
  await expect(check(page, 'Missing audio clip')).toContainText('scripts/a.js:2 plays "step.wav", which is not in the project');
  await expect(check(page, 'input action without a binding')).toContainText('jump');
  const row = check(page, 'Nothing names');
  await row.getByRole('button', { name: 'Leave them out' }).click();
  await expect(page.getByLabel('Leave out files that nothing names')).toBeChecked();
  await expect(check(page, 'files left out')).toBeVisible();
  await check(page, 'files left out').getByRole('button', { name: 'Put them back in' }).click();
  await expect(page.getByLabel('Leave out files that nothing names')).not.toBeChecked();
  await check(page, 'Ogg Vorbis needs Safari 18.4').getByRole('button', { name: 'Keep the original files' }).click();
  await expect(page.getByLabel('Audio format')).toHaveValue('keep');
  await expect(check(page, 'Ogg Vorbis')).toHaveCount(0);
  await check(page, 'Missing audio clip').getByRole('button', { name: /a\.js:2/ }).click();
  await expect(page.locator('.cm-activeLine')).toContainText('step.wav');
});
