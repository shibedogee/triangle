import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { expect, type Locator, test, type Page } from '@playwright/test';
import { AsepriteFile, createPixels } from 'aseprite-io';
import { zip } from '../packages/export/src/zip.ts';
import { sample, samplePicture } from '../packages/importers/test/ldtk-sample.ts';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';
import { PNG } from './render/png.ts';
import { image } from './scene/scene.ts';
import { toWav } from '../packages/editor/src/project/wav.ts';
import { newProject, saveSettings } from './new-project.ts';

let editor: BuiltEditor;
let address = '';
test.beforeAll(async () => {
  editor = await serveEditor();
  ({ address } = editor);
});
test.afterAll(() => editor.close());

let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => expect(problems).toEqual([]));

/** Makes a script with the form on the right of the Script sheet. */
async function newScript(page: Page, language: string, name: string): Promise<void> {
  await page.locator('.languages').getByRole('button', { name: language, exact: true }).click();
  await page.getByLabel('New script name').fill(name);
  await page.getByRole('button', { name: `Create scripts/${name}.` }).click();
  await expect(page.locator('.code-tabs [aria-selected=true]')).toContainText(`${name}.`);
}
/** What is wrong with the scripts, below the code. */
const mistakes = (page: Page): Locator => page.locator('.problems-list .error');

async function create(page: Page, template: string, renderer: 'auto' | 'webgpu' | 'webgl2' = 'webgl2'): Promise<void> {
  await page.goto(address);
  await newProject(page, template, renderer);
  // The scene has been drawn when the time that it took is there.
  await expect(page.locator('.status')).toContainText(new RegExp(`${renderer === 'webgl2' ? 'WebGL2' : 'WebGPU'} .*\\d ms$`));
}

const item = (page: Page, name: string) => page.locator('.tree .item').filter({ hasText: new RegExp(`^\\W*${name}(?!\\w| \\d)`) }).first();
const tab = (page: Page, name: string) => page.locator('.tabs').getByText(name, { exact: true }).click();
const run = async (page: Page, line: string): Promise<string> => {
  const field = page.getByLabel('Run JavaScript in the running game');
  await field.fill(line);
  await field.press('Enter');
  const answer = page.locator('.console .line').filter({ hasText: /←/ }).last();
  await expect(answer).toBeVisible();
  await page.waitForTimeout(50);
  return (await answer.innerText()).replace(/^[\s\S]*← ?/, '').trim();
};

/** Finds an entry of the list that is open. */
async function pick(page: Page, words: string): Promise<void> {
  const list = page.locator('.palette');
  await list.locator('input').fill(words);
  // Visible isn't enough: a list without any height hides all of it.
  await expect(list.getByRole('option').first()).toBeInViewport({ ratio: 0.9 });
  await list.locator('input').press('Enter');
  await expect(list).toBeHidden();
}

test('the list of components is seen as a whole, and one is chosen with the mouse', async ({ page }) => {
  await create(page, 'Empty');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Control+Shift+A');
  await page.locator('.palette').getByRole('option', { name: /^Sprite text/ }).first().click();
  await page.getByRole('button', { name: 'Add component' }).click();
  const list = page.locator('.palette');
  const options = list.getByRole('option');
  await expect(options.nth(5)).toBeInViewport({ ratio: 0.9 });
  await list.locator('input').fill('light');
  await expect(options.first()).toBeInViewport({ ratio: 0.9 });
  await options.filter({ hasText: /^Light/ }).first().click();
  await expect(list).toBeHidden();
  await expect(page.getByLabel('Radius').first()).toBeVisible();
});

test('a scene can be changed, undone, saved and opened again', async ({ page }) => {
  await create(page, 'Top-down');
  await item(page, 'Player').click();
  const x = page.getByLabel('Position X').first();
  await expect(x).toHaveValue('0.00 m');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(x).toHaveValue('2.00 m');
  await page.keyboard.press('Control+z');
  await expect(x).toHaveValue('0.00 m');
  await page.keyboard.press('Control+Shift+z');
  await expect(x).toHaveValue('2.00 m');
  await page.keyboard.press('Control+s');
  await expect(page.locator('.status').getByText(/^Saved/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /^Top-down .*in this browser/ }).click();
  await item(page, 'Player').click();
  await expect(x).toHaveValue('2.00 m');
});

/** Moves the player a meter to the right, twice. */
async function movePlayer(page: Page): Promise<Locator> {
  await item(page, 'Player').click();
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  const x = page.getByLabel('Position X').first();
  await expect(x).toHaveValue('2.00 m');
  return x;
}
const openAgain = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /^Top-down .*in this browser/ }).click();
  await item(page, 'Player').click();
};

