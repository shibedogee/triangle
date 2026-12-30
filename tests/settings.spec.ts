/** The project settings: what is changed there holds once it is saved. */
import { expect, type Page, test } from '@playwright/test';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';
import { newProject, saveSettings } from './new-project.ts';

let editor: BuiltEditor;
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());
let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => expect(problems).toEqual([]));

const open = async (page: Page, template = 'Platformer'): Promise<void> => {
  await page.goto(editor.address);
  await newProject(page, template, 'webgl2');
  await toSettings(page);
};
const toSettings = (page: Page): Promise<void> => page.getByRole('button', { name: 'Settings', exact: true }).click();
const tab = (page: Page, name: string): Promise<void> => page.locator('.tabs').getByText(name, { exact: true }).click();
const status = (page: Page) => page.locator('.settings-foot [role=status]');
const inList = (page: Page, name: string) => page.locator('.project-settings nav').getByRole('button', { name });

test('changes are listed with their sections, can be undone, and hold once they are saved', async ({ page }) => {
  await open(page);
  await expect(status(page)).toHaveText('No unsaved changes');
  await expect(page.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  await page.getByLabel('Anti-aliasing').selectOption('MSAA 4×');
  await page.getByLabel('Frame rate cap').selectOption('60');
  await expect(status(page)).toHaveText('2 unsaved changes: Anti-aliasing, Frame rate cap');
  await expect(page.locator('.project-settings nav button', { has: page.locator('.dot-of') })).toHaveText([/^Display/, /^Rendering/]);
  await page.keyboard.press('Control+z');
  await expect(status(page)).toHaveText('1 unsaved change: Anti-aliasing');
  await page.keyboard.press('Control+Shift+z');
  await expect(page.getByLabel('Frame rate cap')).toHaveValue('60');
  await page.keyboard.press('Control+s');
  await expect(status(page)).toHaveText('No unsaved changes');
  await page.reload();
  await page.getByRole('button', { name: /^Platformer .*in this browser/ }).click();
  await toSettings(page);
  await expect(page.getByLabel('Anti-aliasing')).toHaveValue('on');
  await expect(page.getByLabel('Frame rate cap')).toHaveValue('60');

  await inList(page, 'Rendering').click();
  await page.getByRole('button', { name: 'Reset section to defaults' }).click();
  await expect(status(page)).toHaveText('3 unsaved changes: Renderer target, Anti-aliasing, Background color');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await toSettings(page);
  await expect(page.getByRole('radio', { name: /^WebGL2 only/ })).toBeChecked();
});

test('whoever leaves with changes is told how to save them, also when the project is closed', async ({ page }) => {
  await open(page);
  await page.getByLabel('Snap sprites to whole pixels').check();
  await tab(page, 'Scene');
  const toast = page.locator('.toast', { hasText: 'The settings are not saved yet' });
  await expect(toast).toContainText('1 unsaved change: Pixel snapping');
  await toSettings(page);
  await expect(toast).toHaveCount(0);
  await expect(page.getByLabel('Snap sprites to whole pixels')).toBeChecked();
  await tab(page, 'Script');
  await toast.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.locator('.toast', { hasText: 'Saved the settings' })).toBeVisible();
  await toSettings(page);
  await expect(status(page)).toHaveText('No unsaved changes');
  await page.getByLabel('Version', { exact: true }).fill('2.0');
  await page.keyboard.press('Enter');
  await page.getByTitle('All projects').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: /^Platformer .*in this browser/ }).click();
  await toSettings(page);
  await expect(page.getByLabel('Version', { exact: true })).toHaveValue('2.0');
});

test('the search finds settings by their names and by other words for them', async ({ page }) => {
  await open(page);
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  await search.fill('fps');
  await expect(page.locator('.project-settings nav button')).toHaveText(['Display']);
  await expect(page.locator('.setting')).toHaveCount(1);
  await expect(page.getByLabel('Frame rate cap')).toBeVisible();
  await search.fill('nothing like this');
  await expect(page.getByText('No setting has “nothing like this” in its name.')).toBeVisible();
  await search.press('Escape');
  await expect(page.locator('.project-settings nav button')).toHaveCount(10);
  // The list follows what is in view.
  await inList(page, 'Version control').click();
  await expect(page.getByText('This project is kept in the browser.', { exact: false })).toBeInViewport();
  await page.locator('.project-settings .page').evaluate((element) => { element.scrollTo(0, 0); });
  await expect(inList(page, 'Rendering')).toHaveAttribute('aria-current', 'true', { timeout: 3000 });
});

