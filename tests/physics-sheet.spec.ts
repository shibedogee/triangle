/** The Physics sheet: the list of bodies, shapes and joints of one of them, what collides, and the simulation without scripts. */
import { expect, type Locator, type Page, test } from '@playwright/test';
import { zip } from '../packages/export/src/zip.ts';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';

let editor: BuiltEditor;
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());

let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => expect(problems).toEqual([]));

const box = (width: number, height: number, more = {}) => ({ kind: 'box', width, height, ...more });
const coin = (number: number, x: number) => ({ name: `Coin ${number}`, prefab: 'coin.prefab', position: [x, -2] });
const NODES = [
  { name: 'Camera', camera: {} },
  { name: 'Hero', position: [0, 0], body: { fixedRotation: true, shapes: [box(1, 1, { category: 'Player' })] }, script: { file: 'hero.ts' } },
  { name: 'Ground', position: [0, 4], body: { type: 'static', shapes: [box(18, 1, { category: 'World' })] } },
  { name: 'Hill', position: [-6, 2], body: { type: 'static', shapes: [{ kind: 'chain', points: [[-2, 0], [2, 0]], category: 'World' }] } },
  { name: 'Lift', position: [6, 0], body: { type: 'kinematic', shapes: [box(2, 0.5, { category: 'World' }), { kind: 'circle', radius: 0.25, offset: [0, 1] }] } },
  { name: 'Walker', position: [3, 0], mover: { radius: 0.5, height: 2 } },
  { name: 'Coins', children: [coin(1, -4), coin(2, -3), coin(3, -2)] },
  { name: 'Lamp', position: [-8, -4] },
];
const FILES = {
  'project.triangle': JSON.stringify({ format: 1, name: 'Bodies', startScene: 'main.scene', rendering: { renderer: 'webgl2' }, display: { width: 640, height: 360 } }),
  'main.scene': JSON.stringify({ format: 1, name: 'Main', nodes: NODES }),
  'coin.prefab': JSON.stringify({ format: 1, node: { name: 'Coin', body: { type: 'static', shapes: [{ kind: 'circle', radius: 0.4, trigger: true, category: 'Pickup' }] } } }),
  'hero.ts': `/** Someone. */
export default class Hero extends Node2D {
  override onReady() { this.position.x = 100; }
}
`,
};