test('a reload right after a change loses nothing', async ({ page }) => {
  await create(page, 'Top-down');
  await tab(page, 'Script');
  await page.locator('.item', { hasText: 'player.ts' }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('// typed last');
  await tab(page, 'Scene');
  const x = await movePlayer(page);
  // Two files have changed, and nobody has saved.
  await page.reload();
  await openAgain(page);
  await expect(x).toHaveValue('2.00 m');
  await tab(page, 'Script');
  await expect(page.locator('.cm-content')).toContainText('// typed last');
});

test('changes are saved by themselves, unless that is turned off', async ({ page }) => {
  await create(page, 'Top-down');
  await movePlayer(page);
  await expect(page.locator('.status').getByText(/^Saved/)).toBeVisible();
  await page.locator('.menus').getByText('Edit', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Editor preferences' }).click();
  await page.getByLabel('Save changes by themselves').uncheck();
  await page.keyboard.press('Escape');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.waitForTimeout(1500);
  await expect(page.locator('.status').getByText('has unsaved changes')).toBeVisible();
  // Closing the project asks then.
  await page.getByTitle('All projects').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Don’t save' }).click();
  await openAgain(page);
  await expect(page.getByLabel('Position X').first()).toHaveValue('2.00 m');
});

test('a project that is open twice is only saved by itself in the first window', async ({ page, context }) => {
  await create(page, 'Top-down');
  const other = await context.newPage();
  await other.goto(address);
  await openAgain(other);
  await expect(other.getByText('This project is open in another window')).toBeVisible();
  await movePlayer(other);
  await other.waitForTimeout(1500);
  await expect(other.locator('.status').getByText('has unsaved changes')).toBeVisible();
  await movePlayer(page);
  await expect(page.locator('.status').getByText(/^Saved/)).toBeVisible();
  // It has older files, so it doesn't take over later either.
  await page.close();
  await other.waitForTimeout(1500);
  await expect(other.locator('.status').getByText('has unsaved changes')).toBeVisible();
});

test('the game plays in the page, and takes over a changed script', async ({ page }) => {
  await create(page, 'Top-down');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, 'scene.find("Player").speed')).toBe('6');
  await tab(page, 'Script');
  await page.locator('.item', { hasText: 'player.ts' }).click();
  const code = page.locator('.cm-content');
  await expect(code).toContainText('speed = 6');
  // Only what was typed changes, so the player keeps its place.
  await code.locator('.cm-line', { hasText: 'speed = 6' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('9');
  // A script is saved while it is typed, but the game only takes it over when it is asked to.
  await expect(page).not.toHaveTitle(/^●/);
  await tab(page, 'Scene');
  expect(await run(page, 'new (scene.find("Player").constructor)().speed')).toBe('6');
  await page.keyboard.press('Control+s');
  await tab(page, 'Scene');
  await expect(async () => expect(await run(page, 'new (scene.find("Player").constructor)().speed')).toBe('9')).toPass();
  await page.locator('.top').getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
});

test('each new script can be in another language', async ({ page }) => {
  await create(page, 'Empty');
  await tab(page, 'Script');
  for (const [language, code] of [['TypeScript', 'override onReady() {}'], ['JavaScript', 'onUpdate(dt) {'], ['CoffeeScript', 'onReady: ->']] as const) {
    await newScript(page, language, 'one');
    await expect(page.locator('.cm-content')).toContainText(code);
  }
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
});

test('selected code is highlighted, also in the current line and in one with a mistake', async ({ page }) => {
  await create(page, 'Top-down');
  await tab(page, 'Script');
  await page.locator('.item', { hasText: 'player.ts' }).click();
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  /** The background behind the empty rest of a line, and whether the start of it is highlighted. */
  const look = async (line: Locator): Promise<{ rest: string; selected: boolean }> => {
    const picture = (await line.screenshot()).toString('base64');
    return page.evaluate(async (data) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const [start, rest] = [3, bitmap.width - 3].map((x) => [...context.getImageData(x, 3, 1, 1).data.slice(0, 3)]) as [number[], number[]];
      return { rest: `#${rest.map((value) => value.toString(16).padStart(2, '0')).join('')}`, selected: start[2]! - rest[2]! > 40 };
    }, picture);
  };
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  for (const [text, background] of [['const fine = 1;', '#1b1f29'], ["wrong.name = 'something';", '#2a181b']] as const) {
    await page.keyboard.type(`\n${text}`);
    const line = page.locator('.cm-line', { hasText: text });
    await expect.poll(() => look(line)).toEqual({ rest: background, selected: false });
    await line.dblclick({ position: { x: 12, y: 10 } });
    await expect.poll(() => look(line)).toEqual({ rest: background, selected: true });
    await page.keyboard.press('Control+End');
  }
});

test('mistakes in scripts are found while typing', async ({ page }) => {
  await create(page, 'Top-down');
  await tab(page, 'Script');
  await page.locator('.item', { hasText: 'player.ts' }).click();
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type("Input.axis('jump_x');");
  await expect(mistakes(page)).toContainText("There is no 'jump_x' here. It can be 'move_x' or 'move_y'.");
});

test('what is wrong is said beside the code and put right with a click, and what fits is listed with what it takes', async ({ page }) => {
  await create(page, 'Platformer');
  await tab(page, 'Script');
  await page.locator('.item.file', { hasText: 'player.ts' }).click();
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  const code = page.locator('.cm-content');
  await code.locator('.cm-line', { hasText: 'override onReady()' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('\nthis.start.x = this.spead;');
  await expect(code.locator('.cm-bad-line .cm-said')).toHaveText(/^Property 'spead' does not exist on type 'Player'. Did you mean 'speed'\?$/);
  await expect(page.locator('.item.file.open')).toHaveText(/^player\.ts 1 error$/);
  await expect(page.locator('.crumbs')).toHaveText('scripts › player.ts › Player › onReady');
  await mistakes(page).getByRole('button', { name: 'Quick fix' }).click();
  await expect(code).toContainText('this.start.x = this.speed;');
  await expect(code.locator('.cm-said')).toHaveCount(0);
  await page.keyboard.press('End');
  await page.keyboard.type('\nAudio.playO');
  const list = page.locator('.cm-tooltip-autocomplete');
  await expect(list.getByRole('option').first()).toHaveText(/^mplayOneShot\(clip: AssetPath, volume\?: number\): void$/);
  await expect(page.locator('.cm-completionInfo')).toBeHidden();
  await page.keyboard.press('Control+Space');
  await expect(page.locator('.cm-completionInfo')).toBeVisible();
  await page.waitForTimeout(150);
  await page.keyboard.press('Tab');
  await expect(code).toContainText('Audio.playOneShot');
  await expect(page.locator('.reference')).toContainText('Audio.playOneShot(clip: AssetPath');
  // It is Dart, CoffeeScript or something new that can't be made out of it.
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('Delete');
  await page.getByLabel('Language').selectOption('js');
  await page.getByRole('button', { name: 'Turn into JavaScript' }).click();
  await expect(page.getByRole('tab', { name: 'player.js' })).toHaveAttribute('aria-selected', 'true');
  await expect(code).toContainText('  onReady() {');
  await expect(code).not.toContainText('override');
  await tab(page, 'Scene');
  await item(page, 'Player').click();
  await expect(page.getByLabel('speed', { exact: true })).toBeVisible();
});

test('two scripts are shown side by side, and what is typed in one is in the other', async ({ page }) => {
  await create(page, 'Platformer');
  await tab(page, 'Script');
  await page.locator('.item.file', { hasText: 'player.ts' }).click();
  await page.getByRole('button', { name: 'Split' }).click();
  const sides = page.locator('.code .cm-content');
  await expect(sides).toHaveCount(2);
  await sides.nth(1).click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('// Here');
  await expect(sides.nth(0)).toContainText('// Here');
  // The one that was clicked last is the one that files open in.
  await sides.nth(0).click();
  await page.locator('.item.file', { hasText: 'knock.js' }).click();
  await expect(page.locator('.crumbs').nth(0)).toContainText('knock.js');
  await expect(page.locator('.crumbs').nth(1)).toContainText('player.ts');
  await sides.nth(1).click();
  await expect(page.getByRole('tab', { name: 'player.ts' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+z');
  await expect(sides.nth(1)).not.toContainText('// Here');
  await page.getByRole('button', { name: 'Split' }).click();
  await expect(sides).toHaveCount(1);
  await expect(page.locator('.crumbs')).toContainText('player.ts');
});

test('a new script is attached to the node that is selected', async ({ page }) => {
  await create(page, 'Empty');
  await item(page, 'MainCamera').click();
  await tab(page, 'Script');
  await expect(page.getByLabel('Selected node (MainCamera)')).toBeChecked();
  await page.getByLabel('Template').selectOption('Empty file');
  await page.getByRole('button', { name: 'Create scripts/maincamera.ts' }).click();
  await expect(page.locator('.cm-content')).toHaveText('export default class Maincamera extends Node2D {}');
  await expect(page.locator('.users')).toContainText(/MainCamera\s?in main\.scene/);
  await page.getByRole('tab', { name: 'Build output' }).click();
  await page.keyboard.press('Control+s');
  await expect(page.locator('.problems-list').getByText(/^1 script into /).first()).toBeVisible();
});

test('CoffeeScript is colored, completed, explained, checked and formatted like the other languages', async ({ page }) => {
  await create(page, 'Empty');
  await tab(page, 'Script');
  await newScript(page, 'CoffeeScript', 'coin');
  const code = page.locator('.cm-content');
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  await code.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type("export default class Coin extends Node2D\nworth: 5\n\nonReady: ->\nreturn unless @posi");
  // Lines after a class and a function are indented by themselves.
  await expect(code).toContainText('    return unless @posi');
  await page.locator('.cm-tooltip-autocomplete').getByText('position', { exact: true }).click();
  // The names of Incline are there by themselves.
  await page.keyboard.type('.x > 1\nspeed = Rando');
  await page.locator('.cm-tooltip-autocomplete').getByText('Random', { exact: true }).click();
  await expect(code).toContainText('speed = Random');
  await expect(code).not.toContainText('import');
  await page.keyboard.type('.range ');
  await expect(page.locator('.cm-tooltip b')).toContainText('min');
  await page.keyboard.type("1,2\nspeed.trim()");
  await expect(mistakes(page)).toContainText("'trim' does not exist on type 'number'");
  await page.keyboard.press('Shift+Home');
  await page.keyboard.type('speed   +=1');
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Format' }).click();
  await expect(code).toContainText('speed = Random.range 1, 2');
  await expect(code).toContainText('speed += 1');
  // Words of the language that were plain text before.
  const colorOf = (word: string) => code.getByText(word, { exact: true }).first().evaluate((each) => getComputedStyle(each).color);
  expect(await colorOf('unless')).toBe(await colorOf('class'));
  expect(await colorOf('unless')).not.toBe(await code.evaluate((each) => getComputedStyle(each).color));
});

test('the names of Incline have their colors in all three languages, and tags in CoffeeScript are an error', async ({ page }) => {
  await create(page, 'Empty');
  await tab(page, 'Script');
  const code = page.locator('.cm-content');
  const scripts = [
    ['TypeScript', 'ts', "export default class Coin extends Node2D {\n  @expose worth = 1;\n  visible = false;\n\n  override onReady() {\n    this.position.x = Random.range(1, this.worth);\n  }\n}\n"],
    ['JavaScript', 'js', "export default class Coin extends Node2D {\n  static exposed = ['worth'];\n  worth = 1;\n  visible = false;\n\n  onReady() {\n    this.position.x = Random.range(1, this.worth);\n  }\n}\n"],
    ['CoffeeScript', 'coffee', "export default class Coin extends Node2D\n  @exposed: ['worth']\n  worth: 1\n  visible: no\n\n  onReady: ->\n    @position.x = Random.range 1, @worth\n"],
  ] as const;
  for (const [language, ending, text] of scripts) {
    await newScript(page, language, `coin_${ending}`);
    await code.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText(text);
    await expect(code.locator('.cm-api-property')).toHaveText(['visible', 'position', 'x'], { timeout: 10_000 });
    await expect(code.locator('.cm-api-class')).toHaveText(['Node2D', 'Random']);
    await expect(code.locator('.cm-api-function')).toContainText(ending === 'ts' ? ['expose', 'onReady', 'range'] : ['onReady', 'range']);
    // The color of the grammar is outside of it.
    const colorOf = (word: string) => code.getByText(word, { exact: true }).last().evaluate((each) => getComputedStyle(each).color);
    expect(await colorOf('position')).toBe('rgb(154, 213, 236)');
    expect(await colorOf(ending === 'ts' ? 'expose' : 'exposed')).toBe('rgb(255, 213, 128)');
    if (process.env.PICTURE !== undefined) await page.screenshot({ path: `${process.env.PICTURE}-${ending}.png` });
  }
  await expect(page.getByText('No problems found.')).toBeVisible();
  await page.keyboard.press('Control+End');
  // A line that isn't finished keeps its colors, and so does the rest.
  await page.keyboard.type('    @scale.x = <-/>');
  await expect(mistakes(page)).toHaveText(/This is read as an HTML tag.*coin_coffee\.coffee:8:16/);
  await expect(code.locator('.cm-api-property')).toHaveText(['visible', 'position', 'x', 'scale', 'x']);
  await page.keyboard.press('Control+b');
  // What is marked in the code isn't said twice.
  await expect(page.locator('.problems-list')).toContainText('coin_coffee.coffee stopped the build. The other 2 scripts are as in the last good one.');
  await expect(page.locator('.head').getByText(/^Build failed · last good build \d\d:\d\d$/)).toBeVisible();
  await expect(mistakes(page).filter({ hasText: 'HTML tag' })).toHaveCount(1);
  await expect(page.getByText('JSX syntax extension')).toHaveCount(0);
});

test('scripts in all three languages have Incline without an import, and their ** comments describe their settings', async ({ page }) => {
  const text = (value: object | string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
  const node = (name: string, file: string) => ({ name, script: { file: `scripts/${file}`, props: { speed: 3 } } });
  const project = await zip(new Map(Object.entries({
    'project.triangle': text({ format: 1, name: 'No imports', version: '1.0', startScene: 'main.scene', display: { width: 1280, height: 720 }, rendering: { renderer: 'webgl2' } }),
    'main.scene': text({ format: 1, name: 'Main', nodes: [{ name: 'MainCamera', camera: {} }, node('Typed', 'typed.ts'), node('Plain', 'plain.js'), node('Second', 'plain.js'), node('Coffee', 'coffee.coffee')] }),
    'scripts/typed.ts': text('export default class Typed extends Node2D {\n  /** How fast it goes, in meters per second. */\n  @expose speed = 1;\n\n  override onReady(): void {\n    this.position.x = Calc.lerp(0, this.speed, 1);\n  }\n}\n'),
    'scripts/plain.js': text("import { Calc, Node2D } from 'incline';\nimport { Debug as Log } from 'incline';\n\nexport default class Plain extends Node2D {\n  static exposed = ['speed'];\n\n  /** How far it goes. */\n  speed = 1;\n\n  onReady() {\n    this.position.x = Calc.lerp(0, this.speed, 1);\n    Log.log(`${this.name} is ready`);\n  }\n}\n"),
    'scripts/coffee.coffee': text("class Audio\n  constructor: -> @loud = 7\n\nexport default class Coffee extends Node2D\n  @exposed: ['speed']\n\n  #** How often it turns.\n  speed: 1\n\n  onReady: ->\n    @position.x = Calc.lerp 0, @speed, 1\n    @position.y = new Audio().loud\n"),
  })));
  await page.goto(address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles({ name: 'none.zip', mimeType: 'application/zip', buffer: Buffer.from(project) });

  // What the comments say is the tooltip of the setting.
  for (const [name, says] of [['Typed', 'How fast it goes, in meters per second.'], ['Plain', 'How far it goes.'], ['Coffee', 'How often it turns.']] as const) {
    await item(page, name).click();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name);
    await expect(page.locator(`.label[title^="${says}"]`)).toBeVisible({ timeout: 20_000 });
  }

  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(page.locator('.console .line').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/pictures/editor-without-imports.png' });
  for (const name of ['Typed', 'Plain', 'Second', 'Coffee']) await expect(async () => expect(await run(page, `scene.find("${name}").position.x`)).toBe('3')).toPass();
  // A name that the script gives to something of its own is its own.
  expect(await run(page, 'scene.find("Coffee").position.y')).toBe('7');
  // Importing anyway is told once for the script, though two nodes have it, and only for the import that does nothing.
  const lines = page.locator('.console .line').filter({ hasText: 'Engine classes are already imported, so this is ignored.' });
  await expect(lines).toHaveCount(1);
  await expect(lines).toContainText('plain.js:1');
  await expect(lines).not.toHaveClass(/error|warn/);
  await expect(page.locator('.console .line').filter({ hasText: 'Second is ready' })).toHaveCount(1);
  await page.locator('.top').getByRole('button', { name: 'Stop' }).click();
});

test('an empty script is offered every name of Incline, and a page lists them all', async ({ page }) => {
  await create(page, 'Empty');
  await tab(page, 'Script');
  const code = page.locator('.cm-content');
  for (const [language, ending] of [['TypeScript', 'ts'], ['JavaScript', 'js'], ['CoffeeScript', 'coffee']] as const) {
    await newScript(page, language, `empty_${ending}`);
    await code.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.keyboard.type('Scen');
    await expect(page.locator('.cm-tooltip-autocomplete').getByText('Scenes', { exact: true })).toBeVisible({ timeout: 20_000 });
    await page.locator('.cm-tooltip-autocomplete').getByText('Scenes', { exact: true }).click();
    await expect(code).toHaveText('Scenes');
    // The help is that of the engine. CoffeeScript has no `const`.
    await expect(page.getByText(ending === 'coffee' ? '(variable) Scenes:' : 'const Scenes:')).toBeVisible();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
  }
  await page.keyboard.press('Escape');
  await page.locator('.item.file', { hasText: 'types' }).click();
  await page.locator('.item.file', { hasText: 'names.md' }).click();
  await expect(code).toContainText('Every name of Incline');
  await expect(code).toHaveAttribute('aria-readonly', 'true');
  await page.screenshot({ path: 'test-results/pictures/editor-names.png' });
});

test('tiles that are painted are solid in the game', async ({ page }) => {
  await create(page, 'Top-down');
  await page.keyboard.press('Control+Shift+A');
  await pick(page, 'Tile map');
  await page.getByRole('button', { name: 'New map from an image' }).click();
  await pick(page, 'wall');
  await page.locator('canvas[style*=crosshair]').click({ position: { x: 10, y: 10 } });
  await page.getByText('Solid', { exact: true }).click();
  const view = page.getByLabel('Scene view');
  const { width, height } = (await view.boundingBox())!;
  await view.hover({ position: { x: width / 2 - 60, y: height / 2 - 60 } });
  await page.mouse.down();
  await view.hover({ position: { x: width / 2 + 60, y: height / 2 - 60 } });
  await page.mouse.up();
  // The change of the tileset must not leave the map without its tiles.
  await expect(page.getByText(/can't be used/)).toHaveCount(0);
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(Number(await run(page, 'scene.find("Tilemap").tilemap.area.width'))).toBeGreaterThan(5);
  expect(await run(page, 'scene.physics.raycast(0, 0, 0, -11)?.other.name')).toBe('"Tilemap"');
});

/** Drags with the mouse, from and to places relative to the middle of the scene view. */
async function drag(page: Page, from: readonly [number, number], to: readonly [number, number], key?: string): Promise<void> {
  const { x, y, width, height } = (await page.getByLabel('Scene view').boundingBox())!;
  const at = ([dx, dy]: readonly [number, number]) => [x + width / 2 + dx, y + height / 2 + dy] as const;
  await page.mouse.move(...at(from));
  if (key !== undefined) await page.keyboard.down(key);
  await page.mouse.down();
  await page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]));
  await page.mouse.move(...at(to));
  await page.mouse.up();
  if (key !== undefined) await page.keyboard.up(key);
}

test('a path is drawn, a node follows it in the game, and leans after Alt+drag on a side', async ({ page }) => {
  await create(page, 'Empty');
  const view = page.getByLabel('Scene view');
  await view.focus();
  await page.keyboard.press('Control+Shift+A');
  await pick(page, 'Path');
  // A new path is drawn on: a point with handles by dragging, and another by a click.
  await drag(page, [160, 90], [100, 150]);
  await drag(page, [-120, 140], [-120, 140]);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await view.focus();
  await page.keyboard.press('Control+Shift+A');
  await pick(page, 'Sprite text');
  await page.getByRole('button', { name: 'Add component' }).click();
  await pick(page, 'Path follower');
  const path = page.getByRole('combobox', { name: 'Path', exact: true });
  await path.fill('Path');
  await path.press('Enter');
  await expect(page.getByText('on its path')).toBeVisible();
  // The follower keeps its path when that gets another name.
  await item(page, 'Path').click();
  await page.keyboard.press('F2');
  await page.keyboard.type('Rail');
  await page.keyboard.press('Enter');
  await item(page, 'Text').click();
  await expect(path).toHaveValue('Rail');
  await page.getByRole('button', { name: 'Scale', exact: true }).click();
  await view.focus();
  await page.keyboard.press('f');
  const skew = page.getByLabel('Skew', { exact: true });
  await expect(skew).toHaveValue('0°');
  await drag(page, [0, -50], [50, -50], 'Alt');
  await expect(skew).toHaveValue('45°');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(Number(await run(page, 'scene.find("Text").skew'))).toBeCloseTo(Math.PI / 4, 2);
  const before = Number(await run(page, 'scene.find("Text").follower.progress'));
  await page.waitForTimeout(300);
  expect(Number(await run(page, 'scene.find("Text").follower.progress'))).not.toBe(before);
  const isOnPath = '((me, { path }, to = path.pointAt(path.nearest(me.x, me.y))) => Math.hypot(me.x - to.x, me.y - to.y) < 0.01)(scene.find("Text").worldPosition, scene.find("Rail"))';
  await expect(async () => expect(await run(page, isOnPath)).toBe('true')).toPass();
});

test('a navigation mesh is baked around walls, and a node chases another one over it', async ({ page }) => {
  await create(page, 'Empty');
  const view = page.getByLabel('Scene view');
  const add = async (words: string): Promise<void> => {
    // An empty place, so that nothing is selected and the new node isn't put below it.
    await view.click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+Shift+A');
    await pick(page, words);
  };
  const place = async (x: string, y: string): Promise<void> => {
    for (const [label, value] of [['Position X', x], ['Position Y (down)', y]] as const) {
      const field = page.getByLabel(label, { exact: true });
      await field.focus();
      await page.waitForTimeout(50);
      await field.fill(value);
      await field.press('Enter');
    }
  };
  await add('Wall');
  for (const [label, value] of [['Width', '1'], ['Height', '16']] as const) {
    const field = page.getByLabel(label, { exact: true });
    await field.focus();
    await page.waitForTimeout(50);
    await field.fill(value);
    await field.press('Enter');
  }
  await place('0', '0');
  await add('Navigation mesh');
  // The first one covers what the camera shows, and is there at once.
  const mesh = page.locator('.row', { hasText: /^Mesh/ });
  await expect(mesh).toContainText(/^Mesh[4-9] polygons/);
  const stale = page.getByText('Walls have changed since it was baked');
  await expect(stale).toBeHidden();
  await page.screenshot({ path: 'test-results/pictures/editor-navigation.png' });
  await item(page, 'Wall').click();
  await place('0', '-4');
  await item(page, 'Navigation').click();
  await expect(stale).toBeVisible();
  await page.screenshot({ path: 'test-results/pictures/editor-navigation-stale.png' });
  await page.getByText('Bake it again').click();
  await expect(stale).toBeHidden();
  // Without room beside the wall, there is only one way around it. A larger clearance bakes it again.
  const clearance = page.getByLabel('Clearance', { exact: true });
  await clearance.focus();
  await page.waitForTimeout(50);
  await clearance.fill('0.5');
  await clearance.press('Enter');
  await expect(stale).toBeHidden();

  await add('Sprite text');
  await place('-8', '-8');
  await add('Sprite text');
  await place('8', '-8');
  await addPart(page, 'Path finder');
  await page.getByLabel('Chases', { exact: true }).fill('Text');
  await page.getByLabel('Chases', { exact: true }).press('Enter');
  // A wall that is moved after baking is seen when the game starts.
  await item(page, 'Wall').click();
  await place('0', '-3');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(page.locator('.console')).toContainText('Baked the navigation mesh of Navigation again, because walls have changed');
  await page.getByRole('button', { name: 'Ways' }).click();
  expect(await run(page, 'scene.find("Navigation").navmesh.findPath(8, -8, -8, -8).map(({ x, y }) => `${x} ${y}`).join()')).toBe('"8 -8,1 5.5,-1 5.5,-8 -8"');
  await run(page, 'scene.find("Text 2").agent.speed = 15');
  await expect(async () => expect(await run(page, '((from, to) => Math.hypot(from.x - to.x, from.y - to.y) < 0.2)(scene.find("Text 2").position, scene.find("Text").position)')).toBe('true')).toPass({ timeout: 20_000 });
});

test('the Pathfinding template shows a crowd, a guard and a gate', async ({ page }) => {
  await create(page, 'Pathfinding');
  await item(page, 'Ground').click();
  await expect(page.locator('.row', { hasText: /^Mesh/ })).toContainText('polygons');
  await expect(page.getByText('Walls have changed since it was baked')).toBeHidden();
  await page.screenshot({ path: 'test-results/pictures/editor-pathfinding.png' });
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Ways' }).click();
  const game = page.getByLabel('The running game', { exact: true });
  const { width, height } = (await game.boundingBox())!;
  await game.click({ position: { x: width * 0.8, y: height * 0.7 } });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/pictures/play-pathfinding.png' });
  const near = '((hero) => Math.hypot(hero.position.x - 12, hero.position.y - 4.5) < 0.5)(scene.find("Hero"))';
  await expect(async () => expect(await run(page, near)).toBe('true')).toPass({ timeout: 25_000 });
  await page.screenshot({ path: 'test-results/pictures/play-pathfinding-end.png' });
});

test('an animation is made in the scene and on the timeline, and the game plays it', async ({ page }) => {
  await create(page, 'Empty');
  const view = page.getByLabel('Scene view');
  await view.focus();
  await page.keyboard.press('Control+Shift+A');
  await pick(page, 'Sprite text');
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: 'Give Text a timeline' }).click();
  await page.keyboard.type('go');
  await page.keyboard.press('Enter');
  const [x, time] = [page.getByLabel('Position X').first(), page.getByLabel('Time', { exact: true })];
  const keys = page.locator('.lanes .key');
  const times = (): Promise<(string | null)[]> => keys.evaluateAll((all) => all.map((key) => key.getAttribute('aria-label')));
  await expect(x).toHaveValue('0.00 m');
  await page.getByRole('button', { name: 'Record' }).click();
  await time.click();
  await page.waitForTimeout(50);
  await time.fill('1');
  await time.press('Enter');
  // Moving it makes a track, with a key for how it was and one at the playhead.
  await view.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect(x).toHaveValue('4.00 m');
  expect(await times()).toEqual(['Key at 0 s', 'Key at 1 s']);
  await page.getByRole('button', { name: 'Record' }).click();
  // Between the keys, the scene shows it between the places.
  const ruler = page.getByRole('slider', { name: 'Playhead' });
  const [first, last] = [(await keys.nth(0).boundingBox())!, (await keys.nth(1).boundingBox())!];
  const middle = (first.x + last.x + first.width) / 2;
  await page.mouse.click(middle, (await ruler.boundingBox())!.y + 8);
  await expect(time).toHaveValue('0.5 s');
  await expect(x).toHaveValue('2.00 m');
  // The last key goes to 0.5 s, and back again.
  await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
  await page.mouse.down();
  await page.mouse.move(middle + 40, last.y + 5);
  await page.mouse.move(middle, last.y + 5);
  await page.mouse.up();
  expect(await times()).toEqual(['Key at 0 s', 'Key at 0.5 s']);
  await expect(x).toHaveValue('4.00 m');
  await page.keyboard.press('Control+z');
  expect(await times()).toEqual(['Key at 0 s', 'Key at 1 s']);
  // The mark beside a setting makes a key of it, and Delete takes out what is chosen.
  await page.getByRole('button', { name: /^Key for Opacity/i }).click();
  expect(await times()).toHaveLength(3);
  await keys.nth(2).click();
  await page.keyboard.press('Delete');
  expect(await times()).toHaveLength(2);
  await page.getByTitle('Add an event at the playhead').click();
  await page.getByText('Tell listeners').click();
  await expect(page.getByLabel('Event', { exact: true })).toHaveValue('step');
  await page.getByTitle('Play it here').click();
  await expect(time).toHaveValue('1 s');
  await expect(x).toHaveValue('4.00 m');
  // The document has the place where the node really is.
  await page.getByLabel('Starts with').selectOption('go');
  await page.getByRole('tab', { name: 'Console' }).click();
  await expect(x).toHaveValue('0.00 m');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(async () => expect(await run(page, 'scene.find("Text").position.x')).toBe('4')).toPass();
  expect(await run(page, 'scene.find("Text").timeline.names.join()')).toBe('"go"');
});

/** Where something in the user interface of the running game is in the page. */
async function onScreen(page: Page, element: string): Promise<readonly [number, number]> {
  const [x, y, across] = JSON.parse(JSON.parse(await run(page, `(({ x, y, width, height }) => JSON.stringify([x + width / 2, y + height / 2, Display.width]))(scene.find(${JSON.stringify(element)}).bounds)`)) as string) as [number, number, number];
  const box = (await page.locator('canvas:visible').first().boundingBox())!;
  return [box.x + (x * box.width) / across, box.y + (y * box.width) / across];
}

test('a menu is made of nodes of its own, which work in the game', async ({ page }) => {
  await create(page, 'Menu');
  await item(page, 'Slider').click();
  await expect(page.getByLabel('Width', { exact: true })).toHaveValue('220 px');
  await expect(page.getByLabel('Value', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Font size', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/pictures/editor-menu.png' });
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(await run(page, 'scene.find("Percent").text')).toBe('"100 %"');
  await page.mouse.click(...(await onScreen(page, 'Slider')));
  await expect(async () => expect(await run(page, 'scene.find("Percent").text')).toBe('"50 %"')).toPass();
  await page.mouse.click(...(await onScreen(page, 'Start')));
  await expect(async () => expect(await run(page, 'scene.name')).toBe('"Game"')).toPass();
  await page.mouse.click(...(await onScreen(page, 'Back')));
  await expect(async () => expect(await run(page, 'scene.name')).toBe('"Menu"')).toPass();
});

test('a button comes straight into the scene, with its own settings and a script that extends its class', async ({ page }) => {
  await create(page, 'Empty');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Control+Shift+A');
  await pick(page, 'Button');
  await expect(item(page, 'Button')).toHaveAttribute('aria-level', '2');
  await page.getByLabel('Text', { exact: true }).fill('Fight');
  await page.getByLabel('Text', { exact: true }).press('Enter');
  // What is for nodes in the world can't be added to it.
  await page.getByRole('button', { name: 'Add script or timeline' }).click();
  const list = page.locator('.palette');
  await expect(list.getByRole('option', { name: /Sprite|Body/ })).toHaveCount(0);
  await list.getByRole('option', { name: /^Script/ }).click();
  await list.getByRole('option', { name: /^New script/ }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('scripts/fight.ts');
  await page.keyboard.press('Enter');
  const code = page.locator('.cm-content');
  await expect(code).toContainText('class Fight extends Button {');
  await expect(code).toContainText('override onClick() {');
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await page.mouse.click(...(await onScreen(page, 'Button')));
  await expect(page.locator('.console .line').filter({ hasText: 'Clicked' })).toBeVisible();
});

test('a script in JavaScript is marked only where something is wrong, and a wrong name is put right with a click', async ({ page }) => {
  await create(page, 'Rhythm');
  await tab(page, 'Script');
  await page.locator('.panel .item').filter({ hasText: 'ring.js' }).click();
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  const code = page.locator('.cm-content');
  const write = async (...lines: readonly string[]): Promise<void> => {
    await code.focus();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText(`export default class Ring extends Node2D {\n  lane = 0;\n\n  onUpdate() {\n${lines.map((line) => `    ${line}\n`).join('')}  }\n}\n`);
  };
  const line = page.locator('.problems-list').locator('.row.error, .row.warn');
  await write("this.sprite.flipX = Input.down(['left', 'down', 'up', 'right'][this.lane]);", "if (Input.pressed('lefd')) this.lane += 1;", 'this.lnae.toFixed();');
  // First the error, then the warning.
  await expect(line).toHaveText([/^error.*'lnae' does not exist.* Did you mean 'lane'\?/, /^warn.*There is no 'lefd' here\. Did you mean 'left'\?/]);
  await expect(page.locator('.panel .item').filter({ hasText: 'ring.js' })).toHaveText('ring.js 1 error');
  // In the bar at the bottom, too.
  await expect(page.getByTitle('1 error, 1 warning')).toBeVisible();
  await page.screenshot({ path: 'test-results/pictures/editor-marks.png' });
  // That works while another script is open, too.
  await page.locator('.panel .item').filter({ hasText: 'pip.coffee' }).click();
  await expect(code).toContainText('class Pip');
  await line.last().getByRole('button', { name: 'Quick fix' }).click();
  await page.locator('.panel .item').filter({ hasText: 'ring.js' }).click();
  await expect(code).toContainText("Input.pressed('left')");
  await expect(line).toHaveText([/^error/]);
  // The same is offered where the mark is.
  await code.getByText('lnae', { exact: true }).hover();
  await page.locator('.cm-tooltip').getByRole('button', { name: "Change to 'lane'" }).click();
  await expect(page.getByText('No problems found.')).toBeVisible();
});

test('a project from before is updated when it is opened, and kept as it was beside it', async ({ page }) => {
  const text = (value: object | string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
  const old = await zip(new Map(Object.entries({
    'project.triangle': text({ format: 1, name: 'Old one', version: '1.0', startScene: 'main.scene', display: { width: 1280, height: 720 }, rendering: { renderer: 'webgl2' } }),
    'main.scene': text({
      format: 1, name: 'Main',
      nodes: [
        { name: 'MainCamera', camera: {} },
        { name: 'Count', ui: { kind: 'label', text: '0', offset: [20, 100], fontSize: 40 } },
        { name: 'More', ui: { kind: 'button', text: 'More', offset: [20, 20], size: [200, 60] }, script: { file: 'scripts/more.ts' } },
      ],
    }),
    'scripts/more.ts': text("import { Node2D } from 'incline';\n\nexport default class More extends Node2D {\n  count = 0;\n\n  override onReady() {\n    this.ui.onClick(() => {\n      this.scene.find('Count')!.ui.text = String((this.count += 1));\n    });\n  }\n}\n"),
  })));
  await page.goto(address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles({ name: 'old.zip', mimeType: 'application/zip', buffer: Buffer.from(old) });
  await expect(page.getByText('This project was updated')).toBeVisible();
  await item(page, 'More').click();
  await expect(page.getByLabel('Width', { exact: true })).toHaveValue('200 px');
  await page.screenshot({ path: 'test-results/pictures/editor-updated.png' });
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await page.mouse.click(...(await onScreen(page, 'More')));
  await expect(async () => expect(await run(page, 'scene.find("Count").text')).toBe('"1"')).toPass();
  await page.locator('.top').getByRole('button', { name: 'Stop' }).click();
  // The script editor knows what `find('Count')` is.
  await tab(page, 'Script');
  await expect(page.locator('.cm-content')).toContainText('extends Button');
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  await page.getByTitle('All projects').click();
  await expect(page.getByText('Old one (before the update)')).toBeVisible();
});

test('the hand of a character is dragged in the scene, and its arm follows', async ({ page }) => {
  await create(page, 'Little Buddy');
  await item(page, 'Buddy').click();
  await expect(page.getByLabel('Draw as one')).toBeChecked();
  await expect(page.getByLabel('Fade', { exact: true })).toHaveValue('0.25 s');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('n');
  // There is a character already, so it can be posed at once.
  await expect(page.getByRole('button', { name: '3 Pose', exact: true })).toHaveClass(/on/);
  // The middle of the room is in the middle of the view.
  const scale = 32 * (Number.parseInt(await page.getByRole('button', { name: /^\d+%$/ }).innerText()) / 100);
  await drag(page, [-1.15 * scale, 8.55 * scale], [-2.1 * scale, 7 * scale]);
  await page.screenshot({ path: 'test-results/pictures/editor-pose.png' });
  const rotation = page.getByLabel('Rotation', { exact: true });
  const angles = async (): Promise<number[]> => {
    const list = [];
    for (const name of ['ArmL', 'HandL', 'ArmR']) {
      await item(page, name).click();
      await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name);
      list.push(Number.parseFloat(await rotation.inputValue()));
    }
    return list;
  };
  const [arm, hand, other] = await angles();
  expect(Math.abs(arm!)).toBeGreaterThan(20);
  expect(Math.abs(hand!)).toBeGreaterThan(5);
  expect(other).toBe(0);
  await page.keyboard.press('Control+z');
  expect(await angles()).toEqual([0, 0, 0]);
});

test('parts are attached as they are at rest, also while an animation is open', async ({ page }) => {
  await create(page, 'Little Buddy');
  await item(page, 'Buddy').click();
  await page.getByRole('button', { name: 'wave', exact: true }).click();
  await page.getByRole('button', { name: 'Open the timeline' }).click();
  const [x, y, rotation, holder] = ['Position X', 'Position Y (down)', 'Rotation', 'Attached to'].map((name) => page.getByLabel(name, { exact: true })) as [Locator, Locator, Locator, Locator];
  await item(page, 'HandR').click();
  const rest = [await x.inputValue(), await y.inputValue()];
  const { x: left, y: top } = (await page.locator('.lanes').boundingBox())!;
  await page.mouse.click(left + 190 + 120, top + 8);
  await expect(rotation).not.toHaveValue('0°');
  await holder.click();
  await pick(page, 'Orb');
  await expect(holder).toHaveText('Orb');
  await holder.click();
  await pick(page, 'ArmR');
  await expect(holder).toHaveText('ArmR');
  // Its animation still finds it, and the pose isn't in the file.
  await expect(rotation).not.toHaveValue('0°');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('n');
  await page.getByRole('button', { name: '1 Attach', exact: true }).click();
  await expect(page.getByText('At rest, without the animation')).toBeVisible();
  await expect(rotation).toHaveValue('0°');
  expect([await x.inputValue(), await y.inputValue()]).toEqual(rest);
});

test('loose pictures become a character by dragging one onto the other, and come apart again', async ({ page }) => {
  const text = (value: object): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(value));
  const picture = (color: readonly number[]): Uint8Array<ArrayBuffer> => new Uint8Array(image('aa\naa', { a: color }));
  const part = (name: string, position: readonly number[], size: readonly number[], more: object = {}): object => ({ name, position, sprite: { texture: `${name.replace(/[LR]$/, '').toLowerCase()}.png`, size }, ...more });
  const parts = await zip(new Map<string, Uint8Array<ArrayBuffer>>([
    ['project.triangle', text({ format: 1, name: 'Parts', version: '1.0', startScene: 'main.scene', display: { width: 1280, height: 720 }, rendering: { renderer: 'webgl2' } })],
    ['main.scene', text({ format: 1, name: 'Main', nodes: [
      { name: 'MainCamera', camera: {} },
      // The hand comes first, so it is behind the arm.
      part('Hand', [-1.8, 1.4], [0.8, 0.8]), part('Body', [0, 0], [3, 4]), part('Arm', [-1.6, 0], [0.6, 2.4]), part('Box', [5, 0], [1, 1]),
    ] })],
    ['hand.png', picture([90, 200, 255, 255])], ['body.png', picture([60, 120, 220, 255])], ['arm.png', picture([240, 170, 60, 255])], ['box.png', picture([150, 150, 150, 255])],
  ]));
  await page.goto(address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles({ name: 'parts.zip', mimeType: 'application/zip', buffer: Buffer.from(parts) });
  await item(page, 'Body').click();
  await page.getByLabel('Scene view').focus();
  const zoom = page.getByRole('button', { name: /^\d+%$/ });
  await expect(zoom).not.toHaveText('100%');
  const before = await zoom.innerText();
  await page.keyboard.press('f');
  await expect(zoom).not.toHaveText(before);
  const scale = 32 * (Number.parseInt(await zoom.innerText()) / 100);
  const move = (from: readonly [number, number], to: readonly [number, number]): Promise<void> => drag(page, [from[0] * scale, from[1] * scale], [to[0] * scale, to[1] * scale]);
  const step = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const place = async (): Promise<number[]> => { const list = []; for (const name of ['Position X', 'Position Y (down)']) list.push(Number.parseFloat(await field(name).inputValue())); return list; };

  // Attach. Without a character, the tool starts with that.
  await page.keyboard.press('n');
  await expect(step('1 Attach')).toHaveClass(/on/);
  await expect(page.getByText('Drag a part, such as a hand, onto the arm that it hangs on.')).toBeVisible();
  await page.screenshot({ path: 'test-results/pictures/editor-bones-loose.png' });
  await move([-2, 1.6], [-1.7, 0.5]);
  await expect(field('Name')).toHaveValue('Hand');
  await expect(field('Attached to')).toHaveText('Arm');
  // It stays behind the arm.
  await expect(field('Draw order')).toHaveValue('-1');
  await move([-1.7, 0], [0.5, 0.5]);
  await expect(field('Name')).toHaveValue('Arm');
  await expect(field('Attached to')).toHaveText('Body');
  await page.screenshot({ path: 'test-results/pictures/editor-bones-attached.png' });
  // The arm turns at the shoulder now, and its picture is where it was.
  const [x, y] = await place();
  expect(x).toBeCloseTo(-1.6, 0);
  expect(y).toBeLessThan(-0.7);
  await item(page, 'Body').click();
  await expect(page.getByLabel('Draw as one')).toBeChecked();
  await expect(field('Attached to')).toHaveText('nothing');

  // Joint. The picture stays.
  await step('2 Joint').click();
  await move([x!, y!], [-1.45, -1]);
  await expect(field('Name')).toHaveValue('Arm');
  for (const [index, value] of (await place()).entries()) expect(value).toBeCloseTo([-1.45, -1][index]!, 2);
  const anchor = async (): Promise<number[]> => { const list = []; for (const name of ['Anchor X', 'Anchor Y']) list.push(Number.parseFloat(await field(name).inputValue())); return list; };
  const [across, down] = await anchor();
  expect(across).toBeCloseTo((-1.45 + 1.9) / 0.6, 1);
  expect(down).toBeCloseTo((-1 + 1.2) / 2.4, 1);

  // Pose. The arm turns as the hand is dragged.
  await step('3 Pose').click();
  await move([-2, 1.6], [-3.4, -0.6]);
  await page.screenshot({ path: 'test-results/pictures/editor-bones-posed.png' });
  await item(page, 'Arm').click();
  await expect(field('Name')).toHaveValue('Arm');
  expect(Number.parseFloat(await field('Rotation').inputValue())).toBeGreaterThan(20);
  await page.keyboard.press('Control+z');
  await expect(field('Rotation')).toHaveValue('0°');

  // It comes off again where nothing is, and goes back with the list in the inspector.
  await step('1 Attach').click();
  const { x: left, y: top, width, height } = (await page.getByLabel('Scene view').boundingBox())!;
  await page.mouse.move(left + width / 2 - 1.7 * scale, top + height / 2 + 0.2 * scale);
  await page.mouse.down();
  await page.mouse.move(left + width / 2 - 4 * scale, top + height / 2 + 1.5 * scale, { steps: 3 });
  await page.screenshot({ path: 'test-results/pictures/editor-bones-off.png' });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(field('Attached to')).toHaveText('Body');
  await move([-1.7, 0.2], [-4, 1.5]);
  await expect(field('Attached to')).toHaveText('nothing');
  await expect(item(page, 'Hand')).toBeVisible();
  await field('Attached to').click();
  await pick(page, 'Body');
  await expect(field('Attached to')).toHaveText('Body');
  for (const [index, value] of (await place()).entries()) expect(value).toBeCloseTo([-1.45, -1][index]!, 2);

  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  // The hand turns where its picture and that of the arm overlap.
  expect(JSON.parse(await run(page, '(({ x, y }) => JSON.stringify([x, y].map((each) => Math.round(each * 100) / 100)))(scene.find("Body/Arm/Hand").worldPosition)'))).toBe('[-1.65,1.1]');
});

test('Little Buddy is picked up and thrown in the game, and gets up again', async ({ page }) => {
  // It takes up to 7 s of the game's time, which goes by more slowly while other tests keep the computer busy.
  test.setTimeout(60_000);
  await create(page, 'Little Buddy');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  const buddy = 'scene.find("Buddy")';
  const number = async (line: string): Promise<number> => Number(await run(page, line));
  const isLimp = (): Promise<string> => run(page, `${buddy}.find("ArmL").body.enabled`);
  expect(await isLimp()).toBe('false');
  // He stays where he is until the mouse is there.
  await run(page, `${buddy}.speed = 0`);
  const { x, y, width, height } = (await page.locator('canvas:visible').first().boundingBox())!;
  const at = (to: number, down: number) => [x + width / 2 + (to * width) / 40, y + height / 2 + (down * width) / 40] as const;
  await page.mouse.move(...at(await number(`${buddy}.position.x`), await number(`${buddy}.position.y`)));
  await page.mouse.down();
  await page.mouse.move(...at(0, -2), { steps: 10 });
  await expect(async () => expect(await number(`${buddy}.position.y`)).toBeCloseTo(-2, 0)).toPass();
  expect(await isLimp()).toBe('true');
  await page.mouse.move(...at(12, -4), { steps: 5 });
  await page.screenshot({ path: 'test-results/pictures/editor-buddy.png' });
  await page.mouse.up();
  await expect(async () => {
    expect(await isLimp()).toBe('false');
    expect(await number(`${buddy}.rotation`)).toBeCloseTo(0, 2);
    // On the floor he stands at 7.1. How far he flies depends on the frames, so it can also be the shelf or a crate.
    expect(await number(`${buddy}.position.y`)).toBeLessThan(7.2);
  }).toPass({ timeout: 40_000 });
  const place = await number(`${buddy}.position.x`);
  expect(Math.abs(place)).toBeLessThan(18.5);
});

/** Drops files onto a part of the page, as if they came from the desktop. */
async function drop(target: Locator, files: Readonly<Record<string, Uint8Array>>): Promise<void> {
  const data = await target.page().evaluateHandle((all) => {
    const transfer = new DataTransfer();
    for (const [name, bytes] of all) transfer.items.add(new File([new Uint8Array(bytes)], name));
    return transfer;
  }, Object.entries(files).map(([name, bytes]) => [name, [...bytes]] as const));
  await target.dispatchEvent('drop', { dataTransfer: data });
}

/** A file of Aseprite with two pictures of 32 by 32 pixels in these colors, and a tag for each of them. */
function twoColors(...colors: readonly (readonly [number, number, number])[]): Uint8Array {
  const file = new AsepriteFile(32, 32, 'rgba');
  const layer = file.addLayer('Body');
  colors.forEach((color, frame) => {
    file.addFrame(100);
    file.setCel(layer, frame, createPixels(Array.from({ length: 32 * 32 }, () => [...color, 255]).flat(), 32, 32, 'rgba'));
    file.addTag(['idle', 'walk'][frame]!, frame, frame);
  });
  return file.write();
}

test('a file of Aseprite becomes an animated sprite, and can be imported again', async ({ page }) => {
  await create(page, 'Empty');
  await drop(page.getByLabel('Scene view'), { 'red hero.aseprite': twoColors([255, 0, 0], [0, 255, 0]) });
  await expect(page.getByText('Imported red hero.aseprite')).toBeVisible();
  await expect(item(page, 'RedHero')).toBeVisible();
  await expect(page.getByLabel('Starts with')).toHaveValue('idle');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, 'scene.find("RedHero").animator.names.join()')).toBe('"idle,walk"');
  expect(await run(page, 'scene.find("RedHero").sprite.width')).toBe('1');
  await page.keyboard.press('F5');
  // The second time, it asks first.
  await page.getByRole('tab', { name: 'Assets' }).last().click();
  await drop(page.getByRole('listbox', { name: 'Files' }), { 'red hero.aseprite': twoColors([0, 0, 255], [0, 255, 0]) });
  await page.locator('.toast', { hasText: 'Imported red hero.aseprite' }).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Import' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('Imported red hero.aseprite')).toBeVisible();
});

/** Two rows of four people, each 32 by 32 pixels, with some space around them. The second row has another color. */
function people(): Uint8Array {
  const [wide, high] = [128, 64];
  const pixels = new Uint8Array(wide * high * 4);
  for (let frame = 0; frame < 8; frame++) for (let y = 4; y < 30; y++) for (let x = 8 + (frame % 4); x < 22 + (frame % 4); x++) pixels.set(frame < 4 ? [80, 200, 240, 255] : [255, 180, 40, 255], ((Math.floor(frame / 4) * 32 + y) * wide + (frame % 4) * 32 + x) * 4);
  return PNG(wide, high, [...pixels]);
}

/** Opens the Assets sheet at that image, which a node called Hero shows. */
async function openPeople(page: Page): Promise<void> {
  await create(page, 'Empty');
  await drop(page.getByLabel('Scene view'), { 'hero.png': people() });
  await expect(item(page, 'Hero')).toBeVisible();
  await openAsset(page, 'sprites/hero.png');
  await expect(page.locator('.slicing')).toContainText('hero.png128 × 64');
}

/** Goes to the folder of a file in the Assets sheet, and chooses the file. */
async function openAsset(page: Page, path: string): Promise<void> {
  await tab(page, 'Assets');
  await page.getByRole('navigation', { name: 'Folder' }).getByText('Project', { exact: true }).click();
  for (const folder of path.split('/').slice(0, -1)) await page.getByRole('option', { name: `Folder ${folder}` }).click();
  await page.getByRole('option', { name: path.split('/').at(-1)!, exact: true }).click();
}

/** Drags on the image, from one of its pixels to another or to somewhere else on the page. */
async function dragPixels(page: Page, from: readonly [number, number], to: readonly [number, number] | Locator, button: 'left' | 'right' = 'left'): Promise<void> {
  const { x, y, width } = (await page.getByRole('img', { name: /^(Cuts|Parts) of the image$/ }).boundingBox())!;
  const at = ([left, top]: readonly [number, number]) => [x + (left * width) / 128, y + (top * width) / 128] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down({ button });
  if (!(to instanceof Array)) {
    const box = (await to.boundingBox())!;
    await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2, { steps: 5 });
  } else if (from !== to) await page.mouse.move(...at(to), { steps: 5 });
  await page.mouse.up({ button });
}
const clickPixel = (page: Page, at: readonly [number, number], button: 'left' | 'right' = 'left') => dragPixels(page, at, at, button);

test('an image is sliced into frames by a guess, and then each cut can be dragged', async ({ page }) => {
  await openPeople(page);
  await expect(page.getByText('8 frames of 32 × 32 pixels')).toBeVisible();
  await page.getByRole('button', { name: 'Slice into 8 frames' }).click();
  const width = page.getByLabel('Cell width');
  await expect(width).toHaveValue('32');
  // The third cut from the left at 120 makes each frame 40 wide, and the rest is left over.
  await dragPixels(page, [96, 20], [120, 20]);
  await expect(width).toHaveValue('40');
  await expect(page.locator('.status')).toContainText('6 frames, 8 px on the right left over');
  await page.keyboard.press('Control+z');
  await expect(width).toHaveValue('32');

  await page.getByRole('button', { name: 'Manual' }).click();
  const parts = page.locator('.cut-part');
  const size = (name: string) => parts.and(page.locator(`[data-part="${name}"]`)).evaluate((part) => `${part.getAttribute('width')}×${part.getAttribute('height')}`);
  await expect(parts).toHaveCount(8);
  await dragPixels(page, [32, 16], [37, 16]);
  expect(await size('part 1')).toBe('37×32');
  expect(await size('part 2')).toBe('27×32');
  expect(await size('part 5')).toBe('32×32');
  // A part is cut in two, and goes with the Delete key. The node in the scene stays.
  await clickPixel(page, [80, 16], 'right');
  await page.getByRole('menuitem', { name: 'Cut here into left and right' }).click();
  expect(await size('part 3')).toBe('16×32');
  expect(await size('part 9')).toBe('16×32');
  await clickPixel(page, [88, 16]);
  await page.keyboard.press('Delete');
  await expect(parts).toHaveCount(8);
  await page.keyboard.press('Delete');
  await expect(parts).toHaveCount(8);
  // A new one by dragging where none is.
  await dragPixels(page, [84, 2], [94, 30]);
  expect(await size('part 9')).toBe('10×28');
  // It is chosen, so its place and its name can be typed.
  const rect = page.getByLabel('Frame rect');
  await expect(rect).toHaveValue('84, 2, 10, 28');
  await rect.fill('84, 4, 8, 20');
  await rect.press('Enter');
  expect(await size('part 9')).toBe('8×20');
  await page.getByLabel('Frame name').fill('hand');
  await page.getByLabel('Frame name').press('Enter');
  expect(await size('hand')).toBe('8×20');

  await page.getByRole('button', { name: 'Auto' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Find them' }).click();
  await expect(parts).toHaveCount(8);
  expect(await size('part 8')).toBe('14×26');
  await tab(page, 'Scene');
  await expect(item(page, 'Hero')).toBeVisible();
});

test('frames are chosen, moved, copied, given a length and deleted, also the only one', async ({ page }) => {
  await openPeople(page);
  await page.getByRole('button', { name: 'Slice into 8 frames' }).click();
  await page.getByRole('button', { name: 'Animation', exact: true }).click();
  await page.getByRole('menuitem', { name: 'With row 1 (4 frames)' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('walk');
  await page.keyboard.press('Enter');
  const frames = page.getByRole('listbox', { name: 'Frames' }).getByRole('option');
  await expect(frames).toHaveCount(4);
  const walk = page.getByRole('option', { name: 'walk' });
  await expect(walk).toContainText('4 f');
  // A double click on the image adds one. Several that are chosen are dragged to their place.
  const first = (await page.getByRole('img', { name: 'Cuts of the image' }).boundingBox())!;
  await page.mouse.dblclick(first.x + (16 * first.width) / 128, first.y + (48 * first.width) / 128);
  await expect(frames).toHaveCount(5);
  const frame = (index: number) => page.getByRole('option', { name: `Frame ${index}`, exact: true });
  await clickPixel(page, [48, 48]);
  await page.keyboard.down('Shift');
  await clickPixel(page, [112, 48]);
  await page.keyboard.up('Shift');
  await expect(page.locator('.cut-chosen')).toHaveCount(3);
  await dragPixels(page, [80, 48], frame(4));
  await expect(frames).toHaveCount(8);
  await expect(frame(7)).toContainText('7');

  await frame(5).click();
  await frame(7).click({ modifiers: ['Shift'] });
  await expect(page.locator('.frame[aria-selected=true]')).toHaveCount(3);
  await page.keyboard.press('Delete');
  await expect(frames).toHaveCount(5);
  await page.keyboard.press('Control+z');
  await expect(frames).toHaveCount(8);
  await page.keyboard.press('Control+Shift+z');
  await expect(frames).toHaveCount(5);

  // Its edge makes it longer, and a number says it exactly.
  await frame(4).click();
  const box = (await frame(4).boundingBox())!;
  await page.mouse.move(box.x + box.width, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 92, box.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect(frame(4)).toContainText('200ms');
  await expect(frame(0)).toContainText('100ms');
  await frame(4).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'How long it shows…' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('500');
  await page.keyboard.press('Enter');
  await expect(frame(4)).toContainText('500ms');
  // Its length goes along when it is dragged to the start.
  await frame(4).dragTo(frame(0), { sourcePosition: { x: 40, y: 40 }, targetPosition: { x: 4, y: 30 } });
  await expect(frame(0)).toContainText('500ms');
  await expect(frame(4)).toContainText('100ms');
  await expect(frame(0)).toHaveAttribute('aria-selected', 'true');
  // Twice as fast is twice as fast for all of them.
  const speed = page.getByLabel('Frames per second');
  await speed.click();
  await page.waitForTimeout(50);
  await speed.fill('20');
  await speed.press('Enter');
  await expect(frame(0)).toContainText('250ms');

  await frame(0).click({ position: { x: 20, y: 40 } });
  await page.keyboard.press('Control+c');
  await frame(4).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Paste behind/ }).click();
  await expect(frames).toHaveCount(6);
  await expect(frame(5)).toContainText('250ms');
  await frame(5).click({ position: { x: 20, y: 40 } });
  await page.keyboard.press('Control+d');
  await expect(frames).toHaveCount(7);

  // What happens at a frame is below it.
  await frame(2).click({ position: { x: 20, y: 40 } });
  const at = (await frame(2).boundingBox())!;
  const events = page.getByRole('group', { name: 'Events' });
  await events.click({ button: 'right', position: { x: at.x + 30 - (await events.boundingBox())!.x, y: 8 } });
  await page.getByRole('menuitem', { name: 'Call a method of the script…' }).click();
  await page.keyboard.press('Enter');
  const call = events.getByRole('button', { name: 'call onStep()' });
  expect(Math.abs((await call.boundingBox())!.x - at.x)).toBeLessThan(12);
  await call.focus();
  await page.keyboard.press('Delete');
  await expect(call).toHaveCount(0);

  // The selected sprite starts with its first animation.
  await tab(page, 'Scene');
  await item(page, 'Hero').click();
  const starts = page.getByLabel('Starts with');
  await expect(starts).toHaveValue('walk');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, 'scene.find("Hero").animator.names.join()')).toBe('"walk"');
  expect(await run(page, '(scene.find("Hero").animator.pause(), scene.find("Hero").animator.frame = 5, scene.find("Hero").sprite.frame.y)')).toBe('32');
  await page.keyboard.press('Shift+F5');

  // Without any frame there is no animation, so it asks.
  await page.getByRole('tab', { name: 'Animation' }).click();
  await frame(1).click();
  await page.keyboard.press('Control+a');
  await frame(0).click({ modifiers: ['Control'], position: { x: 20, y: 40 } });
  await page.keyboard.press('Delete');
  await expect(frames).toHaveCount(1);
  await frame(0).click({ position: { x: 20, y: 40 } });
  await page.keyboard.press('Delete');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('This will delete the animation.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(frames).toHaveCount(1);
  await frame(0).click({ position: { x: 20, y: 40 } });
  await page.keyboard.press('Delete');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('No animations.')).toBeVisible();
  // The game could not start with it any more.
  await expect(starts).toHaveValue('');
  // Both come back in one step.
  await page.keyboard.press('Control+z');
  await expect(frames).toHaveCount(1);
  await expect(starts).toHaveValue('walk');
});

test('the preview plays, steps, and shows the frame before faintly', async ({ page }) => {
  await openPeople(page);
  await page.getByRole('button', { name: 'Slice into 8 frames' }).click();
  // Sharp pixels have no opacities in between.
  await page.getByLabel('Filter').selectOption('Nearest (pixel art)');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  // The first frames that are dragged below make an animation.
  await clickPixel(page, [16, 10]);
  await page.keyboard.down('Shift');
  await clickPixel(page, [112, 10]);
  await page.keyboard.up('Shift');
  await dragPixels(page, [48, 10], page.locator('.film'));
  await page.getByRole('dialog').getByRole('textbox').press('Enter');
  const preview = page.getByRole('img', { name: 'Preview of idle' });
  const now = page.locator('.preview');
  /** The different opacities in the picture, and where it starts from the left. */
  const look = () => preview.evaluate((canvas: HTMLCanvasElement) => {
    const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const alphas = new Set<number>();
    let left = Infinity;
    for (let index = 3; index < data.length; index += 4) { alphas.add(data[index]!); if (data[index] === 255) left = Math.min(left, ((index - 3) / 4) % width); }
    return { alphas: [...alphas].sort((a, b) => a - b), left };
  });
  const first = (await now.getAttribute('title'))!;
  await expect(now).not.toHaveAttribute('title', first);
  await page.getByRole('option', { name: 'Frame 0' }).click();
  await expect(now).toHaveAttribute('title', 'Frame 0');
  const { alphas, left } = await look();
  expect(alphas).toEqual([0, 255]);
  await page.keyboard.press('ArrowRight');
  await expect(now).toHaveAttribute('title', 'Frame 1');
  // So do the buttons beside "Play", and they go around at the ends.
  await page.getByTitle('The frame before (←)').click();
  await expect(now).toHaveAttribute('title', 'Frame 0');
  await page.getByTitle('The frame before (←)').click();
  await expect(page.getByRole('option', { name: 'Frame 0' })).toHaveAttribute('aria-selected', 'false');
  await page.getByTitle('The next frame (→)').click();
  await page.getByTitle('The next frame (→)').click();
  await expect(page.getByRole('option', { name: 'Frame 1' })).toHaveAttribute('aria-selected', 'true');
  await expect(now).toHaveAttribute('title', 'Frame 1');
  // Each frame is a pixel further to the right, as large as the preview shows it.
  await expect(async () => expect((await look()).left).toBeGreaterThan(left + 1)).toPass();
  await page.getByRole('button', { name: /^Onion skin/ }).click();
  await expect(async () => expect((await look()).alphas).toHaveLength(3)).toPass();
  await page.getByRole('option', { name: 'Frame 0' }).click();
  await expect(now).toHaveAttribute('title', 'Frame 0');
  await page.keyboard.press(' ');
  await expect(now).not.toHaveAttribute('title', 'Frame 0');
  // The tab below the scene has the same animation, and leads back to more room.
  await tab(page, 'Scene');
  await item(page, 'Hero').click();
  await page.getByRole('tab', { name: 'Animation' }).click();
  await expect(preview).toBeVisible();
  await expect(page.getByRole('listbox', { name: 'Animations' }).getByRole('option', { name: 'idle' })).toContainText('4 f');
  await page.getByRole('button', { name: 'Larger' }).click();
  await expect(page.getByText('Import settings')).toBeVisible();
  await expect(page.getByRole('listbox', { name: 'Animations' }).getByRole('option', { name: 'idle' })).toContainText('4 f');
});

test('the import settings of an image say how the game draws and holds it, and wait for Apply', async ({ page }) => {
  await openPeople(page);
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toBeDisabled();
  // Until then, it is as in the settings of the project.
  await expect(page.getByLabel('Filter')).toHaveValue('linear');
  await page.getByLabel('Filter').selectOption('Nearest (pixel art)');
  await page.getByRole('button', { name: 'Revert' }).click();
  await expect(page.getByLabel('Filter')).toHaveValue('linear');
  await expect(apply).toBeDisabled();
  await page.getByLabel('Filter').selectOption('Nearest (pixel art)');
  await page.getByLabel('Pivot').selectOption('Bottom center');
  await apply.click();
  await expect(page.locator('.status')).toContainText('hero.png reimported');
  await expect(apply).toBeDisabled();

  // The link leads to the sprite, whose inspector shows the new anchor without having one of its own.
  await page.getByRole('link', { name: 'Hero › Sprite' }).or(page.locator('a', { hasText: 'Hero › Sprite' })).first().click();
  await expect(page.getByLabel('Anchor Y')).toHaveValue('1');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, '[scene.find("Hero").sprite.anchor.x, scene.find("Hero").sprite.anchor.y].join()')).toBe('"0.5,1"');
  await page.keyboard.press('Shift+F5');

  // A sheet of letters becomes a font that a text can use, and a sheet of tiles a tileset.
  await openAsset(page, 'sprites/hero.png');
  await page.getByRole('button', { name: 'Slice into 8 frames' }).click();
  await page.getByLabel('Asset type').selectOption('Bitmap font');
  await page.getByLabel('Letters in the image').fill('ABCDEFGH');
  await page.getByLabel('Letters in the image').press('Enter');
  await apply.click();
  await expect(page.getByRole('option', { name: 'hero.fnt' })).toBeVisible();
  await expect(page.getByLabel('Asset type')).toHaveValue('font');
  await page.getByLabel('Asset type').selectOption('Tileset');
  await apply.click();
  await expect(page.locator('.row', { hasText: 'hero.tileset' })).toBeVisible();
  await expect(page.getByLabel('Cell width')).toHaveValue('32');
  await expect(page.getByRole('button', { name: 'Manual' })).toBeDisabled();
});

test('levels of LDtk become a scene that can be played, and keep what is added when they come again', async ({ page }) => {
  await create(page, 'Empty');
  const ldtk = (project: object) => new TextEncoder().encode(JSON.stringify(project));
  await drop(page.getByLabel('Scene view'), { 'cave.ldtk': ldtk(sample()) });
  // The image isn't there, so it asks for it.
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('art/cave.png');
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose files…' }).click();
  await (await chooser).setFiles({ name: 'cave.png', mimeType: 'image/png', buffer: Buffer.from(await samplePicture()) });
  await expect(dialog.getByLabel('Walls: stone')).toHaveValue('solid');
  await dialog.getByLabel('Walls: ledge').selectOption('One-way platform');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported cave.ldtk')).toBeVisible();
  // The new scene is open, with both levels.
  await expect(item(page, 'Start')).toBeVisible();
  await expect(item(page, 'Next')).toBeVisible();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  const walls = 'scene.find("Start/Walls").tilemap';
  expect(await run(page, `[${walls}.get(0, 3).solid, ${walls}.get(1, 1).oneWay, ${walls}.get(0, 3).properties.name].join()`)).toBe('"true,true,stone"');
  expect(await run(page, 'scene.physics.raycast(2, 0.5, 0, 2)?.other.name')).toBe('"Walls"');
  expect(await run(page, 'scene.find(scene.find("Lift").properties.next).parent.parent.name')).toBe('"Next"');
  await page.locator('.top').getByRole('button', { name: 'Stop' }).click();
  // A node of one's own, and then the file again with a level elsewhere. The image is known now.
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+A');
  await pick(page, 'Sprite text');
  const again = sample();
  again.levels[1]!.worldX = 256;
  await drop(page.getByLabel('Scene view'), { 'cave.ldtk': ldtk(again) });
  await expect(dialog).toContainText('Import cave.ldtk again?');
  await expect(dialog.getByLabel('Walls: ledge')).toHaveValue('oneWay');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported cave.ldtk')).toHaveCount(2);
  await expect(item(page, 'Text')).toBeVisible();
  await item(page, 'Next').click();
  await expect(page.getByLabel('Position X').first()).toHaveValue('8.00 m');
});

test('values of a node are changed in the inspector, and scripts read them', async ({ page }) => {
  await create(page, 'Empty');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Control+Shift+A');
  await pick(page, 'Sprite text');
  const add = async (kind: string, name: string): Promise<void> => {
    await page.getByRole('menuitem', { name: `Add a ${kind}…` }).click();
    await page.getByRole('dialog').getByLabel('Name in scripts').fill(name);
    await page.keyboard.press('Enter');
  };
  await page.getByRole('button', { name: 'Add component' }).click();
  await pick(page, 'Value: number');
  await page.getByRole('dialog').getByLabel('Name in scripts').fill('speed');
  await page.keyboard.press('Enter');
  const speed = page.getByLabel('speed', { exact: true });
  await speed.focus();
  await expect(speed).toBeFocused();
  await speed.press('Control+a');
  await page.keyboard.type('4');
  await page.keyboard.press('Enter');
  await page.getByTitle('More about Values').click();
  await add('text', 'loot');
  await page.getByLabel('loot', { exact: true }).fill('key');
  await page.keyboard.press('Enter');
  await page.getByTitle('More about Values').click();
  await add('yes or no', 'gone');
  await page.getByTitle('Take gone out').click();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, 'JSON.stringify(scene.find("Text").properties)')).toBe(JSON.stringify(JSON.stringify({ speed: 4, loot: 'key' })));
});

test('a normal map and the height of a light are set in the inspector, and the light uses them', async ({ page }) => {
  await create(page, 'Lights');
  await item(page, 'Lamp').click();
  const height = page.getByLabel('Height', { exact: true });
  await expect(height).toHaveValue('2 m');
  await height.focus();
  await expect(height).toHaveValue('2');
  await height.fill('3');
  await height.press('Enter');
  await expect(height).toHaveValue('3 m');
  /** The brightness of the scene to the left and to the right of the middle of the stone. */
  const sides = async (): Promise<number[]> => {
    const { width, height } = (await page.getByLabel('Scene view').boundingBox())!;
    // While the stone is selected, its handles are in the middle of it.
    await item(page, 'Lamp').click();
    const picture = await page.getByLabel('Scene view').screenshot();
    await item(page, 'Stone').click();
    return page.evaluate(async ({ png, width, height }) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(png)]));
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      return [-20, 20].map((x) => context.getImageData((width / 2 + x) * (bitmap.width / width), height / 2, 1, 1).data[0]!);
    }, { png: [...picture], width, height });
  };
  await item(page, 'Stone').click();
  const map = page.getByRole('button', { name: 'Normal map', exact: true });
  await expect(map).toContainText('stone_n.png');
  // The lamp is on the left.
  await expect(async () => { const [left, right] = await sides(); expect(left).toBeGreaterThan(right! + 20); }).toPass();
  await page.locator('.row', { has: map }).getByTitle('Take it out').click();
  await expect(map).toContainText('choose');
  await expect(async () => { const [left, right] = await sides(); expect(left).toBeLessThan(right! + 20); }).toPass();
  await map.click();
  await pick(page, 'stone_n');
  await expect(map).toContainText('stone_n.png');
  await expect(page.locator('.status').getByText(/^Saved/)).toBeVisible();
  await tab(page, 'Script');
  await page.locator('.item', { hasText: 'lamp.coffee' }).click();
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  await tab(page, 'Scene');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, 'scene.find("Lamp").light.height')).toBe('3');
  expect(await run(page, 'scene.find("Stone").sprite.normalMap.width')).toBe('128');
});

