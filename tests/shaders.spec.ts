import { expect, type Page, test } from '@playwright/test';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';
import { newProject, saveSettings } from './new-project.ts';

let editor: BuiltEditor;
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());

let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => expect(problems).toEqual([]));

type Graphics = 'auto' | 'webgpu' | 'webgl2';

/** Makes a project, and opens its shaders. */
async function openShaders(page: Page, renderer: Graphics, sample?: string, template = 'Empty'): Promise<void> {
  await page.goto(editor.address);
  await newProject(page, template, renderer);
  await page.locator('.tabs').getByText('Shaders', { exact: true }).click();
  if (sample === undefined) return;
  await page.getByRole('button', { name: sample }).click();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-node]').first()).toBeVisible();
}

/** How many pixels of a canvas have something in them. */
const painted = (page: Page, canvas: string): Promise<number> => page.locator(canvas).first().evaluate((element) => {
  const { width, height } = element as HTMLCanvasElement;
  return (element as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, width, height).data.filter((value, index) => index % 4 === 3 && value > 0).length;
});
const isPainted = (page: Page, canvas: string): Promise<void> => expect(async () => expect(await painted(page, canvas)).toBeGreaterThan(1000)).toPass({ timeout: 10_000 });

const ON_GPU = 'canvas[aria-label="Preview on WebGPU"]';
const ON_GL = 'canvas[aria-label="Preview on WebGL2"]';

const code = (page: Page) => page.locator('.cm-content');
/** Everything that is in the text editor of the sheet. */
const written = async (page: Page): Promise<string> => (await page.locator('.cm-line').allInnerTexts()).map((line) => line.replace(/\n$/, '')).join('\n');
const shader = (page: Page, name: string) => page.locator('.panel .item').filter({ hasText: name }).first();
const setGraphics = async (page: Page, name: string): Promise<void> => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('radio', { name: new RegExp(`^${name}`) }).click();
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
};
const toShaders = (page: Page): Promise<void> => page.locator('.tabs').getByText('Shaders', { exact: true }).click();
async function newGlsl(page: Page, name: string, text?: string): Promise<void> {
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /^GLSL text/ }).click();
  await page.getByRole('dialog').getByRole('textbox').fill(`shaders/${name}`);
  await page.keyboard.press('Enter');
  await expect(shader(page, name)).toHaveClass(/selected/);
  if (text !== undefined) await code(page).fill(text);
}

const WORKS = 'uniform float strength; // = 1 [0, 1]\nvec4 apply(vec4 color, vec2 uv) {\n  return vec4(color.a * strength, 0.0, 0.0, color.a);\n}\n';
/** WebGPU has no textures as parameters. */
const ONLY_GL = 'uniform float strength; // = 1 [0, 1]\nuniform sampler2D ramp;\nvec4 twice(sampler2D from, vec2 uv) {\n  return texture(from, uv) * 2.0;\n}\nvec4 apply(vec4 color, vec2 uv) {\n  return twice(ramp, uv) * strength;\n}\n';

/** Which graphics APIs are asked for from now on. */
async function watchApis(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const asked = new Set<string>();
    Object.assign(window, { asked });
    const { requestAdapter } = GPU.prototype;
    GPU.prototype.requestAdapter = function (...options) { asked.add('WebGPU'); return requestAdapter.apply(this, options); };
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...options: Parameters<typeof getContext>) { if (String(options[0]) === 'webgl2') asked.add('WebGL2'); return getContext.apply(this, options); } as typeof getContext;
  });
  return () => page.evaluate(() => [...(window as unknown as { asked: Set<string> }).asked].sort());
}

