/** Native games in the Export window: the runtime that they need, what is asked for it, and what comes out. */
import { readFile } from 'node:fs/promises';
import { type Download, expect, type Page, test } from '@playwright/test';
import { unzip } from '../packages/editor/src/project/unzip.ts';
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
const PROJECT = { format: 1, name: 'Little ship', startScene: 'main.scene', display: { width: 640, height: 360 } };
const FILES = {
  'project.triangle': PROJECT,
  'main.scene': { format: 1, name: 'Main', nodes: [{ name: 'Ship', sprite: { texture: 'ship.png' }, script: { file: 'ship.js' } }] },
  'ship.png': PNG(2, 2, [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 9, 9, 255]),
  'ship.js': 'export default class Ship extends Node2D {}\n',
};

async function open(page: Page, files: Readonly<Record<string, string | object>> = FILES): Promise<void> {
  await page.goto(editor.address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles({ name: 'ship.zip', mimeType: 'application/zip', buffer: Buffer.from(await zip(new Map(Object.entries(files).map(([path, data]) => [path, bytes(data)])))) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Export for the web' })).toBeVisible();
}
const button = (page: Page, name = 'Export') => page.locator('.export-foot').getByRole('button', { name, exact: true });
const target = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Target' }).getByRole('radio', { name });
const runtime = (page: Page) => page.locator('.settings section', { has: page.getByRole('heading', { name: 'Runtime' }) });
const row = (page: Page, text: string) => page.getByRole('list', { name: 'Checks before export' }).getByRole('listitem').filter({ hasText: text });

async function contentOf(download: Download): Promise<Bytes> {
  const path = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(path);
  return Uint8Array.from(await readFile(path));
}
async function exported(page: Page, name?: string): Promise<{ readonly name: string; readonly data: Bytes }> {
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
  return { name: download.suggestedFilename(), data: await contentOf(download) };
}

/** A program with the mark that a runtime has, which takes the game into itself, or one without it. */
const program = (text: string, takesGames = true): Bytes => bytes(`${text}${takesGames ? `triangle inside${'\0'.repeat(17)}` : ''} end`);
const about = (name: string, version: string, targets: readonly object[]) => ({ format: 1, name, version, api: 1, notices: 'NOTICES.txt', targets });
const windows = { id: 'windows-x64', title: 'Windows', program: 'game.exe', files: ['game.exe'], shaders: ['wgsl'] };

/** Stands in for the server of an editor that is installed. `fails` lets that many downloads fail. */
async function serveRuntimes(page: Page, { place = 'missing', fails = 0 } = {}): Promise<{ readonly downloads: string[] }> {
  const places = new Map([['windows-x64', place], ['linux-x64', place]]);
  const downloads: string[] = [];
  await page.route('**/native/state.json', (route) => route.fulfill({ json: Object.fromEntries([...places].map(([id, each]) => {
    const isWindows = id === windows.id;
    const own = isWindows ? windows : { ...windows, id, title: 'Linux', program: 'game', files: ['game'] };
    return [id, { title: own.title, version: '1.0.0', address: `https://github.com/shibedogee/triangle/releases/download/v1.0.0/triangle-runtime-${id}.zip`, size: isWindows ? 20_000_000 : 25_000_000, inGame: 24_000_000, runtime: about('Triangle', '1.0.0', [own]), place: each }];
  })) }));
  await page.route('**/native/install/*', async (route) => {
    const id = route.request().url().split('/').at(-1)!;
    downloads.push(id);
    if (downloads.length <= fails) return route.fulfill({ body: `[0,100]\n${JSON.stringify({ error: 'The runtime couldn’t be downloaded from github.com. Is there an internet connection?' })}\n` });
    places.set(id, 'here');
    return route.fulfill({ body: '[50,100]\n[100,100]\n"done"\n' });
  });
  await page.route('**/native/runtime/**', (route) => {
    const path = route.request().url().split('/native/runtime/')[1]!.replace(/^[^/]+\//, '');
    return route.fulfill({ body: Buffer.from(path.endsWith('NOTICES.txt') ? bytes('V8 is by others') : program(path)) });
  });
  return { downloads };
}

test('a game for Windows gets Triangle’s runtime, which is only downloaded after a question', async ({ page }) => {
  const { downloads } = await serveRuntimes(page);
  await open(page);
  await page.locator('.presets').getByRole('radio', { name: 'Windows' }).click();
  await expect(page.getByRole('heading', { name: 'Export for Windows' })).toBeVisible();
  await expect(target(page, 'Windows')).toBeChecked();
  await expect(page.locator('.presets').getByRole('radio', { name: 'Windows' })).toContainText('Triangle 1.0.0 · zip');
  await expect(runtime(page)).toContainText('Triangle’s runtime for Windows isn’t on this computer yet. It is a download of 20 MB');
  await expect(row(page, 'The runtime isn’t on this computer yet')).toContainText('20 MB');
  await expect(row(page, 'All scripts build')).toBeVisible();
  await expect(page.getByText(/What takes up the room · about 2[34]\.\d MB/)).toBeVisible();
  // What only a page has isn't there.
  for (const name of ['Graphics API', 'Canvas sizing', 'Compression']) await expect(page.getByLabel(name)).toHaveCount(0);
  await expect(page.getByText('Lossless WebP')).toHaveCount(0);
  await expect(page.getByLabel('Open the game in a browser')).toBeDisabled();
  await expect(page.getByText('%APPDATA%\\little-ship')).toBeVisible();

  await button(page).click();
  const dialog = page.getByRole('dialog', { name: 'This export needs the runtime for Windows' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(downloads).toEqual([]);
  await button(page).click();
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download and export' }).click()]);
  expect(download.suggestedFilename()).toBe('little-ship-windows.zip');
  const files = await unzip(await contentOf(download));
  expect([...files.keys()].sort()).toEqual(['Little ship.exe', 'THIRD-PARTY-NOTICES.txt']);
  const text = Buffer.from(files.get('Little ship.exe')!).toString('latin1');
  for (const part of ['windows-x64/game.exe', 'main.scene', 'triangle/box2d.wasm', 'V8 is by others']) expect(text).toContain(part);
  await expect(page.locator('.toast', { hasText: 'Exported little-ship-windows.zip' })).toContainText('Unpack it, and start “Little ship.exe”.');
  await expect(page.locator('.progress .log')).toContainText('Put the game into the program · 1 MB');
  await expect(runtime(page)).toContainText('On this computer · V8, Vulkan or OpenGL');
  await expect(row(page, 'The runtime is on this computer')).toContainText('Triangle 1.0.0 for Windows');
  expect(downloads).toEqual(['windows-x64']);

  // Now nothing is asked any more.
  await page.getByLabel('Kind of export').selectOption('Program alone, with the licenses inside');
  await expect(page.getByRole('textbox', { name: 'File' })).toHaveValue('Little ship.exe');
  const { name, data } = await exported(page);
  expect([name, Buffer.from(data).toString('latin1').slice(0, 20)]).toEqual(['Little ship.exe', 'windows-x64/game.exe']);
  expect((await exported(page, 'Export debug build')).name).toBe('Little ship-debug.exe');
});

test('a download that fails says why where the click was, and one click tries it again', async ({ page }) => {
  await serveRuntimes(page, { place: 'old', fails: 2 });
  await open(page);
  await target(page, 'Linux').click();
  await expect(page.getByRole('heading', { name: 'Export for Linux' })).toBeVisible();
  await expect(runtime(page)).toContainText('Triangle’s runtime for Linux is out of date on this computer.');
  await runtime(page).getByRole('button', { name: 'Download' }).click();
  await expect(runtime(page).getByRole('alert')).toContainText('Is there an internet connection?');
  await expect(runtime(page).getByRole('button', { name: 'Own runtime…' })).toBeVisible();
  await button(page).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Is there an internet connection?');
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Try again' }).click()]);
  expect(download.suggestedFilename()).toBe('little-ship-linux.zip');
  await expect(runtime(page).getByRole('alert')).toBeHidden();

  // The preset is for Linux now, and undo makes it one for the web again.
  await expect(page.locator('.presets').getByRole('radio', { name: 'Release' })).toContainText('Triangle 1.0.0 · zip');
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('heading', { name: 'Export for the web' })).toBeVisible();
});

test('the editor on the web leads to the runtime’s file, and takes it as one’s own', async ({ page }) => {
  await open(page);
  await target(page, 'Windows').click();
  await expect(runtime(page)).toContainText('Triangle on the web can’t get it by itself');
  await expect(row(page, 'The runtime comes from GitHub')).toBeVisible();
  await page.context().route('https://github.com/**', (route) => route.fulfill({ body: 'the file' }));
  const [other] = await Promise.all([page.context().waitForEvent('page'), runtime(page).getByRole('button', { name: 'Download' }).click()]);
  await expect.poll(() => other.url()).toMatch(/^https:\/\/github\.com\/shibedogee\/triangle\/releases\/download\/v[\d.]+\/triangle-runtime-windows-x64\.zip$/);
  await other.close();
  await button(page).click();
  await expect(page.locator('.toast', { hasText: 'Couldn’t export' })).toContainText('Triangle on the web can’t get its runtime by itself');
  problems.splice(0);
});

/** The private folder of the page stands in for one that someone picks. */
async function writeRuntime(page: Page, name: string, files: Readonly<Record<string, string | object>>): Promise<void> {
  const all = Object.entries(files).map(([path, data]) => [path, [...bytes(data)]] as const);
  await page.evaluate(async ([own, list]) => {
    let folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(own, { create: true });
    for (const [path, data] of list) {
      const parts = path.split('/');
      let at = folder;
      for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part, { create: true });
      const writer = await (await at.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
      await writer.write(Uint8Array.from(data));
      await writer.close();
    }
    Object.assign(window, { showDirectoryPicker: async () => folder });
  }, [name, all] as const);
}

test('a runtime of one’s own comes from a folder, which stays on this computer', async ({ page }) => {
  await serveRuntimes(page, { place: 'here' });
  await open(page);
  await target(page, 'Windows').click();
  await writeRuntime(page, 'pictures', { 'a.png': 'a' });
  await runtime(page).getByRole('radio', { name: 'Own runtime…' }).click();
  await expect(runtime(page).getByRole('alert')).toHaveText('This folder has no runtime.json, so it isn’t a runtime for native games');
  await expect(page.getByRole('list', { name: 'Checks before export' })).toContainText('This folder has no runtime.json');

  const direct = { ...windows, id: 'windows-d3d12', title: 'Windows, with Direct3D 12' };
  const old = { ...windows, id: 'windows-old', title: 'Windows, old computers', files: ['game.exe', 'old.dll'] };
  const files = { 'NOTICES.txt': 'Mine', 'windows-d3d12/game.exe': program('direct'), 'windows-old/game.exe': program('old', false), 'windows-old/old.dll': 'old', 'macos-arm64/game': program('mac') };
  await writeRuntime(page, 'my-runtime', { ...files, 'runtime.json': about('My runtime', '0.3', [direct, old, { ...windows, id: 'macos-arm64', title: 'Macs', program: 'game', files: ['game'] }]) });
  await runtime(page).getByRole('button', { name: 'Change…' }).click();
  await expect(runtime(page)).toContainText('My runtime 0.3');
  await expect(page.locator('.presets').getByRole('radio', { name: 'Release' })).toContainText('My runtime 0.3 · zip');
  await expect(page.getByLabel('Program of the runtime').locator('option')).toHaveText(['Windows, with Direct3D 12', 'Windows, old computers', 'Macs']);
  await expect(row(page, 'The runtime is on this computer')).toContainText('My runtime 0.3 for Windows, with Direct3D 12');
  const zipped = await exported(page);
  expect(zipped.name).toBe('little-ship-windows.zip');
  expect(Buffer.from((await unzip(zipped.data)).get('Little ship.exe')!).toString('latin1')).toMatch(/^direct/);

  // One whose program needs other files can't go alone.
  await page.getByLabel('Program of the runtime').selectOption('Windows, old computers');
  await page.getByLabel('Kind of export').selectOption('Program alone, with the licenses inside');
  await button(page).click();
  await expect(page.locator('.note.bad')).toContainText('My runtime 0.3 needs files beside its program: old.dll, game.pack');
  problems.splice(0);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.note.bad').getByRole('button', { name: 'Make a zip instead' }).click()]);
  expect([...(await unzip(await contentOf(download))).keys()].sort()).toEqual(['Little ship.exe', 'THIRD-PARTY-NOTICES.txt', 'game.pack', 'old.dll']);

  // It has none for Linux, and one for Macs.
  await target(page, 'Linux').click();
  await expect(row(page, 'has no program for Linux')).toBeVisible();
  await page.getByLabel('Program of the runtime').selectOption('Macs');
  await expect(page.getByRole('heading', { name: 'Export for macOS' })).toBeVisible();
  await expect(target(page, 'macOS')).toBeChecked();

  // The project only says that it is another one, and the browser knows the folder also later.
  await button(page, 'Close').click();
  await page.keyboard.press('Control+s');
  await expect(page.locator('.status').getByText(/^Saved/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /^Little ship .*in this browser/ }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(runtime(page)).toContainText('My runtime 0.3');
  await runtime(page).getByRole('radio', { name: /^Triangle/ }).click();
  await expect(page.getByLabel('Program of the runtime')).toHaveCount(0);
});

test('a font that native games can’t read is replaced with one click, and other files are written anew', async ({ page }) => {
  await serveRuntimes(page, { place: 'here' });
  await open(page, {
    ...FILES,
    'title.woff2': 'wOF2 and more', 'photo.webp': 'RIFF\0\0\0\0WEBPVP8 ',
    'main.scene': { format: 1, name: 'Main', nodes: [{ name: 'Title', text: { text: 'Ship', font: 'title.woff2' } }, { name: 'Photo', sprite: { texture: 'ship.png' } }] },
  });
  await target(page, 'Windows').click();
  await expect(row(page, 'Native games can’t read 1 font')).toContainText('title.woff2 has to be a TTF or OTF file');
  await expect(row(page, '1 file is written anew')).toContainText('WebP pictures become PNG. The project keeps its own.');
  await expect(page.locator('.checks .head')).toContainText('1 error');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), row(page, 'Native games can’t read').getByRole('button', { name: 'Choose another font…' }).click()]);
  await chooser.setFiles({ name: 'other.ttf', mimeType: 'font/ttf', buffer: Buffer.from('\0\u0001\0\0 a font') });
  await expect(row(page, 'Native games can’t read')).toHaveCount(0);
  await expect(row(page, 'Nothing names 2 files')).toContainText('photo.webp and title.woff2');
  // The browser can't read these fonts either.
  expect(problems.splice(0).every((each) => each.includes('OTS parsing error') || each.includes('title.')), problems.join()).toBe(true);
});

test('a script that needs a browser is named before a native game is made, and one click opens it', async ({ page }) => {
  await serveRuntimes(page, { place: 'here' });
  await open(page, { ...FILES, 'ship.js': "export default class Ship extends Node2D {\n  onReady() {\n    document.title = 'Ship';\n  }\n}\n" });
  await expect(row(page, 'All scripts build')).toBeVisible();
  await target(page, 'Windows').click();
  const warning = row(page, '1 warning about scripts');
  await expect(warning).toContainText('“document” is only there in browsers, and native games run without one');
  await warning.getByRole('button', { name: 'Open ship.js:3' }).click();
  await expect(page.locator('.cm-activeLine')).toContainText("document.title = 'Ship'");
});

test('presets for a system are kept in the project and named in its settings', async ({ page }) => {
  await serveRuntimes(page, { place: 'here' });
  await open(page);
  await page.locator('.presets').getByRole('radio', { name: 'Linux' }).click();
  await page.getByLabel('How it starts').selectOption('In full screen');
  await page.getByLabel('F11 fills the screen').uncheck();
  await page.getByRole('textbox', { name: 'File' }).fill('ship for linux.zip');
  await page.getByRole('textbox', { name: 'File' }).press('Enter');
  const { name, data } = await exported(page);
  expect(name).toBe('ship for linux.zip');
  const files = await unzip(data);
  expect([...files.keys()].sort()).toEqual(['THIRD-PARTY-NOTICES.txt', 'little-ship']);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Linux Linux · zip' })).toBeAttached();
  await expect(page.getByRole('button', { name: 'Release HTML file' })).toBeAttached();
});
