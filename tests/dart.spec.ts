/** Scripts in Dart in the editor, with Dart's own compiler and language server. `npm run editor:build` makes it. */
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import type { Game } from '../packages/engine/src/runtime/game.ts';
import type { Node2D } from '../packages/engine/src/runtime/node.ts';
import { zip } from '../packages/export/src/zip.ts';
import { toWav } from '../packages/editor/src/project/wav.ts';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';
import { newProject, pickTemplate } from './new-project.ts';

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

const bytes = (value: object | string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));

/** Opens a project whose nodes each have one of the scripts. */
async function open(page: Page, scripts: Readonly<Record<string, string>>, nodes: readonly object[], settings: object = {}, files: Readonly<Record<string, Uint8Array<ArrayBuffer>>> = {}): Promise<void> {
  const project = await zip(new Map(Object.entries({
    'project.triangle': bytes({ format: 1, name: 'Dart', version: '1.0', startScene: 'main.scene', display: { width: 1280, height: 720 }, rendering: { renderer: 'webgl2' }, ...settings }),
    'main.scene': bytes({ format: 1, name: 'Main', nodes: [{ name: 'MainCamera', camera: {} }, ...nodes] }),
    ...Object.fromEntries(Object.entries(scripts).map(([path, text]) => [`scripts/${path}`, bytes(text)])),
    ...files,
  })));
  await page.goto(address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles({ name: 'dart.zip', mimeType: 'application/zip', buffer: Buffer.from(project) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
}
const node = (name: string, file: string, props: object = {}): object => ({ name, script: { file: `scripts/${file}`, props } });
const item = (page: Page, name: string) => page.locator('.tree .item').filter({ hasText: new RegExp(`^\\W*${name}(?!\\w| \\d)`) }).first();
const tab = (page: Page, name: string) => page.locator('.tabs').getByText(name, { exact: true }).click();
const file = (page: Page, name: string) => page.locator('.item').filter({ hasText: name }).first().click();
const lines = (page: Page, text: string) => page.locator('.console .line, .problems-list .row').filter({ hasText: text });

async function play(page: Page): Promise<void> {
  await page.keyboard.press('F5');
  await expect(page.getByText('live', { exact: true })).toBeVisible({ timeout: 20_000 });
}

async function run(page: Page, line: string): Promise<string> {
  const field = page.getByLabel('Run a line of JavaScript');
  await field.fill(line);
  await field.press('Enter');
  const answer = page.locator('.console .line').filter({ hasText: /←/ }).last();
  await expect(answer).toBeVisible();
  await page.waitForTimeout(50);
  return (await answer.innerText()).replace(/^[\s\S]*← ?/, '').trim();
}

interface View { state: { doc: { toString(): string; length: number } }; dispatch(change: object): void; focus(): void }
/** Puts the cursor behind a text, or changes what is there. */
const cursorAfter = (page: Page, text: string, insert?: string): Promise<void> => page.locator('.cm-content').evaluate((element, [words, more]) => {
  const { view } = (element as unknown as { cmTile: { view: View } }).cmTile;
  const at = view.state.doc.toString().indexOf(words!);
  if (at < 0) throw new Error(`There is no "${words}"`);
  const from = at + words!.length;
  view.dispatch({ ...(more !== null && { changes: { from, insert: more } }), selection: { anchor: from + (more ?? '').length }, scrollIntoView: true, userEvent: 'input.type' });
  view.focus();
}, [text, insert ?? null] as const);
const code = (page: Page): Promise<string> => page.locator('.cm-content').evaluate((element) => (element as unknown as { cmTile: { view: View } }).cmTile.view.state.doc.toString());

const ORBIT = `/// Goes around in a circle.
class Orbit extends Node2D {
  /// How fast it goes, in turns per second.
  @Expose(min: 0, max: 4)
  double speed = 0.5;

  /** How often it was hit. */
  @expose
  int hits = 0;

  @override
  void onReady() {
    print('$name is ready, with $hits hits');
  }

  @override
  void onUpdate(double dt) {
    rotation += speed * 2 * pi * dt;
  }

  int hit([int by = 1]) => hits += by;
}
`;
const HUNTER = `import { Orbit } from './orbit.dart';

export default class Hunter extends Orbit {
  override onReady(): void {
    super.onReady();
    this.hit(2);
  }
}
`;

test('a game with scripts in Dart plays, and keeps its values when a script changes', async ({ page }) => {
  await open(page, { 'orbit.dart': ORBIT, 'hunter.ts': HUNTER }, [node('Moon', 'orbit.dart', { speed: 1, hits: 4 }), node('Hunter', 'hunter.ts')]);
  // The comments are the tooltips of the settings, and a whole number goes in whole steps.
  await item(page, 'Moon').click();
  await expect(page.locator('.label[title^="How fast it goes, in turns per second."]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.label[title^="How often it was hit."]')).toBeVisible();
  await play(page);
  await expect(lines(page, 'Moon is ready, with 4 hits')).toHaveCount(1);
  await expect(lines(page, 'Moon is ready')).toContainText('orbit.dart:13');
  await expect(lines(page, 'Hunter is ready, with 0 hits')).toHaveCount(1);
  expect(await run(page, 'scene.find("Hunter").hits')).toBe('2');
  expect(await run(page, 'scene.find("Moon").hit(3)')).toBe('7');
  expect(await run(page, 'scene.find("Moon").rotation > 0')).toBe('true');

  // While the game runs, a new text of the script goes into it.
  await tab(page, 'Script');
  await file(page, 'orbit.dart');
  await cursorAfter(page, 'rotation += speed * 2 * pi * dt;', "\n    if (hits == 7) { hits = 100; print('Changed'); }");
  await page.keyboard.press('Control+s');
  await tab(page, 'Scene');
  await expect(lines(page, 'Changed')).toHaveCount(1, { timeout: 10_000 });
  expect(await run(page, 'scene.find("Moon").hits')).toBe('100');
});

test('the page that the editor exports runs its scripts in Dart, and has the license of Dart in it', async ({ page, context }) => {
  await open(page, { 'orbit.dart': ORBIT, 'hunter.ts': HUNTER }, [node('Moon', 'orbit.dart', { hits: 4 }), node('Hunter', 'hunter.ts')]);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.export-foot').getByRole('button', { name: 'Export', exact: true }).click()]);
  const path = test.info().outputPath('game.html');
  await download.saveAs(path);
  expect(await readFile(path, 'utf8')).toContain('the Dart project authors');
  const game = await context.newPage();
  const failures = await problemsOf(game);
  await game.goto(`file://${path}`);
  await expect.poll(() => game.evaluate(() => (window as { game?: Game }).game?.scene.find('Moon')?.rotation ?? 0)).toBeGreaterThan(0.5);
  expect(await game.evaluate(() => ((window as { game?: Game }).game!.scene.find('Hunter') as Node2D & { hits: number }).hits)).toBe(2);
  expect(failures).toEqual([]);
});

test('sounds are played by their regions in all four languages, and the event of a region is heard', async ({ page }) => {
  const sample = (ending: string): Promise<string> => readFile(new URL(`../packages/incline/samples/music.${ending}`, import.meta.url), 'utf8');
  const typed = await sample('ts');
  const scripts = { 'a.ts': typed, 'b.js': typed.replace('private music!: Voice', 'music = null').replace('override ', '').replace(')!.', ').'), 'c.coffee': await sample('coffee'), 'd.dart': await sample('dart') };
  const audio = { clips: { 'theme.wav': { bpm: 240, regions: { calm: { from: 0, to: 1 }, fight: { from: 1, to: 2 }, drums: { from: 1, to: 2, event: 'drums' }, fanfare: { from: 2, to: 2.5 } } } } };
  const theme = toWav([Float32Array.from({ length: 48_000 * 3 }, (_, index) => 0.1 * Math.sin(index / 20))], 48_000);
  const names = Object.keys(scripts).map((path) => path.split('.')[1]!);
  await open(page, Object.fromEntries(Object.entries(scripts).map(([path, text]) => [path, text.replace('theme.ogg', 'theme.wav')])),
    Object.keys(scripts).map((path, index) => ({ name: names[index], script: { file: `scripts/${path}` }, children: [{ name: 'Lights', visible: false }] })), { audio }, { 'theme.wav': theme });
  await play(page);
  // What was called happens at the next bar, or at the end of a region.
  const heard = (): Promise<string> => run(page, `${JSON.stringify(names)}.map((name) => scene.find(name)).map((node) => [node.music.playing && node.music.region, node.find('Lights').visible].join()).join(' ')`);
  const all = (text: string): string => JSON.stringify(names.map(() => text).join(' '));
  await expect(async () => expect(await heard()).toBe(all('calm,false'))).toPass({ timeout: 5000 });
  await run(page, `${JSON.stringify(names)}.map((name) => scene.find(name).fight()).length`);
  await expect(async () => expect(await heard()).toBe(all('fight,true'))).toPass({ timeout: 5000 });
  await run(page, `${JSON.stringify(names)}.map((name) => scene.find(name).win()).length`);
  await expect(async () => expect(await heard()).toBe(all('false,false'))).toPass({ timeout: 5000 });
});

test('mistakes in Dart are shown at their place, before and while the game runs', async ({ page }) => {
  await open(page, { 'orbit.dart': ORBIT.replace('rotation +=', "if (hits == 9) throw StateError('Too much');\n    rotation +="), 'right.dart': 'class Right extends Node2D {\n  @override\n  void onReady() {\n    ;\n  }\n}\n' }, [node('Moon', 'orbit.dart')]);
  await play(page);
  // An error of the script, with the line that it came from.
  await run(page, 'scene.find("Moon").hits = 9');
  const mistake = lines(page, 'Too much');
  await expect(mistake).toBeVisible();
  await expect(mistake).toContainText('orbit.dart:18');
  problems.length = 0;
  await page.getByRole('toolbar', { name: 'Play tools' }).getByRole('button', { name: 'Stop' }).click();

  // While it is written.
  await tab(page, 'Script');
  await file(page, 'right.dart');
  await cursorAfter(page, 'void onReady() {\n    ', 'positon.x = 3');
  const problem = lines(page, "Undefined name 'positon'");
  await expect(problem).toContainText('right.dart:4:5', { timeout: 20_000 });
  await expect(problem.getByRole('button', { name: 'Quick fix' })).toHaveAttribute('title', "Change to 'position'");
  await problem.getByRole('button', { name: 'Quick fix' }).click();
  await expect(problem).toBeHidden();
  expect(await code(page)).toContain('    position.x = 3;');

  // The build says the same, and the place is one click away.
  await file(page, 'orbit.dart');
  await cursorAfter(page, 'void onUpdate(double dt) {', '\n    spin();');
  await tab(page, 'Scene');
  await page.keyboard.press('F5');
  await expect(page.getByText('The game didn’t start')).toBeVisible({ timeout: 10_000 });
  problems.length = 0;
  await page.getByRole('button', { name: /^Open orbit.dart:\d+$/ }).click();
  await expect(page.locator('.cm-activeLine')).toContainText('spin();');
});

test('the script editor knows Dart', async ({ page }) => {
  await open(page, { 'orbit.dart': ORBIT, 'hunter.ts': HUNTER, 'comet.ts': 'export class Comet extends Node2D {\n  /** How long its tail is. */\n  tail = 1;\n}\n' }, [node('Moon', 'orbit.dart'), node('Hunter', 'hunter.ts')],
    { audio: { clips: { 'a.ogg': { regions: { verse: { from: 0, to: 4 }, chorus: { from: 4, to: 8 } } } } } }, { 'a.ogg': new Uint8Array(1) });
  await tab(page, 'Script');
  await file(page, 'orbit.dart');
  // Colors: of the grammar first, then those of Incline's names.
  await expect(page.locator('.cm-api-class').filter({ hasText: 'Node2D' }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.cm-api-function').filter({ hasText: 'onUpdate' }).first()).toBeVisible();
  await expect(page.locator('.cm-api-property').filter({ hasText: 'rotation' }).first()).toBeVisible();

  // Completion, with help for what is chosen, and a call with what it takes.
  const list = page.locator('.cm-tooltip-autocomplete');
  await cursorAfter(page, 'void onReady() {', '\n    ');
  await page.keyboard.type('drawing.cir');
  await expect(list.getByRole('option').first()).toHaveText(/circle/);
  await page.keyboard.press('Control+Space');
  await expect(page.locator('.cm-completionInfo')).toContainText('A circle.');
  await page.screenshot({ path: 'test-results/pictures/editor-dart.png' });
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await page.keyboard.type('(');
  const hint = page.locator('.cm-hint').filter({ hasText: 'num radius' });
  await expect(hint).toBeVisible();
  await expect(hint.locator('b')).toHaveText('num x');
  await page.keyboard.type('1, 2, 3');
  await cursorAfter(page, 'circle(1, 2, 3)', ';\n    find()');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type("'");
  await expect(list.getByRole('option').filter({ hasText: 'Hunter' })).toBeVisible();
  await page.keyboard.press('Escape');
  await cursorAfter(page, "find('", '');
  await page.keyboard.type('Moon');
  // Also in what a call can be told by name.
  await cursorAfter(page, "find('Moon')", ";\n    final song = Audio.play('a.ogg', loop: true, region: );");
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type("'");
  await expect(list.getByRole('option')).toHaveText([/chorus/, /verse/]);
  await page.keyboard.type('v');
  await expect(list.getByRole('option')).toHaveText([/verse/]);
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await expect.poll(() => code(page)).toContain("region: 'verse');");
  await cursorAfter(page, "region: 'verse');", '\n    song.goTo()');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type("'c");
  await expect(list.getByRole('option')).toHaveText([/chorus/]);
  await page.keyboard.press('Escape');
  await cursorAfter(page, "song.goTo('c')", ';\n    speed  =');
  // A class in another language comes with its import, and with its own members.
  await page.keyboard.type('Come');
  await list.getByRole('option').filter({ hasText: 'Comet' }).first().click();
  await expect.poll(() => code(page)).toMatch(/^import 'comet\.ts';\n\n\/\/\/ Goes around/);
  await page.keyboard.type('().tai');
  await expect(list.getByRole('option').first()).toHaveText(/tail/);
  await expect(page.locator('.cm-completionInfo')).toContainText('How long its tail is.');
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await page.keyboard.type(';');
  await page.getByRole('button', { name: 'Format' }).click();
  await expect.poll(() => code(page)).toContain('    speed = Comet().tail;\n');

  // To where something comes from, also in another language, and in Incline.
  const tabNow = page.locator('span[role=tab][aria-selected=true]');
  await page.keyboard.press('ArrowLeft');
  await cursorAfter(page, 'Comet().ta');
  await page.keyboard.press('F12');
  await expect(tabNow).toContainText('comet.ts');
  await expect(page.locator('.cm-activeLine')).toContainText('tail = 1;');
  await file(page, 'orbit.dart');
  await cursorAfter(page, 'drawing.cir');
  await expect(page.locator('.panel').last()).toContainText('Drawing circle(');
  await page.keyboard.press('F12');
  await expect(tabNow).toContainText('incline.dart');
  await expect(page.locator('.cm-activeLine')).toContainText('Drawing circle(');

  // A new name goes to all languages, and to the scenes.
  await file(page, 'orbit.dart');
  await cursorAfter(page, 'int hi');
  await page.keyboard.press('F2');
  await page.getByRole('dialog').getByRole('textbox').fill('blows');
  await page.keyboard.press('Enter');
  await expect.poll(() => code(page)).toContain('int blows = 0;');
  expect(await code(page)).toContain('=> blows += by;');
  await cursorAfter(page, 'int hi');
  await page.keyboard.press('F2');
  await page.getByRole('dialog').getByRole('textbox').fill('strike');
  await page.keyboard.press('Enter');
  await expect.poll(() => code(page)).toContain('int strike([int by = 1])');
  await file(page, 'hunter.ts');
  await expect.poll(() => code(page)).toContain('this.strike(2);');
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 10_000 });
});

test('a new script in Dart is there with a click, and follows its files', async ({ page }) => {
  await page.goto(address);
  await newProject(page, 'Empty');
  await tab(page, 'Script');
  await page.locator('.languages').getByRole('button', { name: 'Dart', exact: true }).click();
  await page.getByLabel('New script name').fill('ship');
  await page.keyboard.press('Enter');
  await expect.poll(() => code(page)).toContain('class Ship extends Node2D {\n  /// Radians per second.\n  @expose\n  double speed = 1;');
  await page.locator('.languages').getByRole('button', { name: 'Dart', exact: true }).click();
  await page.getByLabel('New script name').fill('fast');
  await page.keyboard.press('Enter');
  await expect.poll(() => code(page)).toContain('class Fast ');
  await expect(page.locator('.cm-api-class').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('No problems found.')).toBeVisible();
});

test('formatting changes the script that it was asked for, also when another one is open by then', async ({ page }) => {
  const other = `/** ${'A long comment. '.repeat(20)}*/\nexport default class Other extends Node2D {}\n`;
  await open(page, { 'untidy.dart': 'class Untidy extends Node2D {\n@override\nvoid onReady( ) { rotation=1; }\n}\n', 'other.ts': other }, [node('A', 'untidy.dart'), node('B', 'other.ts')]);
  await tab(page, 'Script');
  await file(page, 'untidy.dart');
  await expect.poll(() => code(page)).toContain('class Untidy');
  await page.getByRole('button', { name: 'Format' }).click();
  await file(page, 'other.ts');
  await expect.poll(() => code(page)).toBe(other);
  await page.waitForTimeout(3000);
  expect(await code(page)).toBe(other);
  await file(page, 'untidy.dart');
  await expect.poll(() => code(page), { timeout: 20_000 }).toBe('class Untidy extends Node2D {\n  @override\n  void onReady() {\n    rotation = 1;\n  }\n}\n');
});

test('while Dart is loaded, mistakes in the other languages are marked as always', async ({ page }) => {
  let arrive = (): void => {};
  const arrived = new Promise<void>((resolve) => { arrive = resolve; });
  await page.route(/\/dart\/worker\.js/, async (route) => { await arrived; await route.fallback(); });
  await open(page, { 'orbit.dart': ORBIT.replace('double speed', 'double sped'), 'plain.js': 'export default class Plain extends Node2D {\n  speed = 1;\n}\n' }, [node('Moon', 'orbit.dart'), node('Plain', 'plain.js')]);
  await tab(page, 'Script');
  await file(page, 'plain.js');
  await expect(page.getByText('No problems found.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Starting Dart…')).toBeVisible();
  await cursorAfter(page, 'speed = 1;', '\n  onReady() { this.sped.toFixed(); }');
  await expect(lines(page, "'sped' does not exist")).toBeVisible();
  await cursorAfter(page, 'this.sp', 'e');
  await expect(lines(page, "'sped' does not exist")).toBeHidden();
  // Its own marks come when it is there.
  arrive();
  await expect(page.locator('.item').filter({ hasText: 'orbit.dart' }).first()).toHaveText(/orbit\.dart \d+ errors?$/, { timeout: 25_000 });
});

test('a download of Dart that fails can be tried again with a click', async ({ page }) => {
  let isDown = true;
  await page.route(/\/dart\/worker\.js/, (route) => (isDown ? route.fulfill({ status: 502, contentType: 'text/plain; charset=utf-8', body: 'Dart couldn’t be downloaded. Is there an internet connection?' }) : route.fallback()));
  await open(page, { 'orbit.dart': ORBIT }, [node('Moon', 'orbit.dart')]);
  const toast = page.locator('.toast').filter({ hasText: 'Dart couldn’t be loaded' });
  await expect(toast).toContainText('Is there an internet connection?', { timeout: 15_000 });
  await tab(page, 'Script');
  await expect(page.locator('.head').getByText('Dart couldn’t be loaded')).toBeVisible();
  problems.length = 0;
  isDown = false;
  await toast.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.head').getByText('Dart couldn’t be loaded')).toBeHidden();
  await file(page, 'orbit.dart');
  await expect(page.locator('.cm-api-class').first()).toBeVisible({ timeout: 20_000 });
  problems.length = 0;
});

/** Lets the editor think that Dart isn't on this computer. `install` is what the server says about the download. */
async function withoutDart(page: Page, install: readonly string[], place: 'missing' | 'old' = 'missing'): Promise<{ readonly downloads: () => number }> {
  let count = 0;
  let isThere = false;
  await page.route(/\/dart\/state\.json/, (route) => route.fulfill({ json: isThere ? 'here' : place }));
  await page.route(/\/dart\/install$/, (route) => {
    const body = install[Math.min(count, install.length - 1)]!;
    count += 1;
    isThere = body.endsWith('"done"');
    return route.fulfill({ body });
  });
  await page.route(/\/dart\/worker\.js/, (route) => { if (!isThere) throw new Error('Dart is loaded without a yes'); return route.fallback(); });
  return { downloads: () => count };
}
const DONE = '[20000000,40000000]\n"done"';

test('a template with a script in Dart asks before Dart is downloaded, and makes nothing after a no', async ({ page }) => {
  const { downloads } = await withoutDart(page, ['[0,40000000]\n{"error":"Is there an internet connection?"}', DONE]);
  await page.goto(address);
  await pickTemplate(page, /^Menu/);
  await expect(page.getByRole('radiogroup', { name: 'Templates' }).getByRole('radio', { name: /Needs Dart, a download of 40 MB/ })).toHaveCount(5);
  const create = page.getByRole('button', { name: 'Create project' });
  await create.click();
  const dialog = page.getByRole('dialog', { name: '“Menu” needs Dart' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(create).toBeEnabled();
  await expect(page.getByRole('heading', { name: 'Templates' })).toBeVisible();
  expect(downloads()).toBe(0);
  // What goes wrong is told in the same place, and the next click tries again.
  await create.click();
  await dialog.getByRole('button', { name: 'Download and create project' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Is there an internet connection?');
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
  expect(downloads()).toBe(2);
  // From then on nobody is asked again.
  await play(page);
});

test('the first script in Dart asks before Dart is downloaded, and isn’t made after a no', async ({ page }) => {
  // An update of Triangle can need another version than the one that is there.
  const { downloads } = await withoutDart(page, [DONE], 'old');
  await open(page, { 'plain.js': 'export default class Plain extends Node2D {}\n' }, [node('Plain', 'plain.js')]);
  await tab(page, 'Script');
  const make = async (): Promise<void> => {
    await page.locator('.languages').getByRole('button', { name: 'Dart', exact: true }).click();
    await page.getByRole('button', { name: /^Create scripts\// }).click();
  };
  const scripts = page.locator('.item').filter({ hasText: '.dart' });
  await make();
  const dialog = page.getByRole('dialog', { name: 'script.dart needs Dart' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(scripts).toHaveCount(0);
  expect(downloads()).toBe(0);
  await make();
  await dialog.getByRole('button', { name: 'Download and create script' }).click();
  await expect(scripts).toHaveCount(1);
  await expect(page.locator('.cm-api-class').first()).toBeVisible({ timeout: 20_000 });
  await make();
  await expect(scripts).toHaveCount(2);
  expect(downloads()).toBe(1);
});

test('a project with scripts in Dart can be opened without Dart, and gets it later with a click', async ({ page }) => {
  const { downloads } = await withoutDart(page, [DONE]);
  const opened = open(page, { 'orbit.dart': ORBIT }, [node('Moon', 'orbit.dart', { speed: 1 })]);
  const dialog = page.getByRole('dialog', { name: '“Dart” needs Dart' });
  await dialog.getByRole('button', { name: 'Open without Dart' }).click();
  await opened;
  await page.keyboard.press('F5');
  await expect(page.getByText('The game didn’t start')).toBeVisible();
  expect(downloads()).toBe(0);
  problems.length = 0;
  await page.getByRole('button', { name: 'Download Dart…' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Download and use it' }).click();
  // The game that didn't start begins by itself.
  await expect(page.getByText('live', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(lines(page, 'Moon is ready, with 0 hits')).toHaveCount(1);
});

test('what checks scripts starts with the editor, and Dart only where it needs no download', async ({ page }) => {
  let place = 'online';
  await page.route(/\/dart\/state\.json/, (route) => route.fulfill({ json: place }));
  const asked: string[] = [];
  page.on('request', (request) => void asked.push(new URL(request.url()).pathname.replace(/^.*?(?=dart\/|[^/]*$)/, '')));
  await page.goto(address);
  await expect.poll(() => asked).toContain('types.json');
  await page.waitForTimeout(1500);
  expect(asked).not.toContain('dart/worker.js');
  place = 'here';
  await page.reload();
  await expect.poll(() => asked, { timeout: 15_000 }).toContain('dart/sdk.tar');
  await expect(page.getByRole('button', { name: 'Create project' })).toBeVisible();
});
