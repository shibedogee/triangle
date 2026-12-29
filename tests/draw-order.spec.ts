/** The draw order in the editor: a whole number in the inspector, the settings and the timeline, also in projects that had fractions. */
import { expect, type Page, test } from '@playwright/test';
import { zip } from '../packages/export/src/zip.ts';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';
import { image } from './scene/scene.ts';

let editor: BuiltEditor;
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());

let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => { expect(problems).toEqual([]); });

const DOT = Uint8Array.from(image(`${'a'.repeat(8)}\n`.repeat(8), { a: [90, 200, 255, 255] }));
const text = (value: object): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(value));

async function open(page: Page, z: number): Promise<void> {
  const box = (name: string, order: number) => ({ name, z: order, sprite: { texture: 'dot.png', size: [2, 2] } });
  const files = await zip(new Map([
    ['project.triangle', text({ format: 1, name: 'Order', startScene: 'scenes/main.scene', rendering: { renderer: 'webgl2' }, layers: [{ name: 'World', z: 10 }] })],
    ['scenes/main.scene', text({ format: 1, name: 'Main', nodes: [box('Hat', z), box('Head', 1)] })],
    ['dot.png', DOT],
  ]));
  await page.goto(editor.address);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open zip…' }).click();
  await (await chooser).setFiles({ name: 'order.zip', mimeType: 'application/zip', buffer: Buffer.from(files) });
  await expect(page.getByLabel('Scene view')).toBeVisible();
}
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const select = (page: Page, name: string): Promise<void> => page.locator('.tree .item, .item').filter({ hasText: name }).first().click();

test('in the inspector and the settings, what is typed is rounded and stops at the limits', async ({ page }) => {
  await open(page, 3);
  await select(page, 'Hat');
  const order = field(page, 'Draw order');
  const type = async (given: string): Promise<void> => {
    await order.click();
    // The field selects its text one frame after it gets the focus.
    await page.waitForTimeout(100);
    await order.fill(given);
    await page.keyboard.press('Enter');
  };
  await expect(order).toHaveValue('3');
  for (const [given, kept] of [['4.6', '5'], ['99999', '32767'], ['-99999', '-32768'], ['7/2', '4']] as const) {
    await type(given);
    await expect(order).toHaveValue(kept);
  }
  // The arrows go by one, also with Alt, which means a tenth elsewhere.
  await order.focus();
  await page.waitForTimeout(100);
  await page.keyboard.press('ArrowUp');
  await expect(order).toHaveValue('5');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(order).toHaveValue('6');
  await page.keyboard.press('Enter');
  if (process.env.SHOTS !== undefined) await page.screenshot({ path: `${process.env.SHOTS}/inspector.png` });

  await page.getByRole('button', { name: 'Settings' }).first().click();
  const layer = field(page, 'Draw order of the layer');
  await layer.scrollIntoViewIfNeeded();
  await layer.click();
  await page.waitForTimeout(100);
  await layer.fill('12.5');
  await page.keyboard.press('Enter');
  await expect(layer).toHaveValue('13');
  if (process.env.SHOTS !== undefined) await page.screenshot({ path: `${process.env.SHOTS}/settings.png` });
});

test('a project with fractions is converted when it is opened, and says so', async ({ page }) => {
  await open(page, 0.5);
  await expect(page.locator('.toast')).toContainText('Draw orders are whole numbers now. Those of the project were all multiplied by the same number, so it looks as before.');
  await select(page, 'Hat');
  await expect(field(page, 'Draw order')).toHaveValue('1');
  await select(page, 'Head');
  await expect(field(page, 'Draw order')).toHaveValue('2');
});
