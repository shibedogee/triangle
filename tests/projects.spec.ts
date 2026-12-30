import { expect, type Locator, type Page, test } from '@playwright/test';
import { type BuiltEditor, problemsOf, serveEditor } from './built-editor.ts';
import { saveSettings } from './new-project.ts';
import { PNG } from './render/png.ts';

/** The list of projects, which is the first page of the editor. */
let editor: BuiltEditor;
test.beforeAll(async () => { editor = await serveEditor(); });
test.afterAll(() => editor.close());
let problems: string[] = [];
test.beforeEach(async ({ page }) => { problems = await problemsOf(page); });
test.afterEach(() => expect(problems).toEqual([]));

interface Entry { id: string; name: string; opened?: number; category?: { name: string; color: string }; deleted?: number; picture?: string }

const HOUR = 3_600_000;
const text = (value: object): string => JSON.stringify(value);

/** Puts projects into the browser as an older editor has left them, and opens the page. */
async function keep(page: Page, entries: readonly Entry[]): Promise<void> {
  await page.goto(editor.address);
  await expect(page.getByRole('heading', { name: 'New project' })).toBeVisible();
  await page.evaluate(async ({ entries, now }) => {
    const db = await new Promise<IDBDatabase>((resolve) => { const request = indexedDB.open('triangle-editor', 1); request.onsuccess = () => resolve(request.result); });
    const change = db.transaction(['projects', 'files'], 'readwrite');
    for (const [index, { id, name, ...rest }] of entries.entries()) {
      change.objectStore('projects').put({ id, name, kind: 'browser', opened: now - index * 3_600_000, renderer: 'auto', ...rest });
      const files = {
        'project.triangle': JSON.stringify({ format: 1, name, version: '1.0', startScene: 'main.scene', display: { width: 640, height: 360, background: '#FF0000' }, id: 'my-saves' }),
        'main.scene': JSON.stringify({ format: 1, name: 'Main', nodes: [{ name: 'MainCamera', camera: {} }, { name: 'Words', text: { text: name, size: 2 } }] }),
      };
      for (const [path, content] of Object.entries(files)) change.objectStore('files').put(new TextEncoder().encode(content), [id, path]);
    }
    await new Promise<void>((resolve) => { change.oncomplete = () => resolve(); });
    db.close();
  }, { entries, now: Date.now() - 60_000 });
  await page.reload();
}

const many = (count: number, more: (index: number) => Partial<Entry> = () => ({})): Entry[] => Array.from({ length: count }, (_, index) => ({ id: `p${index + 1}`, name: 'My game', ...more(index) }));
const cards = (page: Page): Locator => page.getByRole('list', { name: 'Projects' }).getByRole('listitem');
const names = (page: Page): Promise<string[]> => cards(page).locator('b').allInnerTexts();
const tick = (page: Page, index: number, options = {}): Promise<void> => cards(page).nth(index).getByRole('checkbox').click(options);
const bar = (page: Page): Locator => page.getByRole('toolbar', { name: 'Selected projects' });
const choose = async (card: Locator, entry: string): Promise<void> => {
  await card.getByTitle(/^More about/).click();
  await card.page().getByRole('menuitem', { name: entry }).click();
};
const stored = (page: Page): Promise<{ projects: Entry[]; files: Record<string, string> }> => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((resolve) => { const request = indexedDB.open('triangle-editor', 1); request.onsuccess = () => resolve(request.result); });
  const get = <T>(store: string, what: 'getAll' | 'getAllKeys'): Promise<T> => new Promise((resolve) => { const request = db.transaction(store).objectStore(store)[what](); request.onsuccess = () => resolve(request.result as T); });
  const [projects, keys, values] = [await get<Entry[]>('projects', 'getAll'), await get<[string, string][]>('files', 'getAllKeys'), await get<Uint8Array[]>('files', 'getAll')];
  db.close();
  return { projects, files: Object.fromEntries(keys.map((key, index) => [key.join('/'), new TextDecoder().decode(values[index])])) };
});
/** The color in the middle of the left edge of a card's picture. */
const colorOf = (card: Locator): Promise<number[]> => card.locator('img').evaluate(async (image: HTMLImageElement) => {
  await image.decode();
  const context = new OffscreenCanvas(image.naturalWidth, image.naturalHeight).getContext('2d')!;
  context.drawImage(image, 0, 0);
  return [...context.getImageData(4, image.naturalHeight >> 1, 1, 1).data.slice(0, 3)];
});