async function open(page: Page): Promise<void> {
  await page.goto(editor.address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles({ name: 'bodies.zip', mimeType: 'application/zip', buffer: Buffer.from(await zip(new Map(Object.entries(FILES).map(([path, text]) => [path, new TextEncoder().encode(text)])))) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await tab(page, 'Physics');
  await expect(stat(page, 'Bodies')).toHaveText('7');
}
const tab = (page: Page, name: string) => page.locator('.tabs').getByText(name, { exact: true }).click();
const bodies = (page: Page): Locator => page.getByRole('list', { name: 'Bodies' }).getByRole('listitem');
const body = (page: Page, name: string): Locator => bodies(page).filter({ hasText: new RegExp(`^${name}`) });
const stat = (page: Page, name: string): Locator => page.locator('.measured > div').filter({ has: page.getByText(name, { exact: true }) }).locator('div').last();
const status = (page: Page): Locator => page.locator('.status');
const time = (page: Page): Locator => page.locator('.transport .mono').first();
const tool = (page: Page, name: string): Locator => page.getByRole('toolbar', { name: 'Physics tools' }).getByRole('button', { name, exact: true });
const field = (page: Page, name: string): Locator => page.getByLabel(name, { exact: true });

async function type(page: Page, name: string, text: string): Promise<void> {
  await field(page, name).focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

/** The nodes of the scene file once it is saved. */
const saved = (page: Page, path = 'main.scene'): Promise<any> => page.evaluate(async (path) => {
  const promised = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error!); });
  const files = (await promised(indexedDB.open('triangle-editor'))).transaction('files').objectStore('files');
  const key = (await promised(files.getAllKeys())).find((each) => (each as string[])[1] === path)!;
  const { node, nodes } = JSON.parse(new TextDecoder().decode(await promised(files.get(key))));
  return node ?? Object.fromEntries(nodes.map((each: { name: string }) => [each.name, each]));
}, path);
const expectSaved = async (page: Page, name: string, expected: Record<string, unknown>): Promise<void> => {
  await expect(async () => expect((await saved(page))[name]).toMatchObject(expected)).toPass({ timeout: 8_000 });
};

/** Puts a body into the middle of the picture, with 200 pixels for a meter. What it returns drags there, in meters from it. */
async function closeUp(page: Page, name: string): Promise<(from: readonly [number, number], to: readonly [number, number], key?: string) => Promise<void>> {
  await body(page, name).dblclick();
  const { x, y, width, height } = (await page.getByLabel('Scene view').boundingBox())!;
  const move = ([across, down]: readonly [number, number], steps = 1) => page.mouse.move(x + width / 2 + across * 200, y + height / 2 + down * 200, { steps });
  return async (from, to, key) => {
    await move(from);
    if (key !== undefined) await page.keyboard.down(key);
    await page.mouse.down();
    await move(to, 5);
    await page.mouse.up();
    if (key !== undefined) await page.keyboard.up(key);
  };
}

test('all bodies are listed, with those that are alike as one', async ({ page }) => {
  await open(page);
  await expect(page.locator('.head', { hasText: 'Bodies in main' })).toContainText('7');
  await expect(bodies(page)).toHaveText(['Heroboxdynamic', 'Groundboxstatic', 'Hillchainstatic', 'Lift2 shapeskinematic', 'Walkercapsulemover', 'Coin ×3circlestatic']);
  await body(page, 'Coin').click();
  await expect(bodies(page)).toHaveCount(9);
  await body(page, 'Coin 2').click();
  await expect(page.locator('.head', { hasText: 'Body · Coin 2' })).toBeVisible();
  await expect(page.locator('.badge.editing')).toContainText('Editing Coin 2 › Body');
  // Clicking the group folds it, also with one of them selected.
  await body(page, 'Coin ×3').click();
  await expect(bodies(page)).toHaveCount(6);
  await expect(page.getByText('Select a body on the left or in the picture.')).toBeVisible();
  await body(page, 'Walker').click();
  await expect(field(page, 'Radius')).toHaveValue('0.5 m');
  await page.getByText('Back to scene').click();
  await expect(page.getByRole('treeitem', { name: 'Walker' })).toHaveAttribute('aria-selected', 'true');
});

test('the matrix switches which categories collide, in the scene and in prefabs', async ({ page }) => {
  await open(page);
  const cell = (label: string) => page.getByRole('button', { name: label, exact: true });
  await expect(page.locator('.matrix button')).toHaveCount(16);
  await cell('Player collides with Pickup').click();
  await expect(cell('Pickup ignores Player')).toBeVisible();
  await expectSaved(page, 'Hero', { body: { shapes: [{ collidesWith: ['Default', 'Player', 'World'] }] } });
  expect((await saved(page, 'coin.prefab')).body.shapes[0].collidesWith).not.toContain('Player');
  await body(page, 'Hero').click();
  await expect(page.getByRole('button', { name: 'Pickup', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Pickup', exact: true }).click();
  // The other side still leaves it out.
  await expect(cell('Player ignores Pickup')).toBeVisible();
  await cell('Player ignores Pickup').click();
  await expect(cell('Player collides with Pickup')).toBeVisible();
  await field(page, 'Category').selectOption('New category…');
  await page.keyboard.type('Boss');
  await page.keyboard.press('Enter');
  await expect(cell('Boss collides with Pickup')).toBeVisible();
  await expectSaved(page, 'Hero', { body: { shapes: [{ kind: 'box', category: 'Boss' }] } });
});

test('bodies fall without scripts, step by step or at a quarter of the speed, and are put back', async ({ page }) => {
  await open(page);
  await expect(time(page)).toHaveText('0.00 s · step 0');
  await expect(stat(page, 'Awake')).toHaveText('0');
  await tool(page, 'Box').isDisabled();
  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await expect(time(page)).toHaveText('0.02 s · step 1');
  await expect(stat(page, 'Awake')).toHaveText(/[1-9]/);
  await page.getByRole('button', { name: 'Simulate' }).click();
  await expect(status(page)).toContainText('Physics preview running');
  await expect(stat(page, 'Contacts')).toHaveText('1', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Simulate' }).click();
  await expect(status(page)).toContainText('Physics preview paused');
  // Neither the script nor the simulation has changed the scene.
  await body(page, 'Hero').click();
  await tab(page, 'Scene');
  await expect(field(page, 'Position X')).toHaveValue('0.00 m');
  await expect(field(page, 'Position Y (down)')).toHaveValue('0.00 m');
  await tab(page, 'Physics');
  await expect(time(page)).toHaveText('0.00 s · step 0');
  // The bar has room for 6 seconds.
  const bar = page.getByRole('progressbar', { name: 'Time' });
  const { x, y, width, height } = (await bar.boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(time(page)).toHaveText(/^(2\.9\d|3\.0\d) s · step 1[78]\d$/);
  await page.mouse.click(x + width / 6, y + height / 2);
  await expect(time(page)).toHaveText(/^(0\.9\d|1\.0\d) s/);
  await field(page, 'Speed').selectOption('0.25×');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('button', { name: 'Simulate' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'Simulate' }).click();
  expect(Number.parseFloat((await time(page).textContent())!)).toBeGreaterThan(0.1);
  expect(Number.parseFloat((await time(page).textContent())!)).toBeLessThan(0.5);
  // Where a node is comes from the scene, so it can't be moved from where it fell.
  const drag = await closeUp(page, 'Hero');
  await drag([0.2, 0.1], [0.7, 0.1]);
  const toast = page.locator('.toast', { hasText: 'The simulation has moved the bodies' });
  await toast.getByRole('button', { name: 'Reset' }).click();
  await expect(time(page)).toHaveText('0.00 s · step 0');
});

test('a shape is edited with the mouse and with numbers', async ({ page }) => {
  await open(page);
  const drag = await closeUp(page, 'Hero');
  await expect(tool(page, 'Box')).toHaveAttribute('aria-pressed', 'true');
  await drag([0.5, 0], [1, 0]);
  await expect(field(page, 'Width')).toHaveValue('1.50 m');
  await expect(field(page, 'Offset X')).toHaveValue('0.25 m');
  await expect(field(page, 'Mass')).toHaveValue('1.50 kg (auto)');
  await page.keyboard.press('Control+z');
  await expect(field(page, 'Width')).toHaveValue('1.00 m');
  // Alt moves the shape in its node, wherever it is taken.
  await drag([0.2, 0.2], [0.2, 0.7], 'Alt');
  await expect(field(page, 'Offset X')).toHaveValue('0.00 m');
  await expect(field(page, 'Offset Y')).toHaveValue('0.50 m');
  await type(page, 'Offset Y', '0');
  await type(page, 'Mass', '3');
  await expect(field(page, 'Density')).toHaveValue('3.0 kg/m²');
  await expect(field(page, 'Mass')).toHaveValue('3.00 kg');
  await tool(page, 'Circle').click();
  await expect(field(page, 'Shape kind')).toHaveValue('circle');
  await type(page, 'Radius', '0.25');
  await page.getByRole('button', { name: 'Shape', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Capsule' }).click();
  await expect(page.locator('.section', { hasText: 'Shape 2 of 2' })).toBeVisible();
  await expect(tool(page, 'Capsule')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'The one before' }).click();
  await expect(page.locator('.section', { hasText: 'Shape 1 of 2' })).toBeVisible();
  await page.getByRole('button', { name: 'Take this shape out' }).click();
  await expect(page.locator('.section', { hasText: 'Shape 1 of 1' })).toBeVisible();
  await expect(field(page, 'Shape kind')).toHaveValue('capsule');
  await tool(page, 'Chain').click();
  await expect(field(page, 'Shape kind')).toHaveValue('chain');
});

test('a chain gets another corner where it is double-clicked, and loses it the same way', async ({ page }) => {
  await open(page);
  await body(page, 'Hill').dblclick();
  const vertices = page.locator('.row', { hasText: 'Vertices' }).locator('.mono');
  await expect(vertices).toHaveText('2');
  const { x, y, width, height } = (await page.getByLabel('Scene view').boundingBox())!;
  await page.mouse.dblclick(x + width / 2, y + height / 2);
  await expect(vertices).toHaveText('3');
  await expectSaved(page, 'Hill', { body: { shapes: [{ points: [[-2, 0], [0, 0], [2, 0]] }] } });
  await page.mouse.dblclick(x + width / 2, y + height / 2);
  await expect(vertices).toHaveText('2');
});

test('joints are made in the sheet, hold in the simulation, and are in the scene file', async ({ page }) => {
  await open(page);
  await body(page, 'Hero').click();
  await expect(page.getByText('None on this body. Kinds: revolute, distance, prismatic, weld, wheel, mouse.')).toBeVisible();
  await page.getByRole('button', { name: 'Joint', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Distance' }).click();
  const joint = page.getByRole('group', { name: 'Joint 1' });
  await expect(joint.getByLabel('In the world Y')).toHaveValue('-2.00 m');
  await expect(stat(page, 'Joints')).toHaveText('1');
  await page.getByRole('button', { name: 'Simulate' }).click();
  await expect(time(page)).toHaveText(/^1\.\d/, { timeout: 10_000 });
  await expect(stat(page, 'Contacts')).toHaveText('0');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await joint.getByLabel('Joint kind').selectOption('Revolute');
  await joint.getByLabel('Held by').selectOption('Lift');
  await joint.getByLabel('Has limits').check();
  await type(page, 'Upper limit', '90');
  await expect(joint.getByLabel('Lower limit')).toHaveValue('-35°');
  await joint.getByLabel('Has a motor').check();
  await expect(joint.getByLabel('Motor strength')).toHaveValue('10 N·m');
  await expectSaved(page, 'Hero', { body: { joints: [{ kind: 'revolute', b: 'Lift', motor: { speed: 1, maxTorque: 10 }, limits: [-0.6109, 1.5708].map((each) => expect.closeTo(each, 3)) }] } });
  // The other one says who holds it.
  await body(page, 'Lift').click();
  await expect(page.locator('.row', { hasText: 'holds it with a revolute joint' })).toContainText('Hero');
  await page.locator('.row', { hasText: 'holds it with a revolute joint' }).getByText('Hero').click();
  await expect(page.locator('.head', { hasText: 'Body · Hero' })).toBeVisible();
  // A joint goes on with the new name of a node.
  await body(page, 'Lift').click();
  await tab(page, 'Scene');
  await page.getByRole('treeitem', { name: 'Lift' }).click();
  await page.keyboard.press('F2');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Elevator');
  await page.keyboard.press('Enter');
  await expectSaved(page, 'Hero', { body: { joints: [{ b: 'Elevator' }] } });
  await tab(page, 'Physics');
  await body(page, 'Hero').click();
  await joint.getByRole('button', { name: 'Take this joint out' }).click();
  await expect(joint).toBeHidden();
  await expect(async () => expect((await saved(page)).Hero.body.joints).toBeUndefined()).toPass();
});

test('a joint that has lost its other body says so, and offers what is there', async ({ page }) => {
  await open(page);
  await body(page, 'Hero').click();
  await page.getByRole('button', { name: 'Joint', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Weld' }).click();
  const joint = page.getByRole('group', { name: 'Joint 1' });
  await joint.getByLabel('Held by').selectOption('Lift');
  await body(page, 'Lift').click();
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Delete');
  const problem = page.locator('.badge.problems');
  await expect(problem).toContainText('Lift');
  await expect(stat(page, 'Bodies')).toHaveText('6');
  await problem.getByRole('button').first().click();
  await expect(page.locator('.head', { hasText: 'Body · Hero' })).toBeVisible();
  await joint.getByLabel('Held by').selectOption('Ground');
  await expect(problem).toBeHidden();
  await expect(stat(page, 'Joints')).toHaveText('1');
});

test('nodes get a body here, and one place of a prefab can differ from it', async ({ page }) => {
  await open(page);
  await tab(page, 'Scene');
  await page.getByRole('treeitem', { name: 'Lamp' }).click();
  await tab(page, 'Physics');
  await expect(page.getByText('It has no body.')).toBeVisible();
  await tool(page, 'Circle').click();
  await expect(body(page, 'Lamp')).toHaveText('Lampcircledynamic');
  await expect(stat(page, 'Bodies')).toHaveText('8');
  await body(page, 'Coin').click();
  await body(page, 'Coin 1').click();
  await expect(page.locator('.badge.editing')).toContainText('changes only this one, open the prefab');
  await type(page, 'Radius', '0.8');
  await expect(async () => {
    const [first, second] = (await saved(page)).Coins.children;
    expect(first.body.shapes).toEqual([{ kind: 'circle', radius: 0.8, trigger: true, category: 'Pickup' }]);
    expect(second.body).toBeUndefined();
  }).toPass();
  // It is no longer like the others, but still one of them by its name.
  await body(page, 'Coin 2').click();
  await expect(field(page, 'Radius')).toHaveValue('0.40 m');
  await page.locator('.badge.editing').getByText('open the prefab').click();
  await expect(page.locator('.head', { hasText: 'Bodies in coin' })).toBeVisible();
});

test('the settings of the world are those of the project', async ({ page }) => {
  await open(page);
  await expect(field(page, 'Gravity Y')).toHaveValue('9.81 m/s²');
  await type(page, 'Gravity Y', '0');
  await page.getByRole('button', { name: 'Simulate' }).click();
  await expect(time(page)).toHaveText(/^0\.[5-9]/);
  await expect(stat(page, 'Contacts')).toHaveText('0');
  await page.getByText('Project settings', { exact: true }).click();
  await expect(page.locator('.project-settings')).toBeVisible();
});

test('the sheet works while the game runs', async ({ page }) => {
  await open(page);
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 });
  await tab(page, 'Physics');
  await expect(stat(page, 'Bodies')).toHaveText('7');
  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await expect(time(page)).toHaveText('0.02 s · step 1');
  await tab(page, 'Scene');
  await expect(page.getByRole('tree', { name: 'Live scene tree' })).toContainText('Hero');
});

test('what isn’t available is gray, stays so below the pointer, and can’t be changed', async ({ page }) => {
  await open(page);
  const mass = field(page, 'Mass');
  await body(page, 'Hero').click();
  await expect(mass).toBeEnabled();
  await expect(mass).toHaveCSS('opacity', '1');
  await body(page, 'Ground').click();
  await expect(mass).toBeDisabled();
  await expect(mass).toHaveCSS('opacity', '0.45');
  await expect(mass).toHaveCSS('cursor', 'default');
  const { x, y, width, height } = (await mass.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 60, y + height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(mass).toHaveValue('');
  await tab(page, 'Audio');
  const solo = page.getByRole('button', { name: 'Solo' }).first();
  await expect(solo).toBeDisabled();
  const border = await solo.evaluate((element) => getComputedStyle(element).borderColor);
  await solo.hover({ force: true });
  await expect(solo).toHaveCSS('border-color', border);
});