const addPart = async (page: Page, words: string): Promise<void> => {
  await page.getByRole('button', { name: 'Add component' }).click();
  await pick(page, words);
};
/** Plays the "Lights" template until its ball lies on the floor of the tiles, which is at 7 m. The ball is 4 m wide. */
async function expectBallOnTiles(page: Page): Promise<void> {
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  const still = '[scene.find("Stone").position.y, scene.find("Stone").body.velocity.y].map((each) => Math.abs(each).toFixed(1)).join(" ")';
  await expect(async () => expect(await run(page, still)).toMatch(/5\.[01] 0\.0/)).toPass({ timeout: 15_000 });
  expect(await run(page, 'scene.find("Plates").body.shapes.length')).toBe('1');
}

test('a light with shadows says that nothing blocks it, and gives an occluder to what could', async ({ page }) => {
  await create(page, 'Lights');
  const note = page.getByText('Nothing casts a shadow in this light yet.');
  await item(page, 'Lamp').click();
  await expect(page.locator('.row', { hasText: 'Shadows' }).getByRole('checkbox')).toBeChecked();
  await expect(note).toBeHidden();
  for (const [name, shade] of [['Plates', 'its solid tiles'], ['Stone', 'its picture']] as const) {
    await item(page, name).click();
    await expect(page.getByText(`Casts a shadow of ${shade}`)).toBeVisible();
    await page.getByTitle('More about Occluder').click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    await expect(page.getByText(`Casts a shadow of ${shade}`)).toBeHidden();
  }
  await item(page, 'Lamp').click();
  await expect(note).toBeVisible();
  await page.screenshot({ path: 'test-results/pictures/editor-no-shade.png' });
  await page.getByText('Add one to Plates').click();
  await expect(note).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(note).toBeVisible();
  // A picture without a body can do it too.
  await page.getByText('choose a node').click();
  await pick(page, 'Stone');
  await expect(note).toBeHidden();
  await item(page, 'Stone').click();
  await expect(page.getByText('Casts a shadow of its picture')).toBeVisible();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, '["Stone", "Plates"].map((name) => scene.find(name).has("occluder")).join()')).toBe('"true,false"');
});