test('the first page shows eight projects, and the rest can be searched and sorted', async ({ page }) => {
  await keep(page, many(33, (index) => ({ name: `Game ${index + 1}` })));
  await expect(cards(page)).toHaveCount(8);
  expect((await names(page))[0]).toBe('Game 1');
  await page.getByRole('button', { name: 'See all 33 projects…' }).click();
  await expect(page.getByRole('heading', { name: 'All projects' })).toBeVisible();
  await expect(cards(page)).toHaveCount(33);
  await page.getByLabel('Sort by').selectOption('Name');
  expect((await names(page)).slice(0, 3)).toEqual(['Game 1', 'Game 2', 'Game 3']);
  await page.getByLabel('Search projects').fill('game 3');
  await expect(cards(page)).toHaveCount(7);
  await page.getByLabel('Search projects').fill('nothing like it');
  await expect(page.getByText('No project fits.')).toBeVisible();
  // Escape empties the search first, and then goes back.
  await page.keyboard.press('Escape');
  await expect(cards(page)).toHaveCount(33);
  await page.getByRole('heading', { name: 'All projects' }).click();
  await page.keyboard.press('Escape');
  await expect(cards(page)).toHaveCount(8);
  await expect(page.getByRole('heading', { name: 'New project' })).toBeVisible();
});

test('eight projects are all there, without a way to more', async ({ page }) => {
  await keep(page, many(8));
  await expect(cards(page)).toHaveCount(8);
  await expect(page.getByRole('button', { name: /^See all/ })).toHaveCount(0);
});

test('projects from before get their pictures, and nothing else about them changes', async ({ page }) => {
  await keep(page, many(3));
  const before = await stored(page);
  await expect(cards(page).locator('img')).toHaveCount(3);
  // It has the background of the project, which is red.
  const [red, green, blue] = await colorOf(cards(page).first());
  expect(red).toBeGreaterThan(240);
  expect(Math.max(green!, blue!)).toBeLessThan(20);
  const after = await stored(page);
  expect(after.files).toEqual(before.files);
  expect(after.projects.map(({ picture: _picture, ...rest }) => rest)).toEqual(before.projects);
});

test('several projects are renamed by a pattern, also in their files, and undo brings the names back', async ({ page }) => {
  await keep(page, many(12));
  await page.getByRole('button', { name: 'See all 12 projects…' }).click();
  await tick(page, 1);
  await tick(page, 3, { modifiers: ['Shift'] });
  await expect(bar(page)).toContainText('3 selected');
  await bar(page).getByRole('button', { name: 'Rename…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename 3 projects' });
  await expect(dialog.locator('input')).toHaveValue('My game');
  await dialog.locator('input').fill('Platformer');
  await expect(dialog).toContainText('Platformer 1, Platformer 2, Platformer 3');
  await dialog.locator('input').press('Enter');
  await expect(page.locator('.toast', { hasText: 'Renamed 3 projects' })).toBeVisible();
  expect((await names(page)).slice(0, 5)).toEqual(['My game', 'Platformer 1', 'Platformer 2', 'Platformer 3', 'My game']);
  const { files } = await stored(page);
  // All the rest of the file stays.
  expect(JSON.parse(files['p3/project.triangle']!)).toEqual({ format: 1, name: 'Platformer 2', version: '1.0', startScene: 'main.scene', display: { width: 640, height: 360, background: '#FF0000' }, id: 'my-saves' });
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => names(page)).toEqual(Array(12).fill('My game'));
  expect(JSON.parse((await stored(page)).files['p3/project.triangle']!).name).toBe('My game');
});

test('a project that is open in another window keeps its name', async ({ page, context }) => {
  await keep(page, many(1));
  const other = await context.newPage();
  await other.goto(editor.address);
  await other.getByRole('button', { name: /^My game .*in this browser/ }).click();
  await expect(other.getByLabel('Scene view')).toBeVisible();
  await choose(cards(page).first(), 'Rename…');
  await page.getByRole('dialog').locator('input').fill('Other');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('it is open in another window');
  expect((await stored(page)).projects[0]!.name).toBe('My game');
});

