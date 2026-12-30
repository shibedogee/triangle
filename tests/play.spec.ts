/** What is around the running game: its nodes, watched values, one node, how it is doing, and what it has loaded. */
import { expect, type Page, test } from '@playwright/test';
import { zip } from '../packages/export/src/zip.ts';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';

let editor: BuiltEditor;
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());

let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => expect(problems).toEqual([]));

const FILES = {
  'project.triangle': JSON.stringify({ format: 1, name: 'Coins', startScene: 'scenes/main.scene', rendering: { renderer: 'webgl2' }, display: { width: 640, height: 360 } }),
  'scenes/main.scene': JSON.stringify({ format: 1, name: 'Level 1', nodes: [
    { name: 'Camera', camera: { follow: 'Hero' } },
    { name: 'Coins', children: [{ name: 'Coin 1' }, { name: 'Coin 2' }, { name: 'Coin 3' }] },
    { name: 'Hero', position: [1, 2], script: { file: 'hero.ts', props: { speed: 6 } }, body: { type: 'kinematic', shapes: [{ kind: 'circle', radius: 0.5 }] } },
  ] }, null, 2),
  'scenes/two.scene': JSON.stringify({ format: 1, name: 'Level 2', nodes: [{ name: 'Alone' }] }),
  'slime.prefab': JSON.stringify({ format: 1, node: { name: 'Slime' } }),
  'hero.ts': `/** Someone. */
export default class Hero extends Node2D {
  /** Meters per second. */
  @expose speed = 5;
  /** How it looks. */
  @expose({ type: 'color' }) color = 0xff0000;
  grounded = false;
  count = 0;
  readonly mood = new StateMachine({ calm: {}, angry: {} }, 'calm');

  /** Whether the next frame takes long. */
  busy = false;

  override async onReady() { console.log('ready'); await this.scene.preload('slime.prefab'); Debug.watch('coins', () => this.scene.find('Coins')!.children.length); }

  /** Takes a coin, and lets a slime come. */
  take() { this.scene.find('Coin 2')!.destroy(); this.scene.spawn('slime.prefab'); this.mood.go('angry'); }

  override onUpdate() {
    if (!this.busy) return;
    this.busy = false;
    this.scene.spawn('slime.prefab');
    const until = performance.now() + 150;
    while (performance.now() < until) this.count += 1;
  }
}
`,
};

async function start(page: Page, renderer: 'auto' | 'webgl2' = 'webgl2'): Promise<void> {
  const files = { ...FILES, 'project.triangle': JSON.stringify({ ...JSON.parse(FILES['project.triangle']), rendering: { renderer } }) };
  await page.goto(editor.address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles({ name: 'coins.zip', mimeType: 'application/zip', buffer: Buffer.from(await zip(new Map(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)])))) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.locator('.tree .item', { hasText: 'Hero' }).click();
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 });
}
async function run(page: Page, line: string): Promise<void> {
  const field = page.getByLabel('Run JavaScript in the running game');
  await field.fill(line);
  await field.press('Enter');
}
const tree = (page: Page) => page.getByRole('tree', { name: 'Live scene tree' });
const row = (page: Page, name: string) => page.locator('.live-inspector .row').filter({ has: page.locator('.label', { hasText: new RegExp(`^${name}$`) }) });

test('the tree says what the nodes are doing, and which are new or gone', async ({ page }) => {
  await start(page);
  const head = page.locator('.head', { hasText: 'Live scene tree' });
  await expect(head).toContainText('6 nodes');
  await expect(tree(page).locator('.item').first()).toHaveText('Level 1');
  await expect(tree(page).getByRole('treeitem', { name: 'Camera' })).toContainText('following');
  const hero = tree(page).getByRole('treeitem', { name: 'Hero' });
  await expect(hero).toContainText('calm');
  await run(page, 'Hero.take()');
  await expect(hero).toContainText('angry');
  await expect(tree(page).getByRole('treeitem', { name: 'Coins' })).toContainText('2 left');
  await expect(tree(page).getByRole('treeitem', { name: 'Slime' })).toContainText('spawned');
  await expect(head).toContainText('6 nodes');
});