test('the tiles of a map are solid without a shape, and their edges are seen', async ({ page }) => {
  await create(page, 'Lights');
  await item(page, 'Stone').click();
  await addPart(page, 'Physics body');
  const shape = page.getByLabel('Shape', { exact: true });
  await shape.selectOption('circle');
  // Its image has an empty pixel on each side.
  await expect(page.getByLabel('Radius', { exact: true })).toHaveValue('1.969 m');
  await item(page, 'Plates').click();
  await addPart(page, 'Physics body');
  await expect(page.getByLabel('Type', { exact: true })).toHaveValue('static');
  await expect(page.getByText('Its solid tiles belong to the body too')).toBeVisible();
  await expect(shape).toBeHidden();
  await page.screenshot({ path: 'test-results/pictures/editor-solid-tiles.png' });
  await page.keyboard.press('Control+z');
  await expect(page.getByText('Its solid tiles belong to the body too')).toBeHidden();
  await expectBallOnTiles(page);
});

test('components and the script of a node are turned off with their checkbox, and the game leaves them out', async ({ page }) => {
  await create(page, 'Platformer');
  await item(page, 'Player').click();
  await expect(page.getByLabel('speed', { exact: true })).toHaveValue('6.9');
  await page.getByLabel('Script enabled').uncheck();
  await page.getByLabel('Physics body enabled').uncheck();
  // Their settings stay.
  await expect(page.getByLabel('speed', { exact: true })).toHaveValue('6.9');
  await expect(page.getByRole('button', { name: /^Collider Capsule 0.88 × 1.69 m/ })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Physics body enabled')).toBeChecked();
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, 'JSON.stringify([scene.find("Player").constructor.name, scene.find("Player").has("body"), scene.find("Player").has("sprite")])')).toBe('"[\\"Node2D\\",false,true]"');
});

