/** Each failure has a way out: something that solves it with one click, or else goes to where it is. */
import { expect, type Locator, type Page, test } from '@playwright/test';
import type { Game } from '../packages/engine/src/runtime/game.ts';
import { zip } from '../packages/export/src/zip.ts';
import { toWav } from '../packages/editor/src/project/wav.ts';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';
import { saveSettings } from './new-project.ts';
import { image } from './scene/scene.ts';

let editor: BuiltEditor;
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());

// The errors that the tests provoke are in the browser's console too. Nothing else may be.
let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
const onlyAbout = (...words: readonly RegExp[]): void => {
  expect(problems.filter((each) => !words.some((word) => word.test(each)))).toEqual([]);
};

const bytes = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const HERO = Uint8Array.from(image(`${'a'.repeat(16)}\n`.repeat(8) + `${'b'.repeat(16)}\n`.repeat(8), { a: [90, 200, 255, 255], b: [60, 120, 220, 255] }));
const PROJECT = { format: 1, name: 'Mistakes', startScene: 'scenes/main.scene', rendering: { renderer: 'webgl2' }, layers: [{ name: 'Front', z: 10 }], input: { actions: { jump: { kind: 'button', bindings: [{ key: 'Space' }] } } } };
const scene = (...nodes: readonly object[]): string => JSON.stringify({ format: 1, name: 'Main', nodes }, null, 2);

async function packed(files: Readonly<Record<string, string | Uint8Array<ArrayBuffer>>>): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const all = { 'project.triangle': JSON.stringify(PROJECT), 'scenes/main.scene': scene(), ...files };
  return { name: 'mistakes.zip', mimeType: 'application/zip', buffer: Buffer.from(await zip(new Map(Object.entries(all).map(([path, data]) => [path, typeof data === 'string' ? bytes(data) : data])))) };
}

async function open(page: Page, files: Parameters<typeof packed>[0]): Promise<void> {
  await page.goto(editor.address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles(await packed(files));
}
const way = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const shot = (page: Page, name: string): Promise<unknown> | undefined => (process.env.SHOTS === undefined ? undefined : page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }));