test('values are watched while the game runs, and the next time too', async ({ page }) => {
  await start(page);
  const list = page.locator('.watches .row');
  await expect(list).toHaveText(['coins3']);
  const add = async (text: string): Promise<void> => {
    await page.locator('.watches').getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByLabel('What to watch').fill(text);
    await page.keyboard.press('Enter');
  };
  await add('Hero.position.x');
  await add('Hero.grounded');
  await add('Nobody.name');
  await expect(list).toHaveText(['Hero.position.x1', 'Hero.groundedfalse', 'Nobody.namenot there', 'coins3']);
  await run(page, 'Hero.position.x = -3.02');
  await expect(list.first()).toHaveText('Hero.position.x-3.02');
  // The text can be changed, and an empty one is gone.
  await list.first().getByText('Hero.position.x').click();
  await page.getByLabel('What to watch').fill('Hero.position.y');
  await page.keyboard.press('Enter');
  await expect(list.first()).toHaveText('Hero.position.y2');
  await list.nth(2).hover();
  await list.nth(2).getByRole('button', { name: 'Stop watching Nobody.name' }).click();
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect(list).toHaveText(['Hero.position.y2', 'Hero.groundedfalse', 'coins3']);
});

test('the inspector shows the node that was chosen in the scene, and what is different from it can be kept', async ({ page }) => {
  await start(page);
  await expect(page.locator('.head', { hasText: 'Live inspector' })).toHaveText('Live inspector · Hero');
  await expect(page.getByLabel('Velocity X')).toHaveValue('0.00 m/s');
  const speed = page.locator('.live-inspector').getByLabel('speed', { exact: true });
  await expect(speed).toHaveValue('6');
  await expect(row(page, 'speed')).not.toContainText('was');
  await run(page, "scene.find('Hero').speed = 9");
  await expect(row(page, 'speed')).toContainText('was 6');
  await expect(speed).toHaveClass(/changed/);
  await run(page, 'Hero.color = 0x00ff00');
  await expect(row(page, 'color')).toContainText('was #FF0000');
  // What isn't in the scene file can be changed too.
  await row(page, 'grounded').getByRole('button').click();
  await expect(row(page, 'grounded')).toContainText('true');
  await row(page, 'count').getByRole('button').click();
  await page.locator('.live-inspector').getByLabel('count', { exact: true }).fill('7');
  await page.keyboard.press('Enter');
  await expect(row(page, 'count')).toContainText('7');
  await page.getByLabel('Position Y (down)').focus();
  await page.waitForTimeout(50);
  await page.keyboard.type('4');
  await page.keyboard.press('Enter');
  // The game itself has moved it as well, but that stays in the game.
  await page.getByText('Keep changes').click();
  await expect(page.locator('.toast')).toContainText('Kept in Hero');
  await expect(row(page, 'speed')).not.toContainText('was');
  await page.locator('.top').getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByLabel('speed', { exact: true })).toHaveValue('9');
  await expect(page.getByLabel('Position Y (down)')).toHaveValue('4.00 m');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('speed', { exact: true })).toHaveValue('6');
});

test('long frames, loaded files and new scenes are told with their reasons', async ({ page }) => {
  await start(page);
  const lines = page.locator('.console .line');
  await expect(lines.nth(0)).toHaveText(/^00:00\.\d\dinfoRenderer: WebGL2, 640 × 360, vsync onengine$/);
  await expect(lines.nth(1)).toHaveText(/infoLoaded main\.scene: 6 nodes, 1 bodyengine$/);
  await expect(lines.nth(2)).toHaveText(/inforeadyhero\.ts:14$/);
  await page.waitForTimeout(500);
  await run(page, 'Hero.busy = true');
  await expect(page.locator('.live-inspector .row', { hasText: /spike/ })).toHaveText(/^(One spike: |\d+ spikes, the longest )1[5-9]\d\.\d ms when slime\.prefab first spawned\.$/);
  await run(page, "Scenes.load('scenes/two.scene'), 1");
  await expect(lines.filter({ hasText: 'Loaded two.scene: 1 node, 0 bodies' })).toBeVisible();
  await expect(page.locator('.head', { hasText: 'Live scene tree' })).toContainText('1 node');
  await page.getByRole('tab', { name: 'Network' }).click();
  const files = page.getByRole('table', { name: 'Network' }).getByRole('row');
  await expect(files.filter({ hasText: 'scenes/main.scene' })).toHaveText(/^00:00\.\d\dscenescenes\/main\.scene\d+ B\d+(\.\d)? ms$/);
  await expect(files.filter({ hasText: 'scenes/two.scene' })).toBeVisible();
  await page.getByRole('tab', { name: 'Profiler' }).click();
  await expect(page.locator('.panel', { hasText: 'a frame, the longest' }).getByText('Rendering').first()).toBeVisible();
});

