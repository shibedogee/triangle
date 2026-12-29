import { expect, test } from '@playwright/test';
import type { Button, TextInput, UiElement } from '../../packages/engine/src/incline.ts';
import type { NodeDef } from '../../packages/engine/src/runtime/files/scene-file.ts';
import { difference, image, play, startScene } from './scene.ts';

const FRAME = image('AAA\nABA\nAAA', { A: [255, 200, 40, 255], B: [40, 60, 120, 255] });

/** One of each kind, with an input that has the script below. */
const nodes: NodeDef[] = [
  {
    name: 'Panel',
    type: 'Panel', background: 'frame.png', edge: 1, anchor: 'left', x: 20, y: 0, width: 250, padding: 12,
    children: [
      {
        name: 'Column',
        type: 'Column', anchor: 'fill', gap: 8,
        children: [
          { name: 'Title', type: 'Label', text: 'Settings', align: 'center', color: '#ffd060' },
          { name: 'Start', type: 'Button', text: 'Start', autofocus: true, fontSize: 18 },
          { name: 'Off', type: 'Button', text: 'Not yet', enabled: false, fontSize: 18 },
          { name: 'Sound', type: 'Toggle', text: 'Sound', checked: true, fontSize: 18 },
          { name: 'Volume', type: 'Slider', value: 0.4, height: 18, color: '#60c0ff' },
          { name: 'Health', type: 'ProgressBar', value: 0.7, height: 12, padding: 2, color: '#e04040' },
          { name: 'Name', type: 'TextInput', placeholder: 'Your name', fontSize: 18, maxLength: 12 },
        ],
      },
    ],
  },
  {
    name: 'List',
    type: 'ScrollArea', anchor: 'right', x: -20, y: 0, width: 150, height: 100, padding: 6,
    children: [
      {
        name: 'Rows',
        type: 'Column', gap: 4,
        children: Array.from({ length: 6 }, (_, index) => ({
          name: `Row ${index}`,
          type: 'Button', text: `Level ${index + 1}`, fontSize: 16, padding: 6, width: 130,
        })),
      },
    ],
  },
];

test('elements look the same on both renderers', async ({ page, context }) => {
  const other = await context.newPage();
  const pictures = [];
  for (const [each, backend] of [[page, 'webgpu'], [other, 'webgl2']] as const) {
    const problems = await startScene(each, backend, { nodes, files: { 'frame.png': FRAME } });
    pictures.push(await play(each, 0.1, `ui-${backend}`));
    expect(problems).toEqual([]);
  }
  expect(difference(pictures[0]!, pictures[1]!)).toBeLessThan(0.01);
});

test('the mouse and the keyboard of the page reach the elements', async ({ page }) => {
  const problems = await startScene(page, 'webgl2', { nodes, files: { 'frame.png': FRAME } });
  await page.evaluate(() => {
    const log: unknown[] = [];
    Object.assign(window, { log });
    const find = <T extends UiElement = Button>(name: string) => window.game.scene.find<T>(name)!;
    find('Start').clicked.on(() => log.push('start'));
    find('Row 1').clicked.on(() => log.push('row 1'));
    find<TextInput>('Name').changed.on(({ text }) => log.push(text));
    find<TextInput>('Name').submitted.on((text) => log.push(`submit ${text}`));
    window.game.resume();
  });
  const log = () => page.evaluate(() => (window as unknown as { log: unknown[] }).log);
  const center = (name: string) =>
    page.evaluate((name) => {
      const { x, y, width, height } = window.game.scene.find<UiElement>(name)!.bounds;
      return [x + width / 2, y + height / 2] as const;
    }, name);
  await page.mouse.click(...(await center('Start')));
  await expect.poll(log).toEqual(['start']);
  await page.keyboard.press('Enter');
  await expect.poll(log).toEqual(['start', 'start']);

  await page.mouse.click(...(await center('Name')));
  await expect(page.locator('input')).toHaveCount(1);
  await page.keyboard.type('Mo a');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Home');
  await page.keyboard.type('E');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await log()).at(-1)).toBe('submit EMo ');
  // The cursor goes where the mouse clicks, here behind everything.
  const [x, y] = await center('Name');
  await page.mouse.click(x + 90, y);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.keyboard.type('x');
  await expect.poll(async () => (await log()).at(-1)).toBe('EMo x');
  await page.keyboard.press('Escape');
  await expect(page.locator('input')).toHaveCount(0);

  await page.mouse.move(...(await center('Row 1')));
  await expect.poll(() => page.evaluate(() => document.querySelector('canvas')!.style.cursor)).toBe('pointer');
  const before = await center('Row 1');
  await page.mouse.wheel(0, 20);
  await expect.poll(async () => (await center('Row 1'))[1]).toBeLessThan(before[1]);
  await page.mouse.click(...(await center('Row 1')));
  await expect.poll(async () => (await log()).at(-1)).toBe('row 1');
  expect(problems).toEqual([]);
});
