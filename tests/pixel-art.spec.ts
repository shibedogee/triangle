/** Pixel art and cameras that draw on textures, in the editor. */
import { expect, type Page, test } from '@playwright/test';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';

let editor: BuiltEditor;
let problems: string[] = [];
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => expect(problems).toEqual([]));

async function create(page: Page, template: string, renderer: string): Promise<void> {
  await page.goto(editor.address);
  await page.getByRole('radio', { name: template }).click();
  await page.getByLabel('Graphics').selectOption(renderer);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
}
const item = (page: Page, name: string) => page.locator('.tree .item').filter({ hasText: new RegExp(`^\\W*${name}(?!\\w)`) }).first();
/** The value that a line of JavaScript has in the running game. */
async function run(page: Page, line: string): Promise<unknown> {
  const field = page.getByLabel('Run a line of JavaScript');
  await field.fill(line);
  await field.press('Enter');
  await page.waitForTimeout(100);
  const answer = await page.locator('.console .line').filter({ hasText: /←/ }).last().innerText();
  return JSON.parse(answer.replace(/^[\s\S]*← ?/, '').trim());
}

for (const renderer of ['webgl2', 'webgpu']) {
  test(`the museum has a small map and a screen for two cameras, with ${renderer}`, async ({ page }) => {
    await create(page, 'Pixel art', renderer);
    await page.keyboard.press('F5');
    await expect(page.getByText('live', { exact: true })).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);
    expect(await run(page, '[Display.width, Display.height, scene.find("Monitor/Screen").sprite.width, scene.find("Monitor/Name").text.text === "Vault"]')).toEqual([320, 180, 5, true]);
    /** A place on the floor that the screen shows, whatever the slime does: 2 m left of its middle and 1.2 m below it. */
    const onScreen = async (): Promise<number[]> => {
      const canvas = page.locator('.game canvas');
      const { width, height } = (await canvas.boundingBox())!;
      const scale = Math.floor(Math.min(width / 320, height / 180));
      const at = [Math.round(width / 2 + (-8.5 - 2 + 6) * 16 * scale), Math.round(height / 2 + (-7.75 + 1.2 + 4.25) * 16 * scale)] as const;
      const file = `data:image/png;base64,${(await canvas.screenshot()).toString('base64')}`;
      return page.evaluate(async ([file, x, y]) => {
        const image = await createImageBitmap(await (await fetch(file)).blob());
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
        context.drawImage(image, 0, 0);
        return [...context.getImageData(x, y, 1, 1).data.subarray(0, 3)];
      }, [file, ...at] as const);
    };
    // Pictures of the page have no canvases of WebGPU.
    if (renderer === 'webgl2') {
      const [red, green, blue] = await onScreen();
      expect(blue!).toBeGreaterThan(green!);
      expect(green!).toBeGreaterThan(red!);
      await page.screenshot({ path: 'test-results/pictures/pixel-art-vault.png' });
    }
    await page.locator('.game canvas').focus();
    await page.keyboard.press('Space', { delay: 80 });
    await page.waitForTimeout(400);
    expect(await run(page, '[scene.find("Monitor/Name").text.text === "Garden", scene.find("Monitor/Screen").sprite.texture === scene.find("GardenCamera").camera.texture]')).toEqual([true, true]);
    if (renderer === 'webgl2') {
      const [, green, blue] = await onScreen();
      expect(green!).toBeGreaterThan(blue!);
    }
    // The body moves by any part of a pixel.
    await page.locator('.game canvas').focus();
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(400);
    await page.keyboard.up('ArrowRight');
    expect(await run(page, 'scene.find("Hero").position.x > -5.5')).toBe(true);
  });
}

test('pixel art is one switch with three parts', async ({ page }) => {
  await create(page, 'Empty', 'webgl2');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const all = page.getByLabel('Draw the game as pixel art');
  const [places, scaling, filter] = [page.getByLabel('Draw everything on whole pixels'), page.getByLabel(/^Only by whole numbers/), page.getByLabel('Texture filter')];
  await expect(places).not.toBeChecked();
  await filter.selectOption('linear');
  await all.check();
  await expect(places).toBeChecked();
  await expect(scaling).toBeChecked();
  await expect(filter).toHaveValue('nearest');
  await expect(page.getByText(/Pixel art looks best with a small resolution/)).toBeVisible();
  await expect(page.getByRole('img', { name: 'Tablet 4:3: 1×, black all around' })).toBeVisible();
  await scaling.uncheck();
  await expect(all).toBeChecked();
  await expect(page.getByRole('img', { name: 'Tablet 4:3: black above and below' })).toBeVisible();
  await page.screenshot({ path: 'test-results/pictures/pixel-art-settings.png' });
  await page.keyboard.press('Control+z');
  await expect(scaling).toBeChecked();
  await page.keyboard.press('Control+z');
  await expect(places).not.toBeChecked();
  await expect(filter).toHaveValue('linear');
});

test('a camera is put on a texture, shown on a sprite, and renamed', async ({ page }) => {
  await create(page, 'Empty', 'webgl2');
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Control+Shift+A');
  await page.locator('.palette input').fill('Camera on a texture');
  await page.locator('.palette input').press('Enter');
  const name = page.getByLabel('Name of the texture');
  await expect(name).toHaveValue('Camera');
  await page.getByText('show it on a new sprite').click();
  await expect(page.getByRole('button', { name: 'Texture', exact: true })).toHaveText(/Camera$/);
  await page.getByTitle('Show its camera').click();
  await name.click();
  await page.waitForTimeout(50);
  await name.fill('small.map');
  await name.press('Enter');
  await expect(name).toHaveValue('small map');
  await expect(page.getByText(/Nothing here shows this texture/)).toHaveCount(0);
  await item(page, 'Camera screen').click();
  await expect(page.getByRole('button', { name: 'Texture', exact: true })).toHaveText(/small map$/);
  // A picture of the interface can choose it as well.
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Control+Shift+A');
  await page.locator('.palette input').fill('An image on the screen');
  await page.locator('.palette input').press('Enter');
  await page.locator('.palette').getByRole('option', { name: /small map/ }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/pictures/camera-texture.png' });
  await page.keyboard.press('F5');
  await expect(page.getByText('live', { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(await run(page, 'scene.find("Picture").texture === "camera:small map" || scene.find("Picture").texture')).toBe(true);
});