test('levels of the console are hidden and shown, and the frame says whether the game is paused', async ({ page }) => {
  await start(page);
  await run(page, "Debug.warn('careful'), Debug.error('oh no'), 1");
  const lines = page.locator('.console .line');
  await expect(lines.filter({ hasText: /warncareful$/ })).toHaveClass(/warn/);
  await page.getByRole('button', { name: /^Info \d/ }).click();
  await expect(lines).toHaveText([/warncareful$/, /erroroh no$/]);
  await page.getByRole('button', { name: 'Warn 1' }).click();
  await expect(lines).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(lines).toHaveCount(0);
  await expect(page.locator('.game.running')).toBeVisible();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator('.game.paused')).toBeVisible();
  const time = page.locator('.status').getByText(/^Paused/);
  const before = await time.textContent();
  await page.waitForTimeout(1200);
  expect(await time.textContent()).toBe(before);
});

test('the outline around the game is hidden and shown, which moves nothing and is remembered', async ({ page }) => {
  await start(page);
  const frame = page.locator('.game');
  const outline = page.getByRole('button', { name: 'Outline', exact: true });
  const place = () => page.locator('.game canvas').boundingBox();
  const [GREEN, AMBER, NONE] = ['rgb(91, 214, 138)', 'rgb(255, 178, 36)', 'rgba(0, 0, 0, 0)'];
  await expect(outline).toHaveAttribute('aria-pressed', 'true');
  await expect(frame).toHaveCSS('border-top-color', GREEN);
  // All tools are in one row at the width of the design sheet.
  await page.setViewportSize({ width: 1440, height: 900 });
  expect((await page.getByRole('toolbar', { name: 'Play tools' }).boundingBox())!.height).toBeLessThan(40);
  const before = await place();
  await outline.click();
  await expect(outline).toHaveAttribute('aria-pressed', 'false');
  await expect(frame).toHaveCSS('border-top-color', NONE);
  expect(await place()).toEqual(before);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator('.game.paused')).toHaveCSS('border-top-color', NONE);
  // Without an outline, the game fills the whole screen.
  await page.evaluate(() => document.querySelector('.game')!.requestFullscreen());
  await expect(frame).toHaveCSS('border-top-width', '0px');
  await page.evaluate(() => document.exitFullscreen());
  await page.keyboard.press('Shift+F5');
  await expect(frame).toHaveCount(0);
  await page.keyboard.press('F5');
  await expect(page.locator('.game.running')).toHaveCSS('border-top-color', NONE);
  await outline.click();
  await expect(frame).toHaveCSS('border-top-color', GREEN);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(frame).toHaveCSS('border-top-color', AMBER);
});

test('the game opens in a tab of its own, as it is in the editor', async ({ page, context }) => {
  await start(page);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Open in tab' }).click()]);
  const logged = tab.waitForEvent('console', (message) => message.text() === 'ready');
  await expect(tab).toHaveTitle('Coins', { timeout: 20_000 });
  await logged;
  await expect(tab.locator('canvas')).toBeVisible();
});

/** Whatever the editor says: a canvas only gives the kind of context that it was first used with. */
const drawnWith = (page: Page): Promise<string> => page.getByLabel('The running game', { exact: true }).evaluate((canvas: HTMLCanvasElement) => (canvas.getContext('webgl2') === null ? 'WebGPU' : 'WebGL2'));
/** A script that is still loading something when its game ends has a mistake to tell. */
const isReady = (page: Page): Promise<void> => expect(tree(page).getByRole('treeitem', { name: 'Hero' })).toBeVisible().then(() => page.waitForTimeout(200));
const NOT_THERE = 'WebGPU is not available here.';