test('the scene itself is above its nodes in the tree, and the filter has a key', async ({ page }) => {
  await create(page, 'Platformer');
  const top = page.getByRole('treeitem', { name: 'Level01' });
  await expect(top).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Name of the scene')).toBeVisible();
  await item(page, 'Player').click();
  await expect(top).toHaveAttribute('aria-selected', 'false');
  await expect(page.locator('.badge', { hasText: 'sel 1.00 × 1.75 m · 1 node' })).toBeVisible();
  await page.keyboard.press('Control+f');
  await page.keyboard.type('coin 3');
  await expect(page.locator('.tree .item')).toHaveText([/Level01/, /Coin 3\s*#coin\s*Sprite/]);
  await top.click();
  await expect(page.getByLabel('Name of the scene')).toBeVisible();
});

test('the animation of a sprite is chosen where its image is', async ({ page }) => {
  await create(page, 'Pixel art');
  await item(page, 'Hero').click();
  await expect(page.getByLabel('Animation', { exact: true })).toBeVisible();
});

test('a polygon fits the outline of tiles and of a picture', async ({ page }) => {
  await create(page, 'Lights');
  await item(page, 'Stone').click();
  await addPart(page, 'Physics body');
  const shape = page.getByLabel('Shape', { exact: true });
  await shape.selectOption('polygon');
  await item(page, 'Plates').click();
  // Then only the polygon can hold the ball.
  await page.locator('.row', { hasText: 'Solid tiles' }).getByRole('checkbox').uncheck();
  await addPart(page, 'Physics body');
  await expect(page.getByLabel('Type', { exact: true })).toHaveValue('static');
  await expect(shape).toHaveValue('polygon');
  await shape.selectOption('box');
  await expect(page.getByLabel('Height', { exact: true })).toHaveValue('6 m');
  await page.getByRole('button', { name: 'Add a shape' }).click();
  await page.getByRole('menuitem', { name: 'Polygon' }).click();
  await page.getByRole('button', { name: /^Collider Box/ }).click();
  await shape.selectOption('polygon');
  const shapes = page.getByRole('button', { name: /^Collider / });
  // It takes the place of the other one.
  await expect(shapes).toHaveText([/^Polygon, \d+ corners$/]);
  await page.locator('.row', { has: shape }).getByRole('button', { name: 'Fit' }).click();
  await expect(shapes).toHaveText([/^Polygon, \d+ corners$/]);
  await page.screenshot({ path: 'test-results/pictures/editor-fit.png' });
  await expectBallOnTiles(page);
  expect(await run(page, 'scene.find("Plates").body.shapes[0].outline.length')).toBe('9');
  expect(Number(await run(page, 'scene.find("Stone").body.shapes[0].outline.length'))).toBeGreaterThan(10);
});

test('directional light shines on the scene from the side that its node is turned to', async ({ page }) => {
  await create(page, 'Lights');
  await item(page, 'Moon').click();
  const kind = page.getByLabel('Kind', { exact: true });
  await expect(kind).toHaveValue('directional');
  await expect(page.getByLabel('Radius', { exact: true })).toBeHidden();
  await page.screenshot({ path: 'test-results/pictures/editor-moon.png' });
  /** The blue of the scene far away from the moon. */
  const corner = async (): Promise<number> => {
    const { width, height } = (await page.getByLabel('Scene view').boundingBox())!;
    const clip = { x: width * 0.05, y: height * 0.8, width: 40, height: 20 };
    const { x, y } = (await page.getByLabel('Scene view').boundingBox())!;
    const picture = await page.screenshot({ clip: { ...clip, x: clip.x + x, y: clip.y + y } });
    return page.evaluate(async (png) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(png)]));
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      return data.reduce((sum, value, index) => (index % 4 === 2 ? sum + value : sum), 0) / (data.length / 4);
    }, [...picture]);
  };
  const lit = await corner();
  await kind.selectOption('point');
  await expect(page.getByLabel('Radius', { exact: true })).toBeVisible();
  await expect(async () => expect(await corner()).toBeLessThan(lit - 5)).toPass();
  await kind.selectOption('directional');
  await expect(async () => expect(await corner()).toBeCloseTo(lit, 0)).toPass();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, 'scene.find("Moon").light.kind')).toBe('"directional"');
});

