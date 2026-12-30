/** The Assets panel shows one folder at a time, and files are moved by dragging them onto another one. */
import { expect, type Locator, type Page, test } from '@playwright/test';
import { zip } from '../packages/export/src/zip.ts';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';
import { image } from './scene/scene.ts';
import { toWav } from '../packages/editor/src/project/wav.ts';

let editor: BuiltEditor;
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());

let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => expect(problems).toEqual([]));

const HERO = Uint8Array.from(image(`${'a'.repeat(16)}\n`.repeat(16), { a: [90, 200, 255, 255] }));
const TONE = new Uint8Array(toWav([Float32Array.from({ length: 4800 }, (_, index) => Math.sin(index / 10) / 4)], 48_000));
const PROJECT = { format: 1, name: 'Folders', startScene: 'scenes/main.scene', rendering: { renderer: 'webgl2' }, audio: { clips: { 'sounds/theme.wav': { bus: 'Music' }, 'sounds/coin.wav': {} } } };
const PLAYER = "export default class Player extends Node2D {\n  override onReady(): void {\n    const song = Audio.play('sounds/theme.wav');\n    console.log(`Plays: ${song.playing}`);\n  }\n}\n";
const FILES = {
  'project.triangle': JSON.stringify(PROJECT),
  'scenes/main.scene': JSON.stringify({ format: 1, name: 'Main', nodes: [{ name: 'Hero', sprite: { texture: 'art/hero.png' }, script: { file: 'scripts/player.ts' } }] }),
  'scripts/player.ts': PLAYER, 'art/hero.png': HERO, 'art/hero.sheet': '{ "format": 1 }', 'art/old/coin.png': HERO, 'sounds/theme.wav': TONE, 'sounds/coin.wav': TONE, 'sounds/music/coin.wav': TONE,
};