test('bindings are added by pressing them, and shown as on a keyboard', async ({ page }) => {
  await open(page);
  const row = (name: string) => page.locator('.action-row', { has: page.getByRole('button', { name, exact: true }) });
  await expect(row('move_x').locator('.binding')).toHaveText(['A / D', '← / →', 'Gamepad left stick X']);
  await row('jump').getByRole('button', { name: 'Binding' }).click();
  await page.keyboard.press('KeyK');
  await expect(row('jump').locator('.binding').last()).toHaveText('K');
  await row('move_x').getByRole('button', { name: 'Binding' }).click();
  await page.keyboard.press('KeyJ');
  await page.keyboard.press('KeyL');
  await expect(row('move_x').locator('.binding')).toHaveText(['A / D', '← / →', 'J / L', 'Gamepad left stick X']);
  await row('jump').getByRole('button', { name: 'Binding' }).click();
  await row('jump').getByTitle('Others').click();
  await page.getByRole('menuitem', { name: 'Touch: tap right half' }).click();
  await expect(row('jump').locator('.binding').last()).toHaveText('Touch: tap right half');
  await row('jump').locator('.binding').first().click();
  await saveSettings(page);
  await page.keyboard.press('F5');
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 20_000 });
});

test('languages that are not in use are not offered, and relaxed checks mark less', async ({ page }) => {
  await open(page, 'Top-down');
  await expect(page.locator('.setting', { hasText: 'Languages in use' }).getByLabel('TS')).toBeDisabled();
  await page.locator('.setting', { hasText: 'Languages in use' }).getByLabel('Dart').uncheck();
  await saveSettings(page);
  await tab(page, 'Script');
  await expect(page.locator('.languages button')).toHaveText(['TypeScript', 'JavaScript', 'CoffeeScript']);
  await page.locator('.item', { hasText: 'player.ts' }).click();
  await page.locator('.cm-content .cm-line', { hasText: 'export default' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('twice(count) { return count * 2; }');
  const marks = page.locator('.cm-lintRange-error');
  await expect(marks).not.toHaveCount(0, { timeout: 30_000 });
  await toSettings(page);
  await page.getByLabel('TypeScript checks').selectOption('Relaxed');
  await saveSettings(page);
  await tab(page, 'Script');
  await expect(marks).toHaveCount(0, { timeout: 15_000 });
});

test('the editor shows the branch and what is not committed of a project in a folder', async ({ page }) => {
  await page.addInitScript(() => { Object.assign(window, { showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('games', { create: true }) }); });
  await page.goto(editor.address);
  const form = page.getByRole('form', { name: 'New project' });
  await form.getByRole('radio', { name: 'Empty' }).click();
  await form.getByRole('button', { name: 'Choose folder…' }).click();
  await expect(form.getByLabel('Folder on this computer')).toHaveValue('games');
  await form.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await toSettings(page);
  await expect(page.getByText('The folder of the project has no git repository.')).toBeAttached();
  // What `git init` makes, before the first commit.
  await page.evaluate(async () => {
    const folder = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('games')).getDirectoryHandle('.git', { create: true });
    await folder.getDirectoryHandle('objects', { create: true });
    await (await folder.getDirectoryHandle('refs', { create: true })).getDirectoryHandle('heads', { create: true });
    const writer = await (await folder.getFileHandle('HEAD', { create: true })).createWritable();
    await writer.write('ref: refs/heads/moon\n');
    await writer.close();
  });
  await page.getByLabel('Version', { exact: true }).fill('1.1');
  await page.keyboard.press('Enter');
  await saveSettings(page);
  await expect(page.getByText(/^· \d+ uncommitted changes$/)).toBeAttached();
  await expect(page.locator('.changed-files')).toContainText('project.triangle');
  await tab(page, 'Scene');
  await expect(page.locator('.status')).toContainText(/moon · \d+ uncommitted/);
  await page.getByTitle('All projects').click();
  await expect(page.getByRole('list', { name: 'Projects' }).getByRole('listitem').first()).toContainText(/\d+ uncommitted changes/);
});