test('a project for WebGPU only is switched to Automatic with a click where the browser has no WebGPU', async ({ page }) => {
  await page.addInitScript(() => { delete (Navigator.prototype as { gpu?: unknown }).gpu; });
  await page.goto(address);
  await newProject(page, 'Platformer', 'webgpu');
  const hidden = page.getByText('The scene can’t be shown');
  const notStarted = page.getByText('The game didn’t start');
  const change = page.getByRole('button', { name: 'Switch to Automatic' });
  await expect(hidden).toBeVisible();
  await expect(page.getByText('This project is set to WebGPU only')).toBeVisible();
  await page.screenshot({ path: 'test-results/pictures/editor-no-webgpu.png' });

  // Both ways to stop lead back to the scene after a start that failed.
  for (const stop of [() => page.keyboard.press('Shift+F5'), () => page.locator('.top').getByTitle('Stop (Shift+F5)').click()]) {
    await page.keyboard.press('F5');
    await expect(notStarted).toBeVisible();
    await stop();
    await expect(notStarted).toBeHidden();
    await expect(hidden).toBeVisible();
  }

  await change.click();
  await expect(hidden).toBeHidden();
  await expect(page.getByText('WebGL2', { exact: true })).toBeVisible();
  // It is a change like any other.
  await page.keyboard.press('Control+z');
  await expect(hidden).toBeVisible();

  await page.keyboard.press('F5');
  await expect(notStarted).toBeVisible();
  await page.screenshot({ path: 'test-results/pictures/editor-play-no-webgpu.png' });
  await change.click();
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await page.keyboard.press('Shift+F5');
  await expect(page.getByText('WebGL2', { exact: true })).toBeVisible();
  await expect(hidden).toBeHidden();

  // Play can ask for WebGPU by itself, and then only that is changed.
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  const tools = page.getByRole('toolbar', { name: 'Play tools' });
  await expect(tools.getByRole('button', { name: 'WebGL2' })).toHaveAttribute('aria-pressed', 'true');
  await tools.getByRole('button', { name: 'WebGPU' }).click();
  await expect(notStarted).toBeVisible();
  await change.click();
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(tools.getByRole('button', { name: 'WebGL2' })).toHaveAttribute('aria-pressed', 'true');

  expect(problems.filter((each) => !each.includes("This browser doesn't have WebGPU"))).toEqual([]);
  problems = [];
});

for (const renderer of ['webgpu', 'webgl2'] as const) {
  test(`particles are moved by the graphics card if their emitter says so, with ${renderer}`, async ({ page }) => {
    await create(page, 'Fireworks', renderer);
    await item(page, 'Fountain').click();
    const gpu = page.locator('.row', { hasText: 'On the graphics card' }).getByRole('checkbox');
    await expect(gpu).toBeChecked();
    // Fewer, since the test has no graphics card, and software takes long for each of them on WebGPU.
    const rate = page.getByLabel('Rate', { exact: true });
    await rate.focus();
    await expect(rate).toHaveValue('4000');
    await rate.fill('600');
    await rate.press('Enter');
    await page.keyboard.press('F5');
    await expect(page.getByText('Running', { exact: true })).toBeVisible();
    expect(await run(page, '(scene.find("Firework").particles.burst(1500), scene.find("Firework").particles.count)')).toBe('1500');
    await expect(async () => expect(Number(await run(page, 'scene.find("Fountain").particles.count'))).toBeGreaterThan(500)).toPass();
    await page.screenshot({ path: `test-results/pictures/editor-fireworks-${renderer}.png` });
    await page.keyboard.press('Shift+F5');
    await expect(page.getByText('Running', { exact: true })).toBeHidden();
    await gpu.uncheck();
    await page.keyboard.press('F5');
    await expect(page.getByText('Running', { exact: true })).toBeVisible();
    await expect(async () => expect(Number(await run(page, 'scene.find("Fountain").particles.count'))).toBeGreaterThan(100)).toPass();
  });
}

test('the normal map of a tileset is set in the tile palette, and the light uses it', async ({ page }) => {
  await create(page, 'Lights');
  await item(page, 'Plates').click();
  await page.getByRole('tab', { name: 'Tile palette' }).click();
  const map = page.getByRole('button', { name: 'Normal map', exact: true });
  await expect(map).toContainText('plates_n.png');
  // The place of the mouse is written below.
  const { x, y, width, height } = (await page.getByLabel('Scene view').boundingBox())!;
  const look = async (): Promise<string> => { await page.mouse.move(5, 5); return (await page.screenshot({ clip: { x, y, width, height: height - 40 } })).toString('base64'); };
  let withMap = '';
  await expect(async () => { withMap = await look(); expect(await look()).toBe(withMap); }).toPass();
  await page.locator('.row', { has: map }).getByTitle('Take it out').click();
  await expect(map).toContainText('choose');
  await expect(async () => expect(await look()).not.toBe(withMap)).toPass();
  await map.click();
  await pick(page, 'plates_n');
  await expect(map).toContainText('plates_n.png');
  // The path is relative to the tileset, and the picture is as it was.
  await expect(async () => expect(await look()).toBe(withMap)).toPass();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, 'scene.find("Plates").tilemap.area.width')).toBe('12');
});

test('files that tiles are made of can be renamed and moved, and the picture stays', async ({ page }) => {
  await create(page, 'Lights');
  const look = async (): Promise<string> => { await page.mouse.move(5, 5); return (await page.getByLabel('Scene view').screenshot()).toString('base64'); };
  let before = '';
  await expect(async () => { before = await look(); expect(await look()).toBe(before); }).toPass();
  for (const [from, to] of [['plates.png', 'art/metal.png'], ['plates.tileset', 'metal.tileset'], ['plates.tilemap', 'maps/deep/metal.tilemap']] as const) {
    await page.getByLabel('Search files').fill(from);
    await page.getByRole('option', { name: from }).first().click({ button: 'right' });
    await page.getByText('Rename or move…').click();
    await page.getByRole('dialog').locator('input').fill(to);
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.locator('.toast', { hasText: to.split('/').at(-1)! }).or(page.locator('.status').getByText(/^Saved/)).first()).toBeVisible();
  }
  await expect(page.locator('.status').getByText(/^Saved/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /^Lights .*in this browser/ }).click();
  await expect(async () => expect(await look()).toBe(before)).toPass();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, 'scene.find("Plates").tilemap.area.width')).toBe('12');
});

test('a layer is renamed and removed in all scenes and prefabs at once, and the game still starts', async ({ page }) => {
  await create(page, 'Physics toy');
  await page.getByRole('button', { name: 'Settings' }).click();
  const world = page.getByLabel('Name of the layer').nth(1);
  await expect(world).toHaveValue('World');
  await world.fill('Things');
  await world.press('Enter');
  await saveSettings(page);
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 });
  // The dropped things are prefabs, and are on that layer too.
  await expect(async () => expect(Number(await run(page, 'scene.root.children.length'))).toBeGreaterThan(0)).toPass();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(world).toHaveValue('Things');
  await page.locator('.layer-row').nth(1).hover();
  await page.locator('.layer-row').nth(1).getByTitle('Take it out').click();
  await saveSettings(page);
  await expect(page.locator('.toast', { hasText: 'are on the layer of their parents now' })).toBeVisible();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(page.locator('.console .line.error')).toHaveCount(0);
});