test('the game is drawn with what was clicked last, also while it still starts', async ({ page }) => {
  await start(page, 'auto');
  const tools = page.getByRole('toolbar', { name: 'Play tools' });
  const isAt = async (name: 'WebGPU' | 'WebGL2'): Promise<void> => {
    const other = name === 'WebGPU' ? 'WebGL2' : 'WebGPU';
    await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 });
    await isReady(page);
    expect(await drawnWith(page)).toBe(name);
    await expect(tools.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    await expect(tools.getByRole('button', { name: other })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.top .pill')).toHaveText(name);
    await expect(page.locator('.console .line', { hasText: 'Renderer: ' })).toHaveText([new RegExp(`Renderer: ${name},`)]);
    // Only one game has run its scripts.
    await expect(page.locator('.console .line', { hasText: /ready/ })).toHaveCount(1);
    await expect(page.getByText('The game has a problem.')).toBeHidden();
    await expect(page.locator('.game canvas')).toHaveCount(1);
  };
  /** Clicks them with so many milliseconds in between, and tells what looked chosen after each. */
  const click = (names: readonly string[], pause: number): Promise<string[]> => tools.evaluate(async (bar, { names, pause }) => {
    const seen: string[] = [];
    for (const name of names) {
      [...bar.querySelectorAll('button')].find((each) => each.textContent === name)!.click();
      await new Promise((resolve) => { setTimeout(resolve, pause); });
      seen.push(`${bar.querySelector('[aria-pressed=true]:is([title^="Draws the game"])')?.textContent} ${document.querySelector('.top .pill')?.textContent}`);
    }
    return seen;
  }, { names, pause });

  await isAt('WebGPU');
  for (const pause of [0, 40]) {
    for (const names of [['WebGL2', 'WebGPU'], ['WebGL2'], ['WebGPU', 'WebGL2'], ['WebGPU', 'WebGL2', 'WebGPU']]) {
      expect(await click(names, pause), `${pause} ms`).toEqual(names.map((name) => `${name} ${name}`));
      await isAt(names.at(-1) as 'WebGPU' | 'WebGL2');
    }
  }

  // A game that is left while its script still loads something has nothing to say in the console of the next one.
  await tools.evaluate(async (bar) => {
    const button = (name: string): HTMLElement => [...bar.querySelectorAll('button')].find((each) => each.textContent === name)!;
    let wasStarting = false;
    const isRunning = new Promise<void>((resolve) => {
      new MutationObserver((_, observer) => { if (document.querySelector('.action.state.starting') !== null) wasStarting = true; else if (wasStarting) { observer.disconnect(); resolve(); } }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    button('WebGL2').click();
    await new Promise((resolve) => { setTimeout(resolve); });
    await isRunning;
    button('WebGPU').click();
  });
  await isAt('WebGPU');
});

test('WebGPU is only called missing where the browser doesn’t have it', async ({ page }) => {
  await start(page, 'auto');
  await isReady(page);
  await page.getByRole('toolbar', { name: 'Play tools' }).getByRole('button', { name: 'WebGL2' }).click();
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await isReady(page);
  expect(await drawnWith(page)).toBe('WebGL2');
  await expect(page.getByText(NOT_THERE)).toBeHidden();
  await page.keyboard.press('Shift+F5');
  await expect(page.getByLabel('Scene view')).toBeVisible();

  // The editor can be told to draw with WebGL2 too.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Editor uses').selectOption('Force WebGL2');
  await expect(page.locator('.top .pill')).toHaveText('WebGL2');
  await page.locator('.tabs').getByText('Scene', { exact: true }).click();
  await expect(page.locator('.status')).toContainText(/WebGL2 .*ms$/);
  await expect(page.getByText(NOT_THERE)).toBeHidden();
});

test('WebGPU is called missing in the scene and in the game of a browser without it', async ({ page }) => {
  await page.addInitScript(() => { delete (Navigator.prototype as { gpu?: unknown }).gpu; });
  await start(page, 'auto');
  await isReady(page);
  await expect(page.getByText(NOT_THERE)).toBeVisible();
  await page.keyboard.press('Shift+F5');
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await expect(page.getByText(NOT_THERE)).toBeVisible();
});