test.describe('the preview of a shader has the graphics API of the project', () => {
  test('WebGL2 only', async ({ page }) => {
    await openShaders(page, 'webgl2');
    const asked = await watchApis(page);
    await page.getByRole('button', { name: 'Dissolve' }).click();
    await page.keyboard.press('Enter');
    await isPainted(page, ON_GL);
    await isPainted(page, '[data-node=output] canvas');
    await expect(page.locator(ON_GPU)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'WebGPU', exact: true })).toHaveCount(0);
    expect(await asked()).toEqual(['WebGL2']);
    await page.getByRole('button', { name: /^Problems/ }).click();
    await expect(page.getByText('No problems. The shader builds for WebGL2.')).toBeVisible();
  });

  test('WebGPU only', async ({ page }) => {
    await openShaders(page, 'webgpu');
    const asked = await watchApis(page);
    await page.getByRole('button', { name: 'Dissolve' }).click();
    await page.keyboard.press('Enter');
    await isPainted(page, ON_GPU);
    await isPainted(page, '[data-node=output] canvas');
    await expect(page.locator(ON_GL)).toHaveCount(0);
    // The picture for the list of projects is drawn with WebGL2, but not by this sheet.
    expect(await asked()).toContain('WebGPU');
    // Nothing runs GLSL there.
    await expect(page.getByRole('button', { name: /GLSL/ })).toHaveCount(0);
    await page.getByRole('button', { name: /^Problems/ }).click();
    await expect(page.getByText('No problems. The shader builds for WebGPU.')).toBeVisible();
  });

  test('Automatic has both, and it follows the settings', async ({ page }) => {
    await openShaders(page, 'auto', 'Dissolve');
    await isPainted(page, ON_GPU);
    await isPainted(page, ON_GL);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('radio', { name: /^WebGL2 only/ }).click();
    await saveSettings(page);
    await page.locator('.tabs').getByText('Shaders', { exact: true }).click();
    await isPainted(page, ON_GL);
    await expect(page.locator(ON_GPU)).toHaveCount(0);
  });

  test('a browser without WebGPU offers to switch a project that insists on it', async ({ page }) => {
    await page.addInitScript(() => { GPU.prototype.requestAdapter = async () => null; });
    await openShaders(page, 'webgpu', 'Dissolve');
    await page.getByRole('button', { name: 'Switch to Automatic' }).click();
    await isPainted(page, ON_GL);
    // The scene says so too.
    problems = problems.filter((each) => !each.includes('RendererUnavailableError'));
  });
});