async function open(page: Page, more: Readonly<Record<string, string | Uint8Array>> = {}): Promise<void> {
  await page.goto(editor.address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  const files = new Map(Object.entries({ ...FILES, ...more }).map(([path, data]) => [path, typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)]));
  await (await chooser).setFiles({ name: 'folders.zip', mimeType: 'application/zip', buffer: Buffer.from(await zip(files)) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
}

const files = (page: Page) => page.getByRole('listbox', { name: 'Files' });
const entry = (page: Page, name: string) => files(page).getByRole('option', { name, exact: true });
const folder = (page: Page, name: string) => entry(page, `Folder ${name}`);
const path = (page: Page) => page.getByRole('navigation', { name: 'Folder' });
const step = (page: Page, name: string) => path(page).getByRole('button', { name, exact: true });
const names = async (page: Page): Promise<string[]> => files(page).getByRole('option').evaluateAll((all) => all.map((each) => each.getAttribute('aria-label')!));
/** What a menu, a dialog or a message offers. */
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).or(page.getByRole('menuitem', { name, exact: true })).click();
const toast = (page: Page, text: string) => page.locator('.toast', { hasText: text });

async function drop(target: Locator, dropped: Readonly<Record<string, Uint8Array>>): Promise<void> {
  const data = await target.page().evaluateHandle((all) => {
    const transfer = new DataTransfer();
    for (const [name, bytes] of all) transfer.items.add(new File([new Uint8Array(bytes)], name));
    return transfer;
  }, Object.entries(dropped).map(([name, bytes]) => [name, [...bytes]] as const));
  await target.dispatchEvent('drop', { dataTransfer: data });
}

test('it opens at the top with the folders first, a click goes into one, and the path leads back', async ({ page }) => {
  await open(page);
  expect(await names(page)).toEqual(['Folder art', 'Folder scenes', 'Folder scripts', 'Folder sounds', 'project.triangle']);
  await expect(folder(page, 'art').locator('[data-icon=folder]')).toBeVisible();
  await expect(path(page)).toHaveText('Project');
  await folder(page, 'sounds').click();
  await expect(path(page)).toHaveText(/^Project\W*sounds$/);
  expect(await names(page)).toEqual(['Folder music', 'coin.wav', 'theme.wav']);
  await folder(page, 'music').click();
  expect(await names(page)).toEqual(['coin.wav']);
  await step(page, 'sounds').click();
  expect(await names(page)).toEqual(['Folder music', 'coin.wav', 'theme.wav']);
  await step(page, 'Project').click();
  await expect(folder(page, 'art')).toBeVisible();
  // The Assets sheet is in the same folder.
  await folder(page, 'art').click();
  await page.locator('.tabs').getByText('Assets', { exact: true }).click();
  expect(await names(page)).toEqual(['Folder old', 'hero.png', 'hero.sheet']);
  // Another time, it starts at the top again.
  await page.reload();
  await page.getByRole('button', { name: /^Folders .*in this browser/ }).click();
  await expect(folder(page, 'art')).toBeVisible();
});

test('keys go through the folders', async ({ page }) => {
  await open(page);
  await folder(page, 'sounds').focus();
  await page.keyboard.press('Enter');
  await expect(folder(page, 'music')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(entry(page, 'coin.wav')).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(folder(page, 'music')).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(folder(page, 'sounds')).toBeFocused();
});

test('a search finds files in every folder and shows where each one is', async ({ page }) => {
  await open(page);
  await folder(page, 'scenes').click();
  await page.getByLabel('Search files').fill('coin');
  expect(await names(page)).toEqual(['coin.png in art/old', 'coin.wav in sounds', 'coin.wav in sounds/music']);
  await expect(entry(page, 'coin.wav in sounds/music')).toContainText('sounds/music');
  await entry(page, 'coin.wav in sounds/music').click({ button: 'right' });
  await press(page, 'Show in its folder');
  await expect(path(page)).toHaveText(/^Project\W*sounds\W*music$/);
  await expect(page.getByLabel('Search files')).toHaveValue('');
  await expect(entry(page, 'coin.wav')).toHaveAttribute('aria-selected', 'true');
});

test('a sound that is dragged into another folder is still heard, and can be moved back', async ({ page }) => {
  await open(page);
  await folder(page, 'sounds').click();
  await entry(page, 'theme.wav').dragTo(folder(page, 'music'));
  await expect(toast(page, 'Moved theme.wav to sounds/music')).toContainText('player.ts');
  expect(await names(page)).toEqual(['Folder music', 'coin.wav']);
  await toast(page, 'Moved theme.wav').getByRole('button', { name: 'Move it back' }).click();
  await expect(entry(page, 'theme.wav')).toBeVisible();
  await entry(page, 'theme.wav').dragTo(folder(page, 'music'));
  await expect(entry(page, 'theme.wav')).toBeHidden();
  await page.keyboard.press('F5');
  await expect(page.locator('.console')).toContainText('Plays: true');
  await page.keyboard.press('F5');
  await page.locator('.tabs').getByText('Script', { exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText("Audio.play('sounds/music/theme.wav')");
});

test('a file is dragged up onto the path, and its folder stays', async ({ page }) => {
  await open(page);
  await folder(page, 'art').click();
  await folder(page, 'old').click();
  await entry(page, 'coin.png').dragTo(step(page, 'art'));
  await expect(toast(page, 'Moved coin.png to art')).toBeVisible();
  await expect(files(page)).toContainText('Nothing is in this folder yet');
  await step(page, 'art').click();
  expect(await names(page)).toEqual(['Folder old', 'coin.png', 'hero.png', 'hero.sheet']);
  // The parts of an image are only found beside it.
  await entry(page, 'hero.sheet').dragTo(folder(page, 'old'));
  await expect(toast(page, 'Moved hero.png to art/old')).toContainText('main.scene');
  expect(await names(page)).toEqual(['Folder old', 'coin.png']);
  await page.keyboard.press('Control+s');
  await expect(page.locator('.problems')).toHaveCount(0);
});

test('both files stay if one of the same name is in the folder', async ({ page }) => {
  await open(page);
  await folder(page, 'sounds').click();
  await entry(page, 'coin.wav').dragTo(folder(page, 'music'));
  await expect(page.getByRole('dialog')).toContainText('sounds/music');
  await press(page, 'Cancel');
  expect(await names(page)).toEqual(['Folder music', 'coin.wav', 'theme.wav']);
  await entry(page, 'coin.wav').dragTo(folder(page, 'music'));
  await press(page, 'Keep both');
  await expect(entry(page, 'coin.wav')).toHaveCount(0);
  await folder(page, 'music').click();
  expect(await names(page)).toEqual(['coin_2.wav', 'coin.wav']);
});

test('the project’s own file stays where it is', async ({ page }) => {
  await open(page);
  await entry(page, 'project.triangle').dragTo(folder(page, 'art'));
  await entry(page, 'project.triangle').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Rename or move…' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await entry(page, 'project.triangle').press('F2');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await names(page)).toEqual(['Folder art', 'Folder scenes', 'Folder scripts', 'Folder sounds', 'project.triangle']);
});

test('new files land in the folder that is open', async ({ page }) => {
  await open(page);
  await folder(page, 'sounds').click();
  await folder(page, 'music').click();
  await drop(files(page), { 'boss.wav': TONE });
  await expect(entry(page, 'boss.wav')).toHaveAttribute('aria-selected', 'true');
  expect(await names(page)).toEqual(['boss.wav', 'coin.wav']);
  await step(page, 'Project').click();
  // Also at the top, where they are seen at once, and on a folder, which it goes into.
  await drop(files(page), { 'logo.png': HERO });
  await expect(entry(page, 'logo.png')).toBeVisible();
  await drop(folder(page, 'art'), { 'tree.png': HERO });
  await expect(path(page)).toHaveText(/^Project\W*art$/);
  await expect(entry(page, 'tree.png')).toBeVisible();
  await page.locator('.files').getByRole('button', { name: 'Add', exact: true }).click();
  await press(page, 'New scene…');
  await expect(page.getByRole('dialog').locator('input')).toHaveValue('art/level.scene');
  await press(page, 'Create');
  await expect(entry(page, 'level.scene')).toBeVisible();
  // Dropped onto the scene, a file goes to the folder of its kind, and the panel shows it there.
  await drop(page.getByLabel('Scene view'), { 'bush.png': HERO });
  await expect(path(page)).toHaveText(/^Project\W*sprites$/);
  await expect(entry(page, 'bush.png')).toBeVisible();
});

test('a folder is made, filled, renamed, moved and deleted', async ({ page }) => {
  await open(page);
  await folder(page, 'sounds').click();
  await page.locator('.files').getByRole('button', { name: 'Add', exact: true }).click();
  await press(page, 'New folder…');
  await page.getByRole('dialog').locator('input').fill('music');
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
  await page.getByRole('dialog').locator('input').fill('songs');
  await press(page, 'Create');
  await entry(page, 'theme.wav').dragTo(folder(page, 'songs'));
  await expect(toast(page, 'Moved theme.wav to sounds/songs')).toBeVisible();
  await folder(page, 'songs').click({ button: 'right' });
  await press(page, 'Rename or move…');
  await page.getByRole('dialog').locator('input').fill('sounds/loud');
  await press(page, 'Rename');
  await expect(toast(page, 'Renamed to loud')).toContainText('player.ts');
  await folder(page, 'music').dragTo(folder(page, 'loud'));
  await folder(page, 'loud').click();
  expect(await names(page)).toEqual(['Folder music', 'theme.wav']);
  await step(page, 'sounds').click();
  await folder(page, 'loud').dragTo(step(page, 'Project'));
  expect(await names(page)).toEqual(['coin.wav']);
  await step(page, 'Project').click();
  await page.keyboard.press('F5');
  await expect(page.locator('.console')).toContainText('Plays: true');
  await page.keyboard.press('F5');
  await page.getByRole('tab', { name: 'Assets' }).last().click();
  await folder(page, 'loud').click({ button: 'right' });
  await press(page, 'Delete…');
  await expect(page.getByRole('dialog')).toContainText('player.ts');
  await press(page, 'Cancel');
  await folder(page, 'art').click();
  await folder(page, 'old').press('Delete');
  await press(page, 'Delete folder');
  expect(await names(page)).toEqual(['hero.png', 'hero.sheet']);
});