test('tags stand beside the names in the tree, and the settings list them all with their scenes', async ({ page }) => {
  await create(page, 'Physics toy');
  const nodes = page.getByRole('tree', { name: 'Nodes' }).getByRole('treeitem');
  const tag = async (name: string, tags: string) => {
    await nodes.filter({ hasText: name }).first().click();
    await page.getByLabel('Tags', { exact: true }).fill(tags);
    await page.getByLabel('Tags', { exact: true }).press('Enter');
  };
  const [, first, second] = (await nodes.locator('.cut').allTextContents()) as [string, string, string];
  await tag(first, 'enemy, boss');
  await tag(second, 'enemy');
  await expect(nodes.filter({ hasText: first }).first()).toContainText(/#enemy.*#boss/);
  // A node of a prefab has the tags of the prefab.
  await page.locator('.item, .tile, .file').filter({ hasText: /^prefabs$/ }).first().click();
  await page.locator('.item, .tile, .file').filter({ hasText: /\.prefab$/ }).first().dblclick();
  await expect(nodes).not.toHaveCount(0);
  await tag((await nodes.locator('.cut').first().textContent())!, 'dropped');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Layers and tags' }).click();
  const list = page.getByRole('list', { name: 'Tags' }).getByRole('listitem');
  await expect(list).toHaveText([/^#boss1 node\w+\.scene$/, /^#dropped2 nodes\w+\.scene\w+\.prefab$/, /^#enemy2 nodes\w+\.scene$/]);
  await page.screenshot({ path: 'test-results/pictures/editor-tags.png' });
  await list.filter({ hasText: '#enemy' }).locator('a').click();
  await expect(page.getByLabel('Filter nodes')).toHaveValue('#enemy');
  await expect(nodes.filter({ hasText: '#enemy' })).toHaveCount(2);
});

test('the console shows what scripts write and what fails later, with the lines', async ({ page }) => {
  await create(page, 'Top-down');
  await tab(page, 'Script');
  await page.locator('.item', { hasText: 'player.ts' }).click();
  await page.locator('.cm-content .cm-line', { hasText: 'export default' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText("onReady() { console.log('hello', [1, 2]); Debug.log('there');");
  await page.keyboard.press('Enter');
  await page.keyboard.insertText("setTimeout(() => { throw new Error('too late'); }, 10); }");
  await page.keyboard.press('F5');
  await tab(page, 'Scene');
  const line = (text: string) => page.locator('.console .line', { hasText: text });
  await expect(line('hello [1, 2]')).toContainText('player.ts:3');
  await expect(line('there')).toContainText('player.ts:3');
  await expect(line('Error: too late')).toContainText('player.ts:4');
  expect(problems.splice(0)).toEqual(['too late']);
});

test('mistakes and settings of one project are gone in the next', async ({ page }) => {
  await create(page, 'Top-down');
  await tab(page, 'Script');
  await page.locator('.item', { hasText: 'player.ts' }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText('let 1 = 2;\n');
  await page.keyboard.press('F5');
  await expect(page.locator('.status').getByTitle(/^[1-9]\d* errors?, /)).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByLabel('Page title').fill('The first game');
  await page.getByTitle('All projects').click();
  expect(problems.splice(0).length).toBeGreaterThan(0);
  // Without loading the page anew.
  await newProject(page, 'Physics toy');
  await expect(page.locator('.status').getByTitle('0 errors, 0 warnings')).toBeVisible();
  await page.getByRole('tab', { name: 'Console' }).click();
  await expect(page.locator('.console .line.error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByLabel('Page title')).toHaveValue('Physics toy');
});

test('the page of shortcuts opens with its key and closes with Escape, and small windows have all buttons while a game runs', async ({ page }) => {
  await create(page, 'Top-down');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Shift+?');
  await expect(page.getByRole('heading', { name: 'Shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Shortcuts' })).toBeHidden();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  for (const width of [1440, 1280, 1120, 1024]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(page.getByRole('button', { name: 'Export' })).toBeInViewport({ ratio: 1 });
  }
});

test('a shader graph looks the same on WebGPU and WebGL2', async ({ page }) => {
  await create(page, 'Empty', 'auto');
  await tab(page, 'Shaders');
  await page.getByRole('button', { name: 'Dissolve' }).click();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-node]')).toHaveCount(12);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const pixels = (name: string) => page.getByRole('img', { name: `Preview on ${name}` }).evaluate((canvas) => { const { width, height } = canvas as HTMLCanvasElement; return [...(canvas as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, width, height).data]; });
  await expect(async () => {
    const [a, b] = [await pixels('WebGPU'), await pixels('WebGL2')];
    expect(new Set(a).size).toBeGreaterThan(50);
    expect(a.filter((value, index) => Math.abs(value - b[index]!) > 8).length / a.length).toBeLessThan(0.01);
  }).toPass();
  // A property that is changed goes into the file, where the engine finds it.
  await page.getByLabel('amount', { exact: true }).fill('0.9');
  await expect(page.locator('.mono', { hasText: 'amount: f32, // = 0.9 [0, 1]' }).first()).toBeVisible();
});

test('the shader preview goes on after its picture is copied, and comes back after switching', async ({ page }) => {
  // Firefox forgets the settings of a WebGPU canvas when its picture is handed over. Chrome keeps them.
  await page.addInitScript(() => {
    const { transferToImageBitmap } = OffscreenCanvas.prototype;
    OffscreenCanvas.prototype.transferToImageBitmap = function () {
      const picture = transferToImageBitmap.call(this);
      (this.getContext('webgpu') as GPUCanvasContext | null)?.unconfigure();
      return picture;
    };
  });
  await create(page, 'Empty', 'auto');
  await tab(page, 'Shaders');
  await page.getByRole('button', { name: 'Dissolve' }).click();
  await page.keyboard.press('Enter');
  const painted = (name: string): Promise<number> => page.getByRole('img', { name }).first().evaluate((canvas) => {
    const { width, height } = canvas as HTMLCanvasElement;
    return (canvas as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, width, height).data.filter((value, index) => index % 4 === 3 && value > 0).length;
  });
  await expect(async () => expect(await painted('Preview on WebGPU')).toBeGreaterThan(1000)).toPass();
  for (const name of ['WebGL2', 'Both', 'WebGPU', 'Both']) await page.getByRole('button', { name, exact: true }).click();
  for (const name of ['Preview on WebGPU', 'Preview on WebGL2']) await expect(async () => expect(await painted(name)).toBeGreaterThan(1000)).toPass({ timeout: 5000 });
});

test('the page that the editor exports runs', async ({ page, context }) => {
  // Up to version 1.0, the editor kept "zip" here as soon as it was opened, chosen or not.
  await page.addInitScript(() => localStorage.setItem('triangle.export.shape', '"zip"'));
  await create(page, 'Platformer');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByLabel('Kind of export')).toHaveValue('html');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.export-foot').getByRole('button', { name: 'Export', exact: true }).click()]);
  expect(download.suggestedFilename()).toBe('platformer.html');
  const path = test.info().outputPath('game.html');
  await download.saveAs(path);
  // The licenses have to go with it.
  expect((await readFile(path, 'utf8')).includes('Erin Catto')).toBe(true);
  const game = await context.newPage();
  const failures: string[] = [];
  game.on('pageerror', (error) => failures.push(error.message));
  await game.goto(`file://${path}`);
  await expect(game.locator('canvas')).toBeVisible();
  await expect(async () => expect(new Set(await game.screenshot()).size).toBeGreaterThan(200)).toPass();
  expect(failures).toEqual([]);
  // The one file says what takes up its room as a zip does.
  for (const kind of ['Engine and Box2D', 'Game scripts', 'Textures', 'Audio']) await expect(page.locator('.checks .row', { hasText: kind })).toContainText(/[1-9]\d* KB|\d\.\d MB/);

  await page.getByLabel('Kind of export').selectOption({ label: 'Zip, for web servers and hosting online' });
  const [zipped] = await Promise.all([page.waitForEvent('download'), page.locator('.export-foot').getByRole('button', { name: 'Export', exact: true }).click()]);
  expect(zipped.suggestedFilename()).toBe('platformer.zip');
  await zipped.saveAs(test.info().outputPath('game.zip'));
  const dates = execFileSync('python3', ['-Ic', 'import sys, zipfile; print({each.date_time[0] for each in zipfile.ZipFile(sys.argv[1]).infolist()})', test.info().outputPath('game.zip')], { encoding: 'utf8' });
  expect(dates.trim()).toBe(`{${new Date().getFullYear()}}`);
});

test('the shape of the picture is chosen in the settings, and tried on other screens in the scene and the game', async ({ page }) => {
  await create(page, 'Menu');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const shape = page.getByRole('radiogroup', { name: 'Shape' });
  const [width, height] = [page.getByLabel('Width', { exact: true }), page.getByLabel('Height', { exact: true })];
  await expect(page.getByRole('radio', { name: /^Forced/ })).toBeChecked();
  await expect(shape.getByRole('radio', { name: '16:9' })).toBeChecked();
  await page.getByText('On other screens', { exact: true }).click();
  await expect(page.getByRole('img', { name: 'Super ultrawide 32:9: black at the sides' })).toBeVisible();
  await expect(page.getByLabel('Crop limit', { exact: true })).toHaveCount(0);

  await shape.getByRole('radio', { name: '4:3' }).click();
  await expect(width).toHaveValue('960');
  await expect(height).toHaveValue('720');
  await shape.getByRole('radio', { name: 'Custom' }).click();
  const across = page.getByLabel('Ratio, width');
  await expect(across).toHaveValue('4');
  await across.click();
  await page.waitForTimeout(50);
  await across.fill('5');
  await across.press('Enter');
  await expect(width).toHaveValue('1200');
  await page.screenshot({ path: 'test-results/pictures/editor-aspect-forced.png' });
  await shape.getByRole('radio', { name: '16:9' }).click();
  await expect(width).toHaveValue('1280');
  await width.click();
  await page.waitForTimeout(50);
  await width.fill('1920');
  await width.press('Enter');
  await expect(height).toHaveValue('1080');
  await page.keyboard.press('Control+z');
  await expect(width).toHaveValue('1280');

  await page.getByRole('radio', { name: /^Adaptive/ }).click();
  await expect(page.getByLabel('Crop limit', { exact: true })).toHaveValue('7 %');
  await expect(page.getByRole('img', { name: /^Super ultrawide 32:9: 16 % wider, 7 % less above and below, black at the sides/ })).toBeVisible();
  await page.getByRole('radio', { name: /^Extend/ }).click();
  await expect(page.getByRole('img', { name: /^Super ultrawide 32:9: 72 % wider, 7 % less above and below$/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/pictures/editor-aspect-adaptive.png' });
  await saveSettings(page);

  await tab(page, 'Scene');
  await page.getByLabel('Screen', { exact: true }).selectOption('Super ultrawide 32:9');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-results/pictures/editor-aspect-scene.png' });

  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 });
  const ratio = async (): Promise<number> => {
    const { width, height } = (await page.locator('.game canvas').boundingBox())!;
    return width / height;
  };
  expect(await ratio()).toBeCloseTo(32 / 9, 1);
  const shown = async (): Promise<number[]> => JSON.parse(JSON.parse(await run(page, 'JSON.stringify([Display.width, Display.height])')) as string) as number[];
  // The canvas has whole pixels, so its shape is only nearly that of the screen.
  const wide = await shown();
  expect(wide[1]).toBeCloseTo(720 * 0.86);
  expect(Math.abs(wide[0]! / 2202 - 1)).toBeLessThan(0.01);
  // The running game follows, and what is held at an edge comes along.
  await page.getByLabel('Viewport size').selectOption('390 × 844 phone');
  await expect(async () => expect((await shown())[0]).toBeCloseTo(1280 * 0.86)).toPass();
  expect(Math.abs((await shown())[1]! / 2385 - 1)).toBeLessThan(0.01);
  expect(await ratio()).toBeCloseTo(9 / 19.5, 1);
  await page.screenshot({ path: 'test-results/pictures/editor-aspect-phone.png' });
});

test('the mixer sets the ceiling of the whole game, and lights up while the limiter works', async ({ page }) => {
  await create(page, 'Platformer');
  await tab(page, 'Audio');
  await page.getByRole('group', { name: 'Bus Master' }).click();
  const limiter = page.getByRole('status', { name: 'Limiter' });
  await expect(limiter).toHaveText('Limiter');
  await page.getByRole('slider', { name: 'Limiter ceiling' }).fill('-30');
  // The slider counts how high it stands, with more room for what is loud.
  const master = page.getByRole('slider', { name: 'Volume of Master' });
  await master.fill('100');
  await expect(master).toHaveAttribute('aria-valuetext', '6.0 dB');
  await master.fill('72');
  await expect(master).toHaveAttribute('aria-valuetext', '0.0 dB');
  await master.press('PageDown');
  for (let i = 0; i < 6; i++) await master.press('ArrowDown');
  await expect(master).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await page.getByRole('button', { name: 'Play coin.wav', exact: true }).click();
  await expect(limiter).toHaveText(/^Limiter −\d+\.\d$/);
  await expect(limiter).toHaveText('Limiter');

  // While the game runs, the mixer shows what the game plays.
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  expect(await run(page, '[Audio.master.ceiling, Audio.master.volume]')).toBe('[-30, 0.5012]');
  await tab(page, 'Audio');
  await expect(limiter).toHaveText(/^Limiter −\d+\.\d$/);
  await page.screenshot({ path: 'test-results/pictures/editor-mixer-limiter.png' });
});

/**
 * Presses the keys of the rhythm template by itself, when the player hears each note. The timer of a page can be late,
 * so `lateBy` gets how late each press really was.
 */
const PLAYER = `(() => {
  const stage = Scenes.current.find('Stage');
  const canvas = document.querySelector('.game canvas');
  globalThis.lateBy = [];
  setInterval(() => {
    for (const note of stage.song ? stage.notes : []) {
      const late = stage.song.timeOf({ time: Time.clock }) - note.time;
      if (note.done || late < 0) continue;
      note.done = true;
      if (globalThis.isAsleep) continue;
      globalThis.lateBy.push(late);
      for (const type of ['keydown', 'keyup']) canvas.dispatchEvent(new KeyboardEvent(type, { code: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'][note.lane], bubbles: true }));
    }
  }, 1);
  return 'plays';
})()`;
/** Clicks so many seconds after each beat of the metronome. */
const TAPPER = (late: number): string => `(() => {
  const { song } = Scenes.current.find('Timing');
  const canvas = document.querySelector('.game canvas');
  let last = null;
  globalThis.taps = setInterval(() => {
    const beat = Math.floor(song.timeToBeat(song.timeOf({ time: Time.clock }) - ${late}));
    if (beat === last || song.time < 0) return;
    if (last !== null) for (const type of ['keydown', 'keyup']) canvas.dispatchEvent(new KeyboardEvent(type, { code: 'Space', bubbles: true }));
    last = beat;
  }, 1);
  return 'taps';
})()`;

test('the rhythm template judges each press to the millisecond, and the voice falls silent after a miss', async ({ page }) => {
  test.setTimeout(60_000);
  await create(page, 'Rhythm');
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.locator('.game canvas').click();
  expect(await run(page, PLAYER)).toBe('"plays"');
  const stage = "Scenes.current.find('Stage')";
  // The first note comes after two bars and a lead-in of two and a half seconds.
  await expect(async () => expect(Number(await run(page, `${stage}.combo`))).toBeGreaterThan(3)).toPass({ timeout: 15_000 });
  await page.screenshot({ path: 'test-results/pictures/editor-rhythm.png' });
  const [judged, pressed] = JSON.parse(JSON.parse(await run(page, `JSON.stringify([${stage}.late, globalThis.lateBy])`)) as string) as [number[], number[]];
  expect(judged.length).toBeGreaterThan(3);
  for (const [index, late] of judged.entries()) expect(Math.abs(late - pressed[index]!)).toBeLessThan(0.002);
  expect(await run(page, `[${stage}.misses, ${stage}.song.track('voice').muted]`)).toBe('[0, false]');
  await run(page, 'globalThis.isAsleep = true');
  await expect(async () => expect(await run(page, `[${stage}.combo, ${stage}.misses > 0, ${stage}.song.track('voice').muted]`)).toBe('[0, true, true]')).toPass({ timeout: 5000 });
  // Until the end of the song, and what it says then.
  await run(page, `${stage}.song.time = ${stage}.song.duration - 0.2`);
  await expect(async () => expect(await run(page, "Scenes.current.find('Message').text")).toMatch(/\d+ of 89 notes, \d+ points.*On average \d+ ms (late|early).*Press Enter/s)).toPass({ timeout: 5000 });
});

test('any project can have the timing test, which moves the songs to where the player hears them', async ({ page }) => {
  test.setTimeout(60_000);
  await create(page, 'Empty');
  await page.locator('.menus').getByText('File', { exact: true }).click();
  await page.getByRole('menuitem', { name: /New timing test/ }).click();
  await expect(item(page, 'Timing')).toBeVisible();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await run(page, "Scenes.load('scenes/timing.scene')");
  await expect(async () => expect(await run(page, 'Scenes.current.name')).toBe('"Timing"')).toPass();
  await page.locator('.game canvas').click();
  expect(await run(page, TAPPER(0.12))).toBe('"taps"');
  await expect(async () => expect(await run(page, "Scenes.current.find('Words').text")).toMatch(/^"Done\. The timing is moved by 1[23]\d ms/)).toPass({ timeout: 20_000 });
  expect(Number(await run(page, 'Audio.offset'))).toBeCloseTo(0.12, 1);
  await page.screenshot({ path: 'test-results/pictures/editor-timing.png' });
  await run(page, 'clearInterval(globalThis.taps)');
  await page.getByRole('toolbar', { name: 'Play tools' }).getByRole('button', { name: 'Restart' }).click();
  await expect(async () => expect(Number(await run(page, 'Audio.offset'))).toBeGreaterThan(0.11)).toPass();
});

test('the tempo of a song and its changes are set in the Audio sheet, and can be heard', async ({ page }) => {
  await create(page, 'Rhythm');
  await tab(page, 'Audio');
  await page.locator('.item').filter({ hasText: 'band.wav' }).first().click();
  const change = page.getByRole('group', { name: 'Tempo change 1' });
  await expect(change.getByLabel('From this beat on')).toHaveValue('56 beat');
  await expect(change.getByLabel('Beats per minute from there on')).toHaveValue('132 bpm');
  await page.getByRole('button', { name: 'Change' }).click();
  const second = page.getByRole('group', { name: 'Tempo change 2' });
  await expect(second.getByLabel('From this beat on')).toHaveValue('72 beat');
  // It can't go before the first.
  await second.getByLabel('From this beat on').click();
  await page.waitForTimeout(50);
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  await expect(second.getByLabel('From this beat on')).toHaveValue('56 beat');
  await second.getByTitle('Take it out').click();
  await expect(second).toBeHidden();
  await page.getByText('Hear beats').click();
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  // The beats play on SFX, and the band on Music.
  await expect(async () => expect(Number(await page.getByRole('meter', { name: 'SFX, left' }).getAttribute('aria-valuenow'))).toBeGreaterThan(0.05)).toPass();
  await page.screenshot({ path: 'test-results/pictures/editor-tempo.png' });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  // Without a tempo there is nothing to change.
  await page.getByLabel('Beats per minute', { exact: true }).fill('');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Tempo changes')).toBeHidden();
  await expect(page.getByText('Hear beats')).toBeHidden();
});

test('a bus leads to one side and through another one, is muted or heard alone, and a clip says how it is loaded and exported', async ({ page }) => {
  await create(page, 'Rhythm');
  await tab(page, 'Audio');
  const level = async (name: string): Promise<number> => Number(await page.getByRole('meter', { name }).getAttribute('aria-valuenow'));
  const saved = async (): Promise<any> => (await savedProject(page)).audio;
  const status = page.locator('.status');

  // The list has the bus and the length of each clip, and can be filtered.
  const clip = (name: string) => page.locator('.item.clip').filter({ hasText: name });
  await expect(clip('band.wav')).toContainText(/Music0:4\d/);
  await page.getByLabel('Filter clips').fill('TICK');
  await expect(page.locator('.item.clip')).toHaveCount(1);
  await page.getByLabel('Filter clips').fill('');
  await clip('band.wav').click();
  await expect(page.locator('.sound > .head')).toContainText(/Clip · band\.wav *0\.00 \/ 43\.75 s · [\d.]+ kHz · (mono|stereo) · \d\.\d MB/);

  // A new bus, which Music goes through.
  await page.getByRole('button', { name: 'Bus', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Radio');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: 'Bus Radio' })).toContainText('→ Master');
  await page.getByRole('group', { name: 'Bus Music' }).locator('b').click();
  await page.getByLabel('Output').selectOption('Radio');
  await page.getByRole('slider', { name: 'Pan' }).fill('-1');
  await expect(page.getByText('L100')).toBeVisible();
  await page.getByRole('group', { name: 'Bus Radio' }).locator('b').click();
  // That way round nothing would be heard any more.
  await expect(page.getByLabel('Output').locator('option', { hasText: 'Music' })).toBeDisabled();

  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(async () => { expect(await level('Radio, left')).toBeGreaterThan(0.05); expect(await level('Radio, right')).toBeLessThan(0.001); }).toPass();
  await expect(page.getByRole('group', { name: 'Now playing' })).toContainText(/band\.wavMusic0:0\d1 of 48 voices in use/);
  await expect(status).toContainText(/Audio: [\d.]+ kHz, 1 voice/);
  const button = (bus: string, name: string) => page.getByRole('group', { name: `Bus ${bus}` }).getByRole('button', { name });
  await button('SFX', 'Solo').click();
  await expect(async () => expect(await level('Music, left')).toBeLessThan(0.001)).toPass();
  await button('SFX', 'Solo').click();
  // One alone is heard with what it leads to.
  await button('Music', 'Solo').click();
  await expect(async () => expect(await level('Radio, left')).toBeGreaterThan(0.05)).toPass();
  await button('Radio', 'Mute').click();
  await expect(async () => expect(await level('Radio, left')).toBeLessThan(0.001)).toPass();
  await page.getByRole('slider', { name: 'Volume of SFX' }).fill('38');
  await expect(page.getByRole('slider', { name: 'Volume of SFX' })).toHaveAttribute('aria-valuetext', '-20.5 dB');
  await page.getByRole('button', { name: 'Reset levels' }).click();
  await expect(button('Radio', 'Mute')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('slider', { name: 'Volume of SFX' })).toHaveAttribute('aria-valuetext', '0.0 dB');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  await page.getByLabel('Fade in').fill('1500');
  await page.keyboard.press('Enter');
  await page.getByLabel('Load mode').selectOption('Stream from file');
  await page.getByLabel('Export format').selectOption('WAV, unchanged');
  await expect(async () => {
    const { buses, clips } = await saved();
    expect(buses.Music).toEqual({ output: 'Radio', pan: -1 });
    expect(clips['sounds/band.wav']).toMatchObject({ fadeIn: 1.5, stream: true, encode: false });
  }).toPass();
  await page.screenshot({ path: 'test-results/pictures/editor-mixer.png' });

  // What leads to a bus that is deleted goes to the master.
  await page.getByRole('group', { name: 'Bus Radio' }).locator('b').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(async () => expect((await saved()).buses).toEqual({ SFX: {}, Music: { pan: -1 } })).toPass();
});

test('the line of a clip is dragged and clicked along the sound, also while it is paused', async ({ page }) => {
  await create(page, 'Rhythm');
  await tab(page, 'Audio');
  await page.locator('.item').filter({ hasText: 'band.wav' }).first().click();
  const line = page.getByRole('slider', { name: 'Place in band.wav' });
  const wave = page.getByRole('img', { name: 'The sound wave of band.wav' });
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  const now = async (): Promise<number> => Number(await line.getAttribute('aria-valuenow'));
  const length = Number(await line.getAttribute('aria-valuemax'));
  const { x, y, width, height } = (await wave.boundingBox())!;
  /** The mouse at a part of the length: over the ruler above the regions, or in the sound wave. */
  const to = (part: number, isOnRuler = false, steps = 1) => page.mouse.move(x + part * width, isOnRuler ? y - 56 : y + height / 2, { steps });
  const loudness = async () => Number(await page.getByRole('meter', { name: 'Music, left' }).getAttribute('aria-valuenow'));
  expect(await now()).toBe(0);

  // A click anywhere moves the line there, and it stays.
  await to(0.5);
  await page.mouse.down();
  await page.mouse.up();
  await expect(async () => expect(await now()).toBeCloseTo(length / 2, 0)).toPass();
  await expect(pause).toBeHidden();

  // The line itself is dragged, and so is the ruler from any place.
  await to(0.5);
  await page.mouse.down();
  await to(0.25, false, 8);
  await page.mouse.up();
  await expect(async () => expect(await now()).toBeCloseTo(length / 4, 0)).toPass();
  await expect(page.getByRole('button', { name: 'Trim to selection' })).toBeDisabled();
  await to(0.7, true);
  await page.mouse.down();
  await to(0.6, true, 5);
  await page.screenshot({ path: 'test-results/pictures/editor-scrub.png' });
  await page.mouse.up();
  await expect(async () => expect(await now()).toBeCloseTo(length * 0.6, 0)).toPass();
  await expect(pause).toBeHidden();

  // It plays from there on, goes on wherever the line is let go, and stays there when it is paused.
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(async () => expect(await now()).toBeGreaterThan(length * 0.6 + 0.2)).toPass();
  expect(await now()).toBeLessThan(length * 0.6 + 5);
  await expect(async () => expect(await loudness()).toBeGreaterThan(0.05)).toPass();
  await to(0.1, true);
  await page.mouse.down();
  await expect(pause).toBeVisible();
  await to(0.3, true, 5);
  const held = await now();
  await page.waitForTimeout(400);
  expect(await now()).toBe(held);
  await page.mouse.up();
  await expect(async () => expect(await now()).toBeGreaterThan(held + 0.2)).toPass();
  await to(0.8);
  await page.mouse.down();
  await page.mouse.up();
  await expect(async () => expect(await now()).toBeGreaterThan(length * 0.8)).toPass();
  await page.keyboard.press('Space');
  await expect(pause).toBeHidden();
  const stood = await now();
  expect(stood).toBeGreaterThan(length * 0.8);
  await page.waitForTimeout(200);
  expect(await now()).toBe(stood);

  // The keys, and what is dragged beside the line is still a part to trim.
  await page.keyboard.press('Home');
  await expect(line).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(async () => expect(await now()).toBeCloseTo(length / 10, 1)).toPass();
  await to(0.4);
  await page.mouse.down();
  await to(0.5, false, 4);
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Trim to selection' })).toBeEnabled();
  expect(await now()).toBeCloseTo(length / 10, 1);

  // From the very end it begins anew.
  await page.keyboard.press('End');
  await expect(async () => expect(await now()).toBeCloseTo(length, 1)).toPass();
  await page.keyboard.press('Space');
  await expect(async () => expect(await now()).toBeLessThan(2)).toPass();
  await expect(pause).toBeVisible();
});

/** A sound of 8 s: silence for the first second, then a tone of 100 Hz that gets louder at 5 s. */
const song = (): Uint8Array => {
  const rate = 48_000;
  return toWav([Float32Array.from({ length: rate * 8 }, (_, index) => (index < rate ? 0 : index < rate * 5 ? 0.1 : 0.5) * Math.sin((2 * Math.PI * 100 * index) / rate))], rate);
};

/** What the project file says once it is saved. */
const savedProject = (page: Page): Promise<any> => page.evaluate(async () => {
  const promised = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error!); });
  const files = (await promised(indexedDB.open('triangle-editor'))).transaction('files').objectStore('files');
  const key = (await promised(files.getAllKeys())).find((each) => (each as string[])[1] === 'project.triangle')!;
  return JSON.parse(new TextDecoder().decode(await promised(files.get(key)))) as unknown;
});

test('regions are marked above a sound wave, named, moved, given an event and played', async ({ page }) => {
  await create(page, 'Empty');
  await drop(page.getByLabel('Scene view'), { 'song.wav': song() });
  await tab(page, 'Audio');
  await page.locator('.item').filter({ hasText: 'song.wav' }).first().click();
  const lane = page.getByRole('group', { name: 'Regions of song.wav' });
  const region = (name: string) => lane.getByRole('button', { name: new RegExp(`^Region ${name}, `) });
  const line = page.getByRole('slider', { name: 'Place in song.wav' });
  const now = async (): Promise<number> => Number(await line.getAttribute('aria-valuenow'));
  await expect(lane).toContainText('Drag here to mark a region');
  await expect(line).toHaveAttribute('aria-valuemax', '8');
  const { x, width } = (await lane.boundingBox())!;
  /** Drags in the lane, from one second to another. */
  const dragTo = async (from: number, to: number, { row = 0, key = 'Alt' }: { row?: number; key?: string | null } = {}): Promise<void> => {
    const { y } = (await lane.boundingBox())!;
    const at = (time: number, steps = 1) => page.mouse.move(x + (time / 8) * width, y + 11 + row * 20, { steps });
    if (key !== null) await page.keyboard.down(key);
    await at(from);
    await page.mouse.down();
    await at(to, 6);
    await page.mouse.up();
    if (key !== null) await page.keyboard.up(key);
  };

  // A new one can be named at once.
  await dragTo(2, 4);
  await expect(region('Region 1')).toBeVisible();
  const name = page.getByLabel('Name of the region');
  await expect(name).toBeFocused();
  await page.keyboard.type('verse');
  await page.keyboard.press('Enter');
  await expect(region('verse')).toHaveAttribute('aria-pressed', 'true');

  // Another one from a part of the wave, which overlaps and so gets a row of its own.
  const wave = (await page.getByRole('img', { name: 'The sound wave of song.wav' }).boundingBox())!;
  await page.mouse.move(x + width * (3 / 8), wave.y + 90);
  await page.mouse.down();
  await page.mouse.move(x + width * (6 / 8), wave.y + 90, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Mark region' }).click();
  await expect(name).toBeFocused();
  await page.keyboard.type('chorus');
  await page.keyboard.press('Enter');
  expect((await region('chorus').boundingBox())!.y).toBeGreaterThan((await region('verse').boundingBox())!.y + 15);
  await expect(page.getByText('dB louder when it repeats')).toBeHidden();
  await expect(page.getByText('Gets 14 dB quieter when it repeats.')).toBeVisible();

  // Names are used once.
  await name.fill('verse');
  await page.keyboard.press('Enter');
  await expect(page.getByText('This sound has a region “verse” already')).toBeVisible();
  await expect(region('chorus')).toBeVisible();

  // An end is dragged, and goes to the end of the other one. In one step back it is where it was.
  await dragTo(6 - 0.02, 4 + 0.04, { row: 1, key: null });
  await expect(page.getByLabel('End of the region')).toHaveValue('4 s');
  await page.keyboard.press('Control+z');
  await expect(region('chorus')).toHaveAccessibleName(/to 6\.0\d seconds/);
  await page.keyboard.press('Control+y');
  await expect(region('chorus')).toHaveAccessibleName(/to 4\.00 seconds/);
  // All of it is dragged, but not beyond the end.
  await dragTo(3.5, 7.9, { row: 1 });
  await expect(region('chorus')).toHaveAccessibleName(/^Region chorus, from 7\.0\d to 8\.00 seconds$/);
  await region('chorus').focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(region('chorus')).toHaveAccessibleName(/^Region chorus, from 6\.9\d to 7\.90 seconds$/);

  await page.getByLabel('Event of the region').fill('chorus!');
  await page.keyboard.press('Enter');
  await expect(page.getByText("Events.on('chorus!', …)")).toBeVisible();
  await page.getByLabel('Color of the region').first().fill('#ff0000');
  await page.screenshot({ path: 'test-results/pictures/editor-regions.png' });
  await page.keyboard.press('Control+s');
  await expect(async () => {
    const [clip] = Object.values<any>((await savedProject(page)).audio.clips);
    expect(clip.regions).toEqual({
      verse: { from: expect.closeTo(2, 1), to: expect.closeTo(4, 1), color: '#FFB224' },
      chorus: { from: expect.closeTo(6.93, 1), to: 7.9, color: '#FF0000', event: 'chorus!' },
    });
  }).toPass({ timeout: 5000 });

  // It plays from its start to its end, and then stands at its start.
  await region('chorus').dblclick();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(async () => expect(await now()).toBeGreaterThan(7.2)).toPass({ intervals: [20] });
  await expect(region('chorus')).toHaveClass(/\bon\b/);
  await expect(page.getByRole('button', { name: 'Preview' })).toBeVisible();
  expect(await now()).toBeCloseTo(6.93, 1);
  // It repeats, also after its end was moved while it played.
  await page.getByText('Loop', { exact: true }).click();
  await page.getByRole('button', { name: 'Play the region verse', exact: true }).click();
  await expect(async () => expect(await now()).toBeGreaterThan(3.5)).toPass({ intervals: [20] });
  await expect(async () => expect(await now()).toBeLessThan(3)).toPass({ intervals: [20] });
  await dragTo(4 - 0.02, 2.5);
  const places: number[] = [];
  await expect(async () => { places.push(await now()); expect(places.length).toBeGreaterThan(30); }).toPass({ intervals: [40] });
  expect(Math.max(...places.slice(10))).toBeLessThan(2.6);
  expect(Math.min(...places.slice(10))).toBeGreaterThan(1.9);
  await page.getByRole('button', { name: 'Pause the region verse', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Preview' })).toBeVisible();

  await region('chorus').click();
  await page.keyboard.press('Delete');
  await expect(region('chorus')).toBeHidden();
});

test('a region that would click or pause when it repeats says so, and is put right with one click', async ({ page }) => {
  await create(page, 'Empty');
  await drop(page.getByLabel('Scene view'), { 'song.wav': song() });
  await tab(page, 'Audio');
  await page.locator('.item').filter({ hasText: 'song.wav' }).first().click();
  await page.getByRole('button', { name: 'Region', exact: true }).click();
  const set = async (label: string, value: string): Promise<void> => {
    const field = page.getByLabel(label);
    await field.click();
    await page.waitForTimeout(50);
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
  };
  // It was made at the line, which is in the silence at the start.
  await expect(page.getByLabel('End of the region')).toHaveValue('2 s');
  await expect(page.getByText('Has a pause of 1.00 s when it repeats.')).toBeVisible();
  await page.getByRole('button', { name: 'Cut off the silence' }).click();
  await expect(page.getByText('Has a pause')).toBeHidden();
  await expect(page.getByLabel('Start of the region')).toHaveValue(/^(1|0\.99\d*) s$/);
  // A quarter of a wave too long.
  await set('End of the region', '3.0025');
  await set('Start of the region', '2');
  await expect(page.getByText('Clicks when it repeats.')).toBeVisible();
  await page.getByRole('button', { name: /^Move the end by −2\.5 ms$/ }).click();
  await expect(page.getByText('Repeats without a jump.')).toBeVisible();
  await expect(page.getByLabel('End of the region')).toHaveValue('3 s');
  // It is heard from a second before its end on.
  await page.getByRole('button', { name: 'Hear it' }).click();
  await expect(page.getByRole('button', { name: 'Loop', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Pause the region Region 1', exact: true })).toBeVisible();
});

test('regions stay on what they mark when a sound is trimmed, and nodes that play one go on with its new name', async ({ page }) => {
  await create(page, 'Empty');
  await drop(page.getByLabel('Scene view'), { 'song.wav': song() });
  await tab(page, 'Audio');
  await page.locator('.item').filter({ hasText: 'song.wav' }).first().click();
  const wave = page.getByRole('img', { name: 'The sound wave of song.wav' });
  const { x, y, width } = (await wave.boundingBox())!;
  const mark = async (from: number, to: number): Promise<void> => {
    // The line comes with the sound, and nothing can be marked before that.
    await expect(page.locator('.wave .playhead')).toBeVisible();
    await page.mouse.move(x + (from / 8) * width, y + 90);
    await page.mouse.down();
    await page.mouse.move(x + (to / 8) * width, y + 90, { steps: 4 });
    await page.mouse.up();
  };
  await mark(3, 4);
  await page.keyboard.press('m');
  // It gets the focus a frame later.
  await expect(page.getByLabel('Name of the region')).toBeFocused();
  await page.keyboard.type('verse');
  await page.keyboard.press('Enter');

  // A node that plays just this region.
  await tab(page, 'Scene');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Control+Shift+A');
  await page.locator('.palette').getByRole('option', { name: /^Audio emitter/ }).click();
  await pick(page, 'song.wav');
  await page.getByLabel('Region', { exact: true }).selectOption('verse');

  await tab(page, 'Audio');
  await page.getByRole('button', { name: /^Region verse, / }).click();
  await page.getByLabel('Name of the region').fill('chorus');
  await page.keyboard.press('Enter');
  await tab(page, 'Scene');
  await expect(page.getByLabel('Region', { exact: true })).toHaveValue('chorus');
  await tab(page, 'Audio');

  await mark(2, 6);
  await page.getByRole('button', { name: 'Trim to selection' }).click();
  await page.locator('.dialog').getByRole('button', { name: 'Trim' }).click();
  await expect(page.getByRole('button', { name: /^Region chorus, from 1\.0\d to 2\.0\d seconds$/ })).toBeVisible();
});

test('a sound that takes long to load plays once, however often Preview is clicked', async ({ page }) => {
  // Reading a sound for playing takes a second, and what plays is counted.
  await page.addInitScript(() => {
    const { decodeAudioData } = BaseAudioContext.prototype;
    BaseAudioContext.prototype.decodeAudioData = async function (this: BaseAudioContext, ...given) {
      if (this instanceof AudioContext) await new Promise((resolve) => setTimeout(resolve, 1000));
      return decodeAudioData.apply(this, given);
    } as typeof decodeAudioData;
    const sounding = new Set<AudioBufferSourceNode>();
    Object.assign(window, { sounding: () => sounding.size });
    const { start, stop } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (...given) {
      if ((this.buffer?.duration ?? 0) > 0.5) { sounding.add(this); this.addEventListener('ended', () => sounding.delete(this)); }
      start.apply(this, given);
    };
    AudioBufferSourceNode.prototype.stop = function (...given) { stop.apply(this, given); };
  });
  const sounding = (): Promise<number> => page.evaluate(() => (window as unknown as { sounding(): number }).sounding());
  await create(page, 'Empty');
  await drop(page.getByLabel('Scene view'), { 'song.wav': song() });
  await tab(page, 'Audio');
  await page.locator('.item').filter({ hasText: 'song.wav' }).first().click();
  const [preview, pause] = [page.getByRole('button', { name: 'Preview' }), page.getByRole('button', { name: 'Pause', exact: true })];
  const line = page.getByRole('slider', { name: 'Place in song.wav' });
  await expect(line).toHaveAttribute('aria-valuemax', '8');
  await page.getByText('Loop', { exact: true }).click();

  // A second click while it loads takes the first one back, and nothing plays.
  await preview.click();
  await pause.click();
  await page.waitForTimeout(1600);
  expect(await sounding()).toBe(0);
  await expect(preview).toBeVisible();
  // It is loaded now, so another file is needed to try more clicks, also in the list of clips.
  await page.reload();
  await page.getByRole('button', { name: /^Empty .*in this browser/ }).click();
  await tab(page, 'Audio');
  await page.locator('.item').filter({ hasText: 'song.wav' }).first().click();
  await expect(line).toHaveAttribute('aria-valuemax', '8');
  await page.getByText('Loop', { exact: true }).click();
  await preview.click();
  await pause.click();
  await preview.click();
  await page.getByRole('button', { name: 'Pause song.wav', exact: true }).click();
  await page.getByRole('button', { name: 'Play song.wav', exact: true }).click();
  await expect(async () => expect(await sounding()).toBe(1)).toPass();
  await page.waitForTimeout(1200);
  expect(await sounding()).toBe(1);
  // Pause ends it for good, though it repeats.
  await pause.click();
  await expect(async () => expect(await sounding()).toBe(0)).toPass();
  await page.waitForTimeout(500);
  expect(await sounding()).toBe(0);
});

test('a sound that was trimmed is heard as it is now', async ({ page }) => {
  await create(page, 'Rhythm');
  await tab(page, 'Audio');
  await page.locator('.item').filter({ hasText: 'band.wav' }).first().click();
  const line = page.getByRole('slider', { name: 'Place in band.wav' });
  await page.getByRole('button', { name: 'Preview' }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const { x, y, width } = (await page.getByRole('img', { name: 'The sound wave of band.wav' }).boundingBox())!;
  await page.mouse.move(x + width * 0.5, y + 60);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.52, y + 60, { steps: 3 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Trim to selection' }).click();
  await page.locator('.dialog').getByRole('button', { name: 'Trim' }).click();
  await expect(async () => expect(Number(await line.getAttribute('aria-valuemax'))).toBeLessThan(3)).toPass();
  await expect(line).toHaveAttribute('aria-valuenow', '0');
  await page.getByRole('button', { name: 'Preview' }).click();
  // The old one would go on for a minute.
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeHidden({ timeout: 5000 });
  await expect(line).toHaveAttribute('aria-valuenow', '0');
});

test('a scene without anything to see offers what comes first, and copies are pasted beside or below a node', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await create(page, 'Empty');
  const empty = page.getByText('This scene is empty');
  await expect(empty).toBeVisible();
  await page.getByRole('button', { name: 'Add node', exact: true }).click();
  await pick(page, 'Sprite text');
  await expect(empty).toBeHidden();
  const rows = page.locator('.tree .item');
  await expect(rows).toHaveCount(3);
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(rows).toHaveCount(4);
  await item(page, 'MainCamera').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Paste as child' }).click();
  await expect(rows).toHaveCount(5);
  await expect(page.locator('.tree [aria-level="3"]')).toHaveCount(1);
  // The arrows of the Select tool move along one line, and its corners change the size.
  await item(page, 'Text').click();
  const x = page.getByLabel('Position X', { exact: true });
  const before = Number.parseFloat(await x.inputValue());
  const y = await page.getByLabel('Position Y (down)', { exact: true }).inputValue();
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('f');
  await drag(page, [64, 0], [264, 60]);
  await expect(async () => expect(Number.parseFloat(await x.inputValue())).toBeGreaterThan(before)).toPass();
  await expect(page.getByLabel('Position Y (down)', { exact: true })).toHaveValue(y);
});