test('a shader that is written as text says why it has no graph, and makes a new one beside it', async ({ page }) => {
  await openShaders(page, 'auto', undefined, 'Four languages');
  await expect(shader(page, 'glow.wgsl')).toHaveClass(/selected/);
  await expect(page.locator('.tool')).toContainText('Written as WGSL text, so it has no graph.');
  // Its effect can be seen at once.
  await expect(page.getByLabel('strength', { exact: true })).toHaveValue('0.8');
  await isPainted(page, ON_GL);
  const text = await written(page);
  // All of it can be read in a small window too.
  await page.setViewportSize({ width: 1000, height: 700 });
  expect(await page.locator('.tool').evaluate(({ scrollHeight, clientHeight }) => scrollHeight - clientHeight)).toBe(0);

  await page.getByRole('button', { name: 'New graph' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('shaders/own.wgsl');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-node]').first()).toBeVisible();
  await expect(shader(page, 'own.wgsl')).toContainText('graph');
  await expect(page.locator('.tool')).not.toContainText('no graph');
  await shader(page, 'glow.wgsl').click();
  await expect.poll(() => written(page)).toBe(text);
});

test.describe('GLSL is written by hand in a project for WebGL2 only', () => {
  test('as a new shader, with its mistakes at their lines', async ({ page }) => {
    await openShaders(page, 'webgl2');
    await newGlsl(page, 'red.glsl');
    await expect(shader(page, 'red.glsl')).toContainText('GLSL');
    await expect(page.locator('.tool')).toContainText('Written as GLSL text, so it has no graph.');
    await expect(page.getByRole('button', { name: 'New graph' })).toBeVisible();
    await isPainted(page, ON_GL);
    await expect(page.getByLabel('strength', { exact: true })).toBeVisible();
    await expect(page.locator('.cm-line .cm-lint, .cm-line').filter({ hasText: 'uniform float strength;' })).toBeVisible();
    await code(page).fill(WORKS.replace('color.a * strength', 'colour.a * strength'));
    await expect(page.getByRole('button', { name: 'Problems 1' })).toBeVisible();
    await page.getByRole('button', { name: 'Problems 1' }).click();
    await expect(page.locator('.problems-list .row.error')).toContainText(/colour.*\(line 3, column 15\)/);
    await code(page).fill(WORKS);
    await expect(page.getByText('No problems. The shader builds for WebGL2.')).toBeVisible();
    const red = () => page.locator(ON_GL).evaluate((canvas) => [...(canvas as HTMLCanvasElement).getContext('2d')!.getImageData((canvas as HTMLCanvasElement).width / 2, (canvas as HTMLCanvasElement).height / 2, 1, 1).data]);
    await expect.poll(red).toEqual([255, 0, 0, 255]);
  });

  test('from the GLSL that is made of a graph, and the graph comes back', async ({ page }) => {
    await openShaders(page, 'webgl2', 'Dissolve');
    await page.getByText('Edit the GLSL', { exact: true }).click();
    await expect(shader(page, 'dissolve.wgsl')).toContainText('GLSL');
    const text = await written(page);
    expect(text).toContain('uniform float amount; // = ');
    expect(text).toContain('vec4 apply(vec4 color, vec2 uv) {');
    expect(text).not.toMatch(/void main|triangle/i);
    await isPainted(page, ON_GL);
    await expect(page.locator('[data-node]')).toHaveCount(0);
    await expect(page.locator('.tool')).toContainText('used instead of the graph');
    await expect(page.locator('.tool')).not.toContainText('no graph');

    await page.getByRole('button', { name: 'Back to the graph' }).click();
    await expect(page.locator('[data-node]').first()).toBeVisible();
    await expect(shader(page, 'dissolve.wgsl')).toContainText('graph');
    // Nothing that was written is lost.
    await page.locator('.note').getByRole('button', { name: 'Use it again' }).click();
    await expect.poll(() => written(page)).toBe(text);
  });

  test('and in another project after switching it', async ({ page }) => {
    await openShaders(page, 'auto', 'Dissolve');
    await page.getByText('Edit the GLSL', { exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Switch to WebGL2 only' }).click();
    await expect(shader(page, 'dissolve.wgsl')).toContainText('GLSL');
    await isPainted(page, ON_GL);
    await expect(page.locator(ON_GPU)).toHaveCount(0);
  });
});

test('a shader that only WebGPU can run has a badge, and offers to make the game for that', async ({ page }) => {
  await openShaders(page, 'auto', undefined, 'Four languages');
  await expect(page.locator('.item.shader .only')).toHaveCount(0);
  await code(page).fill('fn apply(color: vec4f, uv: vec2f) -> vec4f {\n  return vec4f(f32(pack4x8unorm(color)));\n}\n');
  // The first check loads the translator.
  await expect(shader(page, 'glow.wgsl')).toContainText('WebGPU only', { timeout: 15_000 });
  await expect(page.locator('.item.shader .only')).toHaveCount(1);
  await page.getByRole('button', { name: /^Problems/ }).click();
  await page.getByRole('button', { name: 'Make the game for WebGPU only' }).click();
  await expect(page.getByText('No problems. The shader builds for WebGPU.')).toBeVisible();
  await expect(page.locator('.item.shader .only')).toHaveCount(0);
});

test.describe('when a project with GLSL by hand is no longer for WebGL2 only', () => {
  test('what WebGPU can run is kept, and the rest is put away and comes back', async ({ page }) => {
    await openShaders(page, 'webgl2', 'Dissolve');
    await page.getByText('Edit the GLSL', { exact: true }).click();
    await expect(code(page)).toBeVisible();
    await code(page).fill(ONLY_GL);
    await newGlsl(page, 'red.glsl', WORKS);
    await newGlsl(page, 'twice.glsl', ONLY_GL);
    await isPainted(page, ON_GL);

    await setGraphics(page, 'Automatic');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('group', { name: 'Kept' }).getByRole('listitem')).toHaveText([/^red\.glsl/]);
    const gone = dialog.getByRole('group', { name: 'Archived' }).getByRole('listitem');
    await expect(gone).toHaveText([/^dissolve\.wgsl.*made from its WGSL/s, /^twice\.glsl.*without the effect/s]);
    // Nothing happens without a yes.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByText('1 unsaved change: Renderer target')).toBeVisible();
    await page.getByRole('button', { name: 'Save settings', exact: true }).click();
    await dialog.getByRole('button', { name: 'Switch and archive 2' }).click();
    await expect(page.getByText('No unsaved changes')).toBeVisible();
    await expect(page.getByRole('radio', { name: /^Automatic/ })).toBeChecked();

    await toShaders(page);
    await shader(page, 'red.glsl').click();
    await isPainted(page, ON_GPU);
    await isPainted(page, ON_GL);
    await expect.poll(() => written(page)).toBe(WORKS);
    await shader(page, 'dissolve.wgsl').click();
    await expect(page.locator('[data-node]').first()).toBeVisible();
    await shader(page, 'twice.glsl').click();
    await expect.poll(() => written(page)).toContain('return color;');
    // The way to the line that WebGPU can't run.
    await page.locator('.note').getByRole('button', { name: 'Open line 3' }).click();
    await expect.poll(() => written(page)).toBe(ONLY_GL);
    await expect(page.locator('.cm-activeLine')).toHaveText('vec4 twice(sampler2D from, vec2 uv) {');

    await setGraphics(page, 'WebGL2 only');
    await expect(dialog.getByRole('listitem')).toHaveText([/^dissolve\.wgsl/, /^twice\.glsl/]);
    await dialog.getByRole('button', { name: 'Switch and bring them back' }).click();
    await toShaders(page);
    for (const name of ['dissolve.wgsl', 'twice.glsl']) {
      await shader(page, name).click();
      await expect.poll(() => written(page)).toBe(ONLY_GL);
      await expect(page.locator('.note')).toHaveCount(0);
    }
  });
});

test('a shader is for sprites or for the whole picture, and is tried on what it is for', async ({ page }) => {
  await openShaders(page, 'webgl2', 'Dissolve', 'Platformer');
  const preview = page.locator('.stage-preview');
  const row = shader(page, 'dissolve.wgsl');
  await expect(row).toHaveText(/graph$/);
  // The sprite stands in the first scene.
  await expect(preview).toHaveAttribute('style', /^background-image: url\("data:image\/webp/);
  await page.getByLabel('Preview background').selectOption('checker');
  await expect(preview).toHaveClass(/checker/);
  await expect(page.locator('.snippet')).toContainText("const fx = this.effects.add(");
  await expect(page.locator('.snippet')).toContainText("fx.set('amount', 0.42);");
  const shape = (): Promise<number> => page.locator(ON_GL).evaluate((canvas) => (canvas as HTMLCanvasElement).width / (canvas as HTMLCanvasElement).height);
  expect(await shape()).toBeCloseTo(1, 1);

  await page.getByLabel('Shader kind').selectOption('screen');
  await expect(row).toHaveText(/graph · screen$/);
  await expect.poll(shape).toBeCloseTo(16 / 9, 1);
  await isPainted(page, ON_GL);
  await expect(page.locator('.snippet')).toContainText('const fx = this.camera.effects.add(');
  // It stays that way when the graph changes, and as text.
  await page.locator('[data-node=step1]').click({ position: { x: 40, y: 10 } });
  await page.getByRole('button', { name: 'Delete node' }).click();
  await expect(page.locator('[data-node=step1]')).toHaveCount(0);
  await expect(row).toHaveText(/graph · screen$/);
  await page.getByRole('button', { name: 'Convert to WGSL text…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Convert to text' }).click();
  await expect(row).toHaveText(/WGSL text · screen$/);
  await expect.poll(() => written(page)).toMatch(/^\/\/ Screen shader\n/);
  await page.getByLabel('Shader kind').selectOption('sprite');
  await expect.poll(() => written(page)).not.toContain('Screen shader');
  await expect(row).toHaveText(/WGSL text$/);
});

test('the zoom of a graph changes with its buttons, and nodes that lead nowhere are named below', async ({ page }) => {
  await openShaders(page, 'webgl2', 'Shine');
  const zoom = page.getByTitle('Show the whole graph');
  const first = Number.parseInt(await zoom.innerText());
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoom).toHaveText(`${(Math.round(first / 10) + 1) * 10}%`);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(zoom).toHaveText(`${(Math.round(first / 10) - 1) * 10}%`);
  await zoom.click();
  await expect(zoom).toHaveText(`${first}%`);
  await page.locator('.library').getByRole('button', { name: /^Noise/ }).click();
  await page.getByRole('button', { name: 'Problems 1' }).click();
  await expect(page.locator('.problems-list .warn')).toContainText('Noise isn’t connected to Output. It is left out of the code.');
  await page.locator('[data-node=output]').click({ position: { x: 40, y: 10 } });
  await page.getByRole('button', { name: 'Show Noise' }).click();
  await expect(page.locator('.section', { hasText: 'Soft random spots' })).toBeVisible();
});