test('projects are sorted into categories with colors, which filter the list and can be changed', async ({ page }) => {
  await keep(page, many(10));
  await tick(page, 0);
  await tick(page, 1);
  await bar(page).getByRole('button', { name: 'Category…' }).click();
  await page.getByLabel('New category').fill('Jams');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(cards(page).nth(0).locator('.label')).toHaveText('Jams');
  await expect(cards(page).nth(0).locator('.dot')).toHaveCSS('background-color', 'rgb(255, 178, 36)');
  // Another one gets another color.
  await page.keyboard.press('Escape');
  await expect(bar(page)).toBeHidden();
  await choose(cards(page).nth(2), 'Category…');
  await page.getByLabel('New category').fill('Tests');
  await page.keyboard.press('Enter');
  await expect(cards(page).nth(2).locator('.dot')).toHaveCSS('background-color', 'rgb(76, 201, 240)');
  const chips = page.getByRole('group', { name: 'Categories' });
  await expect(chips.getByRole('button')).toHaveText(['All10', 'Jams2', 'Tests1', 'No category7']);
  await chips.getByRole('button', { name: 'Jams' }).click();
  await expect(cards(page)).toHaveCount(2);
  await chips.getByTitle('Change the category Jams').click();
  await page.getByRole('menuitem', { name: 'Change the color…' }).click();
  await page.getByRole('radio', { name: '#FF6B6B' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  for (const index of [0, 1]) await expect(cards(page).nth(index).locator('.dot')).toHaveCSS('background-color', 'rgb(255, 107, 107)');
  await chips.getByTitle('Change the category Jams').click();
  await page.getByRole('menuitem', { name: 'Rename the category…' }).click();
  await page.getByRole('dialog').locator('input').fill('Game jams');
  await page.keyboard.press('Enter');
  // It stays the filter under its new name.
  await expect(chips.getByRole('button', { name: 'Game jams', exact: false }).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(cards(page)).toHaveCount(2);
  await page.reload();
  await expect(cards(page).nth(0).locator('.label')).toHaveText('Game jams');
  // All that is known of the project is still there after it was open.
  await page.getByRole('button', { name: /^My game .*in this browser/ }).first().click();
  await page.getByTitle('All projects').click();
  await expect(cards(page).nth(0).locator('.label')).toHaveText('Game jams');
  await chips.getByRole('button', { name: 'Tests' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Take it off all projects' }).click();
  await expect(chips.getByRole('button')).toHaveText(['All10', 'Game jams2', 'No category8']);
});

test('deleting asks once, says how many, and can be taken back for 30 days', async ({ page }) => {
  const now = Date.now();
  await keep(page, [...many(9), { id: 'recent', name: 'Nearly gone', opened: now - 40 * 24 * HOUR, deleted: now - 29.5 * 24 * HOUR }, { id: 'old', name: 'Long gone', opened: now - 40 * 24 * HOUR, deleted: now - 31 * 24 * HOUR }]);
  await expect(page.getByRole('button', { name: 'See all 9 projects…' })).toBeVisible();
  // What was deleted more than 30 days ago is gone, with its files.
  const kept = await stored(page);
  expect(kept.projects.map(({ id }) => id)).not.toContain('old');
  expect(Object.keys(kept.files).filter((path) => path.startsWith('old/'))).toEqual([]);
  await tick(page, 0);
  await bar(page).getByRole('button', { name: 'Select all 8' }).click();
  await bar(page).getByRole('button', { name: 'Delete…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete 8 projects?' });
  await expect(dialog).toContainText('You can restore them for 30 days');
  await dialog.getByRole('button', { name: 'Delete 8 projects' }).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator('.toast')).toContainText('Deleted 8 projects');
  await page.getByRole('button', { name: 'Recently deleted (9)' }).click();
  await expect(cards(page)).toHaveCount(9);
  await expect(cards(page).last()).toContainText('· 1 day left');
  await choose(cards(page).first(), 'Restore');
  await expect(cards(page)).toHaveCount(8);
  await tick(page, 0);
  await bar(page).getByRole('button', { name: 'Delete for good…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete for good' }).click();
  await expect(cards(page)).toHaveCount(7);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(cards(page)).toHaveCount(2);
  expect((await stored(page)).projects).toHaveLength(9);
  // The restored one still opens.
  await cards(page).first().getByRole('button', { name: /My game/ }).first().click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
});

test('undo after deleting brings all of them back', async ({ page }) => {
  await keep(page, many(3));
  await tick(page, 0);
  await page.keyboard.press('Control+a');
  await expect(bar(page)).toContainText('3 selected');
  await page.keyboard.press('Delete');
  await page.getByRole('button', { name: 'Delete 3 projects' }).click();
  await expect(cards(page)).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(cards(page)).toHaveCount(3);
});

test('new projects are named after their template, and get a picture that follows what is changed', async ({ page }) => {
  await page.goto(editor.address);
  const name = page.getByLabel('Name', { exact: true });
  await expect(name).toHaveValue('Platformer');
  for (const wanted of ['Top-down', 'Top-down 2']) {
    await page.getByRole('radio', { name: 'Top-down' }).click();
    await expect(name).toHaveValue(wanted);
    await page.getByRole('button', { name: 'WebGL2 only' }).click();
    await page.getByRole('button', { name: 'Create project' }).click();
    await expect(page.getByLabel('Scene view')).toBeVisible();
    // It is made at the beginning, and not only when the project is closed.
    await expect.poll(async () => (await stored(page)).projects.find((info) => info.name === wanted)?.picture?.slice(0, 11)).toBe('data:image/');
    await page.getByTitle('All projects').click();
    await expect(cards(page).first()).toContainText(wanted);
  }
  await expect(cards(page)).toHaveCount(2);
  const [first, second] = [cards(page).nth(0), cards(page).nth(1)];
  const before = await first.locator('img').getAttribute('src');
  expect(await second.locator('img').getAttribute('src')).toBe(before);
  // The floor is hidden, and the project is closed right away.
  await first.getByRole('button', { name: /^Top-down 2/ }).first().click();
  await page.locator('.tree .item', { hasText: 'Floor' }).click();
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Delete');
  await page.getByTitle('All projects').click();
  await expect(first).toContainText('Top-down 2');
  expect(await first.locator('img').getAttribute('src')).not.toBe(before);
  expect(await second.locator('img').getAttribute('src')).toBe(before);
});

test('a project can be renamed in its settings, and the list says so', async ({ page }) => {
  await keep(page, many(1));
  await cards(page).first().getByRole('button', { name: /^My game/ }).first().click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Better name');
  await page.keyboard.press('Enter');
  await saveSettings(page);
  await page.getByTitle('All projects').click();
  await expect(cards(page).first()).toContainText('Better name');
});

/** An image that is green on the left and blue on the right. */
const twoColors = (width: number, height: number): Buffer =>
  PNG(width, height, Array.from({ length: width * height }, (_, at) => (at % width < width / 2 ? [0, 255, 0, 255] : [0, 0, 255, 255])).flat());

test('an own picture is cropped, stays when the project changes, and can be taken away again', async ({ page }) => {
  await keep(page, many(1));
  const card = cards(page).first();
  await expect(card.locator('img')).toHaveCount(1);
  const automatic = await card.locator('img').getAttribute('src');
  const chooser = page.waitForEvent('filechooser');
  await choose(card, 'Choose a picture…');
  await (await chooser).setFiles({ name: 'two.png', mimeType: 'image/png', buffer: twoColors(400, 112) });
  const dialog = page.getByRole('dialog', { name: 'Picture of My game' });
  await expect(dialog).toBeVisible();
  // To the right end, so that only blue is left.
  const box = (await dialog.locator('.cropper').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 600, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await dialog.getByRole('button', { name: 'Use picture' }).click();
  await expect(dialog).toBeHidden();
  const isBlue = async (): Promise<void> => {
    const [red, green, blue] = await colorOf(card);
    expect(blue).toBeGreaterThan(235);
    expect(Math.max(red!, green!)).toBeLessThan(25);
  };
  await isBlue();
  await card.getByRole('button', { name: /^My game/ }).first().click();
  await page.locator('.tree .item', { hasText: 'Words' }).click();
  await page.getByLabel('Scene view').focus();
  await page.keyboard.press('Shift+ArrowDown');
  await page.getByTitle('All projects').click();
  await isBlue();
  await choose(card, 'Use the automatic picture');
  // The automatic one has gone on in the meantime.
  await expect(async () => expect((await colorOf(card))[0]).toBeGreaterThan(235)).toPass();
  expect(await card.locator('img').getAttribute('src')).not.toBe(automatic);
});

test('a whole image that is higher than wide gets edges at the sides', async ({ page }) => {
  await keep(page, many(1));
  const card = cards(page).first();
  const chooser = page.waitForEvent('filechooser');
  await choose(card, 'Choose a picture…');
  await (await chooser).setFiles({ name: 'high.png', mimeType: 'image/png', buffer: twoColors(90, 161) });
  await page.getByLabel('Zoom').focus();
  await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: 'Whole image' }).click();
  await page.getByRole('button', { name: 'Use picture' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  const [red, green, blue] = await colorOf(card);
  expect([red! < 40, green! < 40, blue! < 50]).toEqual([true, true, true]);
});

test('a file that is no image is refused with its name', async ({ page }) => {
  await keep(page, many(1));
  const chooser = page.waitForEvent('filechooser');
  await choose(cards(page).first(), 'Choose a picture…');
  await (await chooser).setFiles({ name: 'words.png', mimeType: 'image/png', buffer: Buffer.from(text({ no: 'image' })) });
  await expect(page.locator('.toast')).toContainText('words.png is no image that this browser can read');
  expect(problems.splice(0).length).toBeGreaterThan(0);
});

/** The private folder of the page stands in for one that someone picks. */
const withFolders = (page: Page): Promise<unknown> => page.addInitScript(() => {
  const state = window as unknown as { picks: string[]; showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> };
  state.picks = ['games'];
  state.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(state.picks[0]!, { create: true });
});
const filesIn = (page: Page, path: string): Promise<Record<string, string>> => page.evaluate(async (path) => {
  let at = await navigator.storage.getDirectory();
  for (const name of path.split('/')) at = await at.getDirectoryHandle(name);
  const found: Record<string, string> = {};
  const visit = async (folder: FileSystemDirectoryHandle, before: string): Promise<void> => {
    for await (const [name, entry] of (folder as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      if (entry.kind === 'directory') await visit(entry as FileSystemDirectoryHandle, `${before}${name}/`);
      else found[before + name] = await (await (entry as FileSystemFileHandle).getFile()).text();
    }
  };
  await visit(at, '');
  return found;
}, path);

test('a new project goes into a folder of its own, with the language, the resolution and the file for git that were asked for', async ({ page }) => {
  await withFolders(page);
  await page.goto(editor.address);
  await page.evaluate(async () => { await (await (await navigator.storage.getDirectory()).getDirectoryHandle('games', { create: true })).getDirectoryHandle('older', { create: true }); });
  const form = page.getByRole('form', { name: 'New project' });
  const folder = form.getByLabel('Folder on this computer');
  await expect(folder).toBeDisabled();
  await form.getByRole('button', { name: 'Choose folder…' }).click();
  await expect(folder).toHaveValue('games/platformer');
  await form.getByLabel('Name', { exact: true }).fill('Moon Hopper');
  await expect(folder).toHaveValue('games/moon-hopper');
  await folder.fill('games/2026/hopper');
  await form.getByRole('button', { name: 'CoffeeScript' }).click();
  await form.getByRole('button', { name: 'WebGL2 only' }).click();
  await form.getByLabel('Game resolution').selectOption('Custom…');
  await form.getByLabel('Width in pixels').fill('640');
  await form.getByLabel('Height in pixels').fill('360');
  await form.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
  const files = await filesIn(page, 'games/2026/hopper');
  expect(files['.gitignore']).toBe('build/\ndist/\n');
  const project = JSON.parse(files['project.triangle']!);
  expect(project).toMatchObject({ name: 'Moon Hopper', display: { width: 640, height: 360 }, rendering: { renderer: 'webgl2' }, scripting: { language: 'coffee' } });
  // Half as many pixels show the same as before.
  const camera = JSON.parse(files[project.startScene]!).nodes.find((node: { camera?: object }) => node.camera !== undefined);
  expect(camera.camera.zoom).toBe(0.5);
  await page.locator('.tabs').getByText('Script', { exact: true }).click();
  await expect(page.locator('.languages').getByRole('button', { name: 'CoffeeScript' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByTitle('All projects').click();
  await expect(cards(page).first()).toContainText('…/hopper');
  await expect(cards(page).first()).toContainText('WebGL2');
});

test('a project whose folder is gone says so, and is found again or taken off the list', async ({ page }) => {
  await withFolders(page);
  await page.goto(editor.address);
  const form = page.getByRole('form', { name: 'New project' });
  await form.getByRole('radio', { name: 'Empty' }).click();
  await form.getByRole('button', { name: 'Choose folder…' }).click();
  await expect(form.getByLabel('Folder on this computer')).toHaveValue('games');
  await form.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.getByTitle('All projects').click();
  await expect(cards(page).first()).toContainText('…/games');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const [from, to] = [await root.getDirectoryHandle('games'), await root.getDirectoryHandle('moved', { create: true })];
    const copy = async (source: FileSystemDirectoryHandle, target: FileSystemDirectoryHandle): Promise<void> => {
      for await (const [name, entry] of (source as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (entry.kind === 'directory') { await copy(entry as FileSystemDirectoryHandle, await target.getDirectoryHandle(name, { create: true })); continue; }
        const writer = await (await target.getFileHandle(name, { create: true })).createWritable();
        await writer.write(await (entry as FileSystemFileHandle).getFile());
        await writer.close();
      }
    };
    await copy(from, to);
    await root.removeEntry('games', { recursive: true });
  });
  await page.reload();
  const card = cards(page).first();
  await expect(card).toContainText('Folder not found');
  await page.evaluate(() => { (window as unknown as { picks: string[] }).picks = ['moved']; });
  await card.getByRole('button', { name: 'Locate', exact: true }).click();
  await expect(card).toContainText('…/moved');
  await expect(card).not.toContainText('Folder not found');
  await card.getByRole('button', { name: /^Empty/ }).first().click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await page.getByTitle('All projects').click();
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('moved', { recursive: true }));
  // Nobody has looked since, so it is only seen when it is opened.
  await card.getByRole('button', { name: /^Empty/ }).first().click();
  await expect(page.locator('.toast', { hasText: 'The folder moved is not where it was' })).toBeVisible();
  expect(problems.splice(0).join()).toContain('The folder moved is not where it was');
  await card.getByRole('button', { name: 'Remove from list' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Take off' }).click();
  await expect(cards(page)).toHaveCount(0);
});

test('a project file that is dropped leads to its folder', async ({ page }) => {
  await withFolders(page);
  await page.goto(editor.address);
  await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('games', { create: true });
    const write = async (name: string, text: string): Promise<void> => { const writer = await (await folder.getFileHandle(name, { create: true })).createWritable(); await writer.write(text); await writer.close(); };
    await write('project.triangle', '{ "format": 1, "name": "Dropped", "startScene": "main.scene" }');
    await write('main.scene', '{ "format": 1, "name": "Main", "nodes": [{ "name": "MainCamera", "camera": {} }] }');
  });
  await page.getByText('Drop a project folder here').evaluate((place) => {
    const data = new DataTransfer();
    data.items.add(new File(['{ "format": 1, "name": "Dropped", "startScene": "main.scene" }'], 'project.triangle'));
    place.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  const dialog = page.getByRole('dialog', { name: 'Choose the folder of project.triangle' });
  await dialog.getByRole('button', { name: 'Choose folder…' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
  await expect(page.locator('.tree .item').nth(1)).toContainText('MainCamera');
});

test('the menu leads to the templates, what can be learned, the preferences and the credits, also over a project', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(editor.address);
  const menu = page.getByRole('navigation', { name: 'Triangle' });
  await expect(menu).toContainText(/Triangle \d+\.\d+\.\d+ · in your browser/);
  await expect(menu).toContainText('WebGL2 available');
  await menu.getByRole('button', { name: 'Templates' }).click();
  await expect(page.getByRole('radiogroup', { name: 'Templates' }).getByRole('radio')).toHaveCount(13);
  await menu.getByRole('button', { name: 'Learn' }).click();
  await expect(page.getByRole('heading', { name: 'Shortcuts' })).toBeVisible();
  await menu.getByRole('button', { name: 'Projects' }).click();
  await page.getByRole('radio', { name: 'Empty' }).click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();

  await page.locator('.menus').getByText('Help', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Credits and licenses' }).click();
  await expect(page.getByRole('heading', { name: 'In the engine and in every exported game' })).toBeVisible();
  const notice = page.locator('.credit');
  await expect(notice).toContainText('Physics, as WebAssembly · MIT');
  await page.getByRole('button', { name: /^tiny-lru/ }).click();
  await expect(notice).toContainText('Used by PixiJS · BSD-3-Clause');
  await expect(notice).toContainText('Redistributions of source code must retain');
  await page.getByRole('button', { name: 'Copy all notices' }).click();
  await expect(page.locator('.toast')).toContainText('Copied all notices');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  for (const text of ['Box2D', 'SIL OPEN FONT LICENSE', 'Copyright (c) 2002-2020 Xiph.org Foundation']) expect(copied).toContain(text);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Credits' })).toBeHidden();
  await expect(page.getByLabel('Scene view')).toBeVisible();
});

test('files that another program changes are read again, and one with changes here is asked about', async ({ page }) => {
  await withFolders(page);
  await page.goto(editor.address);
  await page.getByRole('navigation', { name: 'Triangle' }).getByRole('button', { name: 'Editor preferences' }).click();
  await page.getByText('Save changes by themselves').click();
  await page.getByRole('navigation', { name: 'Triangle' }).getByRole('button', { name: 'Projects' }).click();
  const form = page.getByRole('form', { name: 'New project' });
  await form.getByRole('radio', { name: 'Empty' }).click();
  await form.getByRole('button', { name: 'Choose folder…' }).click();
  await expect(form.getByLabel('Folder on this computer')).toHaveValue('games');
  await form.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByLabel('Scene view')).toBeVisible();
  const { startScene } = JSON.parse((await filesIn(page, 'games'))['project.triangle']!) as { startScene: string };
  /** Writes the scene as another program would, and comes back to the page. */
  const write = (...names: readonly string[]): Promise<void> => page.evaluate(async ([path, text]) => {
    let at = await (await navigator.storage.getDirectory()).getDirectoryHandle('games');
    const parts = path!.split('/');
    for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part);
    const writer = await (await at.getFileHandle(parts.at(-1)!)).createWritable();
    await writer.write(text!);
    await writer.close();
    dispatchEvent(new Event('focus'));
  }, [startScene, JSON.stringify({ format: 1, name: 'Main', nodes: names.map((name) => ({ name })) })]);
  const items = page.locator('.tree .item');
  const toast = page.locator('.toast');
  await write('Lighthouse');
  await expect(toast.filter({ hasText: 'changed on disk' })).toContainText('Reimported automatically');
  await expect(items).toHaveText([/Main/, /Lighthouse/]);
  // What isn't saved here is someone's work.
  const rename = async (name: string): Promise<void> => {
    await items.nth(1).click();
    await page.keyboard.press('F2');
    await page.keyboard.press('Control+a');
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await expect(page.locator('.status')).toContainText('has unsaved changes');
  };
  await rename('Harbor');
  await write('Island');
  const dialog = page.getByRole('dialog', { name: /changed on disk/ });
  await dialog.getByRole('button', { name: 'Keep mine' }).click();
  await expect(items.nth(1)).toContainText('Harbor');
  await page.keyboard.press('Control+s');
  await expect(async () => expect((await filesIn(page, 'games'))[startScene]).toContain('Harbor')).toPass();
  await rename('Bridge');
  await write('Island');
  await dialog.getByRole('button', { name: 'Reload' }).click();
  await expect(items.nth(1)).toContainText('Island');
});