test('a game that doesn’t start says what helps, and starts once it is solved', async ({ page }) => {
  await open(page, { 'art/hero.png': HERO, 'scenes/main.scene': scene({ name: 'Hero', sprite: { texture: 'art/heroo.png' } }) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.keyboard.press('F5');
  await expect(page.getByText('The game didn’t start')).toBeVisible();
  await shot(page, 'play');
  await page.locator('.main').getByRole('button', { name: 'Use hero.png' }).first().click();
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(page.locator('.toast')).toContainText('hero.png is used for heroo.png now');
  onlyAbout(/heroo\.png/);
});

test('several reasons why a game doesn’t start are each solved or shown', async ({ page }) => {
  await open(page, { 'scenes/main.scene': scene({ name: 'Hero', sprite: { texture: 'art/lion.png' } }, { name: 'Bird', sprite: { texture: 'art/parrot.png' } }) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.keyboard.press('F5');
  await expect(page.locator('.trouble')).toHaveCount(2);
  await shot(page, 'play-several');
  await page.locator('.trouble', { hasText: 'parrot.png' }).getByRole('button', { name: 'Take “Sprite” out' }).click();
  await expect(page.locator('.trouble')).toHaveCount(0);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.playing').getByRole('button', { name: 'Choose a file for lion.png…' }).click();
  await (await chooser).setFiles({ name: 'anything.png', mimeType: 'image/png', buffer: Buffer.from(HERO) });
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  onlyAbout(/lion\.png|parrot\.png/);
});

test('an error of a script is changed from the console', async ({ page }) => {
  await open(page, { 'hero.ts': "export default class Hero extends Node2D {\n  override onUpdate(): void {\n    if (Input.pressed('jmp')) this.position.y -= 1;\n  }\n}\n", 'scenes/main.scene': scene({ name: 'Hero', script: { file: 'hero.ts' } }) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.keyboard.press('F5');
  const line = page.locator('.console .line.error').first();
  await expect(line).toContainText('jmp');
  await shot(page, 'console');
  await line.getByRole('button', { name: 'Change it to “jump”' }).click();
  // The running game goes on with it.
  await expect(page.locator('.console')).toContainText('hot reload: hero.ts swapped in');
  await page.locator('.tabs').getByText('Script', { exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText("Input.pressed('jump')");
  onlyAbout(/jmp/);
});

test('a script gets the node that is chosen in the inspector, and a wrong name and color are solved', async ({ page }) => {
  const props = (target: string, color: string): object => ({ script: { file: 'guard.ts', props: { target, color } } });
  await open(page, {
    'guard.ts': "export default class Guard extends Node2D {\n  @expose({ type: 'node' }) target: Node2D | null = null;\n  @expose({ type: 'color' }) color = 0xffd342;\n\n  override onReady(): void {\n    console.log(`${this.name} sees ${this.target?.name} at ${this.target?.position.x} in ${this.color}`);\n  }\n}\n",
    'scenes/main.scene': scene({ name: 'Door', position: [1, 0] }, { name: 'House', children: [{ name: 'Door', position: [2, 0] }] }, { name: 'Guard', ...props('Dor', '#FFFFFF') }),
  });
  await choose(page, 'Guard');
  await expect(page.getByLabel('color', { exact: true }).first()).toHaveValue(/^#ffffff$/i, { timeout: 20_000 });
  await page.keyboard.press('F5');
  await expect(page.locator('.main')).toContainText('names the node "Dor", which isn\'t in the scene');
  await page.locator('.main').getByRole('button', { name: 'Change it to “Door”' }).first().click();
  await expect(page.locator('.console')).toContainText('Guard sees Door at 1 in 16777215');
  await page.locator('.top').getByRole('button', { name: 'Stop' }).click();
  await choose(page, 'Guard');
  const target = page.getByLabel('target', { exact: true });
  await expect(target).toHaveValue('Door');
  await target.fill('House/Door');
  await target.press('Enter');
  await page.keyboard.press('F5');
  await expect(page.locator('.console')).toContainText('Guard sees Door at 2 in 16777215');
  onlyAbout(/Dor/);
});

test('the console says why a sound can’t be heard, and puts it on the list of the project', async ({ page }) => {
  await open(page, {
    'sounds/ping.wav': toWav([new Float32Array(480).fill(0.1)], 48_000), 'sounds/broken.flac': 'no sound',
    'project.triangle': JSON.stringify({ ...PROJECT, audio: { clips: { 'sounds/broken.flac': {} } } }),
    'hero.ts': "export default class Hero extends Node2D {\n  override onReady(): void {\n    Audio.playMusic('sounds/ping.wav');\n  }\n}\n",
    'scenes/main.scene': scene({ name: 'Hero', script: { file: 'hero.ts' } }),
  });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.keyboard.press('F5');
  const about = (name: string) => page.locator('.console .line').filter({ hasText: name });
  await expect(about('broken.flac')).toContainText('is not a sound that the browser can read');
  await expect(about('ping.wav')).toContainText('There is no sound "sounds/ping.wav" under audio.clips in the project');
  await expect(about('ping.wav')).toContainText('hero.ts:3');
  await shot(page, 'sounds');
  await about('ping.wav').getByRole('button', { name: 'Add ping.wav to the sounds' }).click();
  await expect(about('ping.wav').getByRole('button', { name: 'Add ping.wav to the sounds' })).toHaveCount(0);
  await page.keyboard.press('F5');
  await expect(about('broken.flac')).toBeVisible();
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(about('ping.wav')).toHaveCount(0);
  onlyAbout(/ping\.wav|broken\.flac/);
});

test('a script that plays a sound from the wrong folder gets the right one', async ({ page }) => {
  await open(page, {
    'sounds/ping.wav': toWav([new Float32Array(480).fill(0.1)], 48_000),
    'project.triangle': JSON.stringify({ ...PROJECT, audio: { clips: { 'sounds/ping.wav': {} } } }),
    'hero.ts': "const PING = 'sounds/music/ping.wav';\n\nexport default class Hero extends Node2D {\n  override onReady(): void {\n    Audio.playMusic(PING);\n  }\n}\n",
    'scenes/main.scene': scene({ name: 'Hero', script: { file: 'hero.ts' } }),
  });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.keyboard.press('F5');
  const line = page.locator('.console .line').filter({ hasText: 'ping.wav' });
  await expect(line).toContainText('There is no sound "sounds/music/ping.wav" under audio.clips in the project, but there is "sounds/ping.wav"');
  await shot(page, 'sound-folder');
  await line.getByRole('button', { name: 'Change it to “sounds/ping.wav”' }).click();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(line).toHaveCount(0);
  await sheet(page, 'Script');
  await expect(page.locator('.cm-content')).toContainText("const PING = 'sounds/ping.wav';");
  onlyAbout(/ping\.wav/);
});

test('a scene that can’t be read is repaired, and its mistakes are solved in it', async ({ page }) => {
  await open(page, { 'art/hero.png': HERO, 'scenes/main.scene': '{ "format": 1, "name": "Main", // mine\n  "nodes": [{ "name": "Hero", "layer": "Frnt", "sprite": { "texture": "art/hero.png" } }], }' });
  await expect(page.getByText('This scene can’t be read')).toBeVisible();
  await shot(page, 'unreadable');
  await way(page, 'Repair it').click();
  await expect(page.locator('.tree')).toContainText('Hero');
  const badge = page.locator('.problems');
  await expect(badge).toContainText('Frnt');
  await badge.getByRole('button').first().click();
  await expect(page.locator('.note.bad')).toContainText('Frnt');
  await page.waitForTimeout(300);
  await shot(page, 'scene');
  await badge.getByRole('button', { name: 'Change it to “Front”' }).click();
  await expect(badge).toBeHidden();
  await expect(page.locator('.note.bad')).toBeHidden();
  onlyAbout(/JSON|Frnt/);
});

test('a text with a mistake is shown at its line, and saved once it is solved', async ({ page }) => {
  await open(page, { 'scenes/main.scene': '{ "format": 1,\n  "name": "Main"\n  "nodes": [] }' });
  await way(page, /^Open main\.scene:\d$/).click();
  const text = page.getByLabel('scenes/main.scene');
  await expect(text).toBeFocused();
  await way(page, 'Save text').click();
  await shot(page, 'text');
  await way(page, 'Go to the mistake').click();
  await text.fill(scene({ name: 'Hero' }));
  await way(page, 'Save text').click();
  await way(page, 'Open it').click();
  await expect(page.locator('.tree')).toContainText('Hero');
  onlyAbout(/JSON/);
});

test('a project with a broken project file is repaired and opened', async ({ page }) => {
  await open(page, { 'project.triangle': JSON.stringify({ ...PROJECT, wings: 2, display: { width: 'wide' } }) });
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Could not open the file');
  await expect(toast.getByRole('button', { name: 'Download project.triangle' })).toBeVisible();
  await shot(page, 'project');
  await toast.getByRole('button', { name: 'Repair it and open' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await expect(page.locator('.toast')).toContainText('project.triangle.old');
  onlyAbout(/project\.triangle/);
});

test('a zip without a project asks for another one', async ({ page }) => {
  await page.goto(editor.address);
  const chooser = page.waitForEvent('filechooser');
  await way(page, 'Open zip…').click();
  await (await chooser).setFiles({ name: 'other.zip', mimeType: 'application/zip', buffer: Buffer.from(await zip(new Map([['a.txt', bytes('a')]]))) });
  const again = page.waitForEvent('filechooser');
  await way(page, 'Choose another zip…').click();
  await (await again).setFiles(await packed({}));
  await expect(page.getByLabel('Scene view')).toBeVisible();
  onlyAbout(/no Triangle project/);
});

test('an export that fails says what helps, and tries again', async ({ page }) => {
  await open(page, { 'art/hero.png': HERO, 'scenes/main.scene': scene({ name: 'Hero', wings: 2, sprite: { texture: 'art/heroo.png' } }) });
  await expect(page.getByText('Mistakes', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.locator('.export-foot').getByRole('button', { name: 'Export', exact: true }).click();
  const progress = page.getByLabel('Progress');
  const note = progress.locator('.note.bad');
  await expect(note).toContainText('wings');
  // The window is too low for all of the page.
  await expect(note).toBeInViewport({ ratio: 1 });
  await shot(page, 'export');
  await note.getByRole('button', { name: 'Take “wings” out' }).click();
  await progress.getByRole('button', { name: 'Try again' }).click();
  await expect(note).toContainText('heroo.png');
  await note.getByRole('button', { name: 'Use hero.png' }).click();
  await progress.getByRole('button', { name: 'Try again' }).click();
  await expect(progress).toContainText('Exported mistakes.html', { timeout: 20_000 });
  await expect(progress).toBeInViewport({ ratio: 1 });
  await expect(note).toBeHidden();
  onlyAbout(/wings|heroo\.png/);
});

test('a project goes over to the window that one works in', async ({ page, context }) => {
  await open(page, { 'scenes/main.scene': scene({ name: 'Hero' }) });
  await expect(page.locator('.tree')).toContainText('Hero');
  const other = await context.newPage();
  await other.goto(editor.address);
  await other.getByRole('button', { name: /^Mistakes .*in this browser/ }).click();
  await expect(other.locator('.toast')).toContainText('open in another window');
  await way(other, 'Work here instead').click();
  await expect(page.locator('.toast')).toContainText('saved from another window now');
  await other.locator('.tree .item', { hasText: 'Hero' }).click();
  await other.getByLabel('Scene view').focus();
  await other.keyboard.press('Shift+ArrowRight');
  await expect(other.locator('.status').getByText(/^Saved/)).toBeVisible();
  await expect(other.getByLabel('Position X').first()).toHaveValue('1.00 m');
  onlyAbout();
});

const choose = (page: Page, name: string): Promise<void> => page.locator('.tree .item', { hasText: name }).first().click();
const sheet = (page: Page, name: string): Promise<void> => page.locator('.tabs').getByText(name, { exact: true }).click();
const link = (page: Page, text: string | RegExp) => page.locator('.note').getByText(text, { exact: true });

test('the notes of the inspector solve what they tell', async ({ page }) => {
  await open(page, {
    'button.js': 'export default class Go extends Node2D {}',
    'scenes/main.scene': scene(
      { name: 'Guard', follower: { loop: 'pingPong' } },
      { name: 'Bow', body: { type: 'static', shapes: [{ kind: 'polygon', points: [[0, 0], [2, 2], [2, 0], [0, 2]] }] } },
      { name: 'Ways', navmesh: { area: [[-1, -1], [1, -1], [1, 1], [-1, 1]], clearance: 1.5 } },
      { name: 'Go', type: 'Button', script: { file: 'button.js' } },
    ),
  });
  await choose(page, 'Guard');
  await link(page, 'Add one').click();
  await expect(page.locator('.tree')).toContainText('Path');
  await expect(link(page, 'Add one')).toBeHidden();
  await choose(page, 'Bow');
  await link(page, 'Untangle it').click();
  await expect(link(page, 'Untangle it')).toBeHidden();
  await choose(page, 'Ways');
  await page.getByRole('button', { name: 'Bake', exact: true }).click();
  await link(page, 'Take a clearance that fits').click();
  await expect(link(page, 'Take a clearance that fits')).toBeHidden();
  await choose(page, 'Go');
  await way(page, 'Change the script to “extends Button”').click();
  await expect(page.locator('.note.bad')).toBeHidden();
  onlyAbout(/button\.js|extends/);
});

test('a timeline that moves a node that is gone, and a layer that is taken out, have a way back', async ({ page }) => {
  await open(page, {
    'scenes/main.scene': scene(
      { name: 'Gate', layer: 'Front', timeline: { animations: { open: { length: 1, tracks: [{ node: 'Doors', property: 'position', keys: [{ time: 0, value: [0, 0] }] }] } } }, children: [{ name: 'Door' }] },
    ),
  });
  const badge = page.locator('.problems');
  await choose(page, 'Gate');
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await page.locator('.lane .name a', { hasText: 'Doors?' }).click();
  await page.locator('.palette').getByRole('option', { name: /^Door/ }).click();
  await expect(page.locator('.lane .name a', { hasText: /^Door / })).toBeVisible();
  await expect(badge).toBeHidden();
  await way(page, 'Settings').click();
  await page.locator('.layer-row').last().hover();
  await page.getByRole('button', { name: 'Take it out', exact: true }).last().click();
  await saveSettings(page);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByLabel('Name of the layer')).toHaveValue('Front');
  onlyAbout(/Doors/);
});

test('a shader with a mistake is shown at its line', async ({ page }) => {
  await open(page, { 'glow.wgsl': '@fragment\nfn effect() -> @location(0) vec4f {\n  return vec4f(brightness);\n}\n' });
  await sheet(page, 'Shaders');
  await page.locator('.item', { hasText: 'glow.wgsl' }).click();
  await link(page, 'Go to it').click();
  await expect(page.locator('.cm-activeLine')).toContainText('brightness');
  onlyAbout();
});

test('a tempo that puts the changes out of their order takes those out that are in its way', async ({ page }) => {
  await open(page, { 'song.wav': 'no sound', 'project.triangle': JSON.stringify({ ...PROJECT, audio: { clips: { 'song.wav': { bpm: 120, tempoChanges: [{ time: 4, bpm: 90 }, { beat: 10, bpm: 100 }] } } } }) });
  await sheet(page, 'Audio');
  await expect(link(page, 'Choose another file…')).toBeVisible();
  const tempo = page.getByLabel('Beats per minute', { exact: true });
  await tempo.click();
  await tempo.press('Control+a');
  await tempo.pressSequentially('240');
  await tempo.press('Enter');
  await way(page, 'Change it, and take those out').click();
  await expect(page.getByLabel(/^Tempo change \d$/)).toHaveCount(1);
  await expect(tempo).toHaveValue(/^240/);
  onlyAbout();
});

test('a renamed file is renamed in the code too', async ({ page }) => {
  await open(page, { 'art/hero.png': HERO, 'hero.ts': "const NAMES = ['hero.png'];\nexport default class Hero extends Node2D {\n  override onReady(): void { Assets.texture(NAMES[0]!); }\n}\n" });
  await sheet(page, 'Assets');
  await page.getByRole('option', { name: 'Folder art' }).click();
  await page.getByText('hero.png').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename or move…' }).click();
  await page.getByRole('dialog').locator('input').fill('art/knight.png');
  await page.keyboard.press('Enter');
  const toast = page.locator('.toast', { hasText: 'Renamed to' });
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: 'Change it there too' }).click();
  await sheet(page, 'Script');
  await expect(page.locator('.cm-content')).toContainText('knight.png');
  onlyAbout();
});

test('changes that can’t be saved are saved with the next click, or downloaded', async ({ page }) => {
  await open(page, { 'scenes/main.scene': scene({ name: 'Hero' }) });
  await choose(page, 'Hero');
  await expect(page.locator('.status').getByText(/^Saved/)).toBeVisible();
  await page.evaluate(() => {
    const { transaction } = IDBDatabase.prototype;
    Object.assign(window, { mend: () => { IDBDatabase.prototype.transaction = transaction; } });
    IDBDatabase.prototype.transaction = () => { throw new Error('The disk is full'); };
  });
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Shift+ArrowRight');
  const toast = page.locator('.toast', { hasText: 'The changes could not be saved' });
  await expect(toast).toContainText('The disk is full');
  const saved = page.waitForEvent('download');
  await toast.getByRole('button', { name: 'Download the project' }).click();
  expect((await saved).suggestedFilename()).toBe('mistakes.zip');
  await page.evaluate('mend()');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('.status').getByText(/^Saved/)).toBeVisible();
  onlyAbout(/disk is full/);
});

const HUGE = 'e'.repeat(388_360);

test('a huge name and a huge text are shown short, and are there in full', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const text = 'A whole file was logged here by accident. '.repeat(1000).trim();
  await open(page, {
    'hero.js': `export default class Hero extends Node2D {\n  onReady() {\n    Debug.log('${text}');\n    Debug.log('Short');\n    this.${HUGE}();\n  }\n}\n`,
    'scenes/main.scene': scene({ name: 'Hero', script: { file: 'hero.js' } }),
  });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.keyboard.press('F5');
  // The first two are the engine's.
  const [logged, , failed] = [2, 3, 4].map((index) => page.locator('.console .line').nth(index)) as [Locator, Locator, Locator];
  await expect(failed).toContainText('is not a function');
  await shot(page, 'long');
  await expect(failed).toContainText(`${'e'.repeat(24)}…${'e'.repeat(12)} is not a function`);
  expect((await logged.locator('.brief').textContent())!.length).toBeLessThan(402);
  await expect(page.locator('.console .line', { hasText: 'Short' }).getByRole('button')).toHaveCount(0);

  // Copied with the lines around it, it is there in full.
  await page.locator('.console').evaluate((element) => getSelection()!.selectAllChildren(element));
  await page.keyboard.press('Control+C');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(text);
  expect(copied).toContain(`this.${HUGE} is not a function`);
  expect(copied).toContain('Short');
  expect(copied).not.toContain('Show all');

  await logged.getByRole('button', { name: 'Show all' }).click();
  await expect(logged.locator('.whole')).toHaveText(text);
  await logged.getByRole('button', { name: 'Show less' }).click();
  await expect(logged.locator('.whole')).toHaveCount(0);
  onlyAbout(/is not a function/);
});

for (const [ending, script] of [
  ['js', `const ${HUGE} = null\nexport default class Hero extends Node2D {\n  onReady() { Debug.log(${HUGE}s); }\n}\n`],
  ['ts', `const ${HUGE} = null\nexport default class Hero extends Node2D {\n  override onReady(): void { Debug.log(${HUGE}s); }\n}\n`],
  ['coffee', `${HUGE} = null\nexport default class Hero extends Node2D\n  onReady: -> Debug.log ${HUGE}s\n`],
] as const) {
  // The name is written wrong where it is used, which takes the longest to look into.
  test(`a script with a huge name can be opened and checked, in .${ending}`, async ({ page }) => {
    await open(page, { [`hero.${ending}`]: script, 'scenes/main.scene': scene({ name: 'Hero', script: { file: `hero.${ending}` } }) });
    await sheet(page, 'Script');
    const line = page.locator('.problems-list .row', { hasText: 'eee' }).first();
    await expect(line).toBeVisible({ timeout: 15_000 });
    await shot(page, `long-${ending}`);
    expect((await line.textContent())!.length).toBeLessThan(700);
    // The page still answers at once.
    const start = Date.now();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect(Date.now() - start).toBeLessThan(1000);
    onlyAbout(/is not defined/);
  });
}

test('files that nothing names are in the export, and leaving them out is taken back with one click', async ({ page, context }) => {
  const script = "export default class Hero extends Node2D {\n  override async onReady(): Promise<void> {\n    const name = ['a', 'b'].join('_');\n    const path = `data/${name}.json`;\n    await Assets.load(path);\n    this.position.x = Assets.json(path).x;\n  }\n}\n";
  await open(page, { 'data/a_b.json': '{ "x": 7 }', 'hero.ts': script, 'scenes/main.scene': scene({ name: 'Hero', script: { file: 'hero.ts' } }) });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const checks = page.locator('.checks');
  const saved = async (name: string): Promise<Page> => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.export-foot').getByRole('button', { name: 'Export', exact: true }).click()]);
    await download.saveAs(test.info().outputPath(name));
    const game = await context.newPage();
    await game.goto(`file://${test.info().outputPath(name)}`);
    await game.waitForFunction(() => 'game' in window);
    return game;
  };
  const place = (game: Page) => game.evaluate(() => (window as unknown as { game: Game }).game.scene.find('Hero')!.position.x);
  // It opens in a tab of its own too, which these errors would come from as well.
  await page.getByLabel('Open the game in a browser').uncheck();

  const whole = await saved('whole.html');
  await expect.poll(() => place(whole)).toBe(7);
  await expect(checks).toContainText('a_b.json');
  await shot(page, 'export-unnamed');

  const errors: string[] = [];
  context.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()); });
  await checks.getByRole('button', { name: 'Leave it out' }).click();
  await expect(page.getByLabel('Leave out files that nothing names')).toBeChecked();
  const row = checks.locator('.check-row', { hasText: '1 file left out' });
  await expect(row).toContainText('If a script puts its name together, the game can’t find it');
  await saved('less.html');
  await expect.poll(() => errors.join()).toContain('data/a_b.json is not in this export');
  await shot(page, 'export-left-out');
  await row.getByRole('button', { name: 'Put it back in' }).click();
  await expect(checks).toContainText('Nothing names 1 file');
  const again = await saved('again.html');
  await expect.poll(() => place(again)).toBe(7);
});

test('GLSL by hand that WebGPU can’t run is archived with one click, in the game and in an export', async ({ page }) => {
  const glsl = 'uniform sampler2D ramp;\nvec4 twice(sampler2D from, vec2 uv) {\n  return texture(from, uv) * 2.0;\n}\nvec4 apply(vec4 color, vec2 uv) {\n  return twice(ramp, uv);\n}\n';
  await open(page, {
    'project.triangle': JSON.stringify({ ...PROJECT, rendering: {} }), 'art/hero.png': HERO, 'shaders/twice.glsl': glsl,
    'scripts/glow.js': "export default class Glow extends Node2D {\n  static exposed = { look: { type: 'shader' } };\n  look = 'shaders/twice.glsl';\n  onReady() { this.effects.add(new ShaderEffect(this.look)); console.log('It glows'); }\n}\n",
    'scenes/main.scene': scene({ name: 'Hero', sprite: { texture: 'art/hero.png' }, script: { file: 'scripts/glow.js' } }),
  });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.locator('.trouble')).toContainText('twice.glsl');
  await expect(page.locator('.trouble').getByRole('button')).toHaveText(['Draw without the effect', 'Switch to WebGL2 only', 'Open twice.glsl:2']);
  await shot(page, 'export-glsl');

  await page.locator('.tabs').getByText('Scene', { exact: true }).click();
  await page.keyboard.press('F5');
  await expect(page.getByText('The game didn’t start')).toBeVisible();
  await expect(page.locator('.troubles')).toContainText('shaders/twice.glsl can’t run on WebGPU: A function can’t take a texture there.');
  await shot(page, 'play-glsl');
  await page.locator('.main').getByRole('button', { name: 'Draw without the effect' }).first().click();
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(page.locator('.console')).toContainText('It glows');
  // The effect isn't forgotten.
  const about = page.locator('.console .line.warn').filter({ hasText: 'twice.glsl draws the picture as it is' });
  await about.getByText('twice.glsl.archived:2').click();
  await expect(page.locator('.cm-activeLine')).toContainText('vec4 twice(sampler2D from, vec2 uv) {');
  onlyAbout(/twice\.glsl/);
});

test('an export for WebGPU of a project that is for WebGL2 only goes back to what the project is for', async ({ page }) => {
  const glsl = 'uniform sampler2D ramp;\nvec4 twice(sampler2D from, vec2 uv) {\n  return texture(from, uv) * 2.0;\n}\nvec4 apply(vec4 color, vec2 uv) {\n  return twice(ramp, uv);\n}\n';
  await open(page, { 'shaders/twice.glsl': glsl, 'scripts/glow.js': "export default class Glow extends Node2D { look = 'shaders/twice.glsl'; }\n", 'scenes/main.scene': scene({ name: 'Hero', script: { file: 'scripts/glow.js' } }) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('radio', { name: 'Automatic' }).click();
  await expect(page.locator('.checks .trouble').getByRole('button')).toHaveText(['Open twice.glsl:2']);
  await page.locator('.export-foot').getByRole('button', { name: 'Export', exact: true }).click();
  await Promise.all([page.waitForEvent('download'), way(page, 'Export for WebGL2 only').click()]);
  await expect(page.locator('.trouble')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'WebGL2 only', exact: true })).toBeChecked();
  onlyAbout(/twice\.glsl/);
});
