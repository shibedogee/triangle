import { expect, test } from '@playwright/test';
import type { NodeDef } from '../../packages/engine/src/runtime/files/scene-file.ts';
import { difference, image, play, startScene } from './scene.ts';

const FRAME = image('AAA\nABA\nAAA', { A: [255, 200, 40, 255], B: [40, 60, 120, 255] });

/** One of each kind, with an input that has the script below. */
const nodes: NodeDef[] = [
  {
    name: 'Panel',
    ui: { kind: 'panel', background: 'frame.png', edge: 1, anchor: 'left', offset: [20, 0], width: 250, padding: 12 },
    children: [
      {
        name: 'Column',
        ui: { kind: 'column', anchor: 'fill', gap: 8 },
        children: [
          { name: 'Title', ui: { kind: 'label', text: 'Settings', align: 'center', color: '#ffd060' } },
          { name: 'Start', ui: { kind: 'button', text: 'Start', focused: true, fontSize: 18 } },
          { name: 'Off', ui: { kind: 'button', text: 'Not yet', enabled: false, fontSize: 18 } },
          { name: 'Sound', ui: { kind: 'toggle', text: 'Sound', checked: true, fontSize: 18 } },
          { name: 'Volume', ui: { kind: 'slider', value: 0.4, fontSize: 18, color: '#60c0ff' } },
          { name: 'Health', ui: { kind: 'progress', value: 0.7, height: 12, padding: 2, color: '#e04040' } },
          { name: 'Name', ui: { kind: 'input', placeholder: 'Your name', fontSize: 18, maxLength: 12 } },
        ],
      },
    ],
  },
  {
    name: 'List',
    ui: { kind: 'scroll', anchor: 'right', offset: [-20, 0], size: [150, 100], padding: 6 },
    children: [
      {
        name: 'Rows',
        ui: { kind: 'column', gap: 4 },
        children: Array.from({ length: 6 }, (_, index) => ({
          name: `Row ${index}`,
          ui: { kind: 'button', text: `Level ${index + 1}`, fontSize: 16, padding: 6, width: 130 } as const,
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
    const find = (name: string) => window.game.scene.find(name)!.ui;
    find('Start').onClick(() => log.push('start'));
    find('Row 1').onClick(() => log.push('row 1'));
    find('Name').onChange(({ text }) => log.push(text));
    find('Name').onSubmit((text) => log.push(`submit ${text}`));
    window.game.resume();
  });
  const log = () => page.evaluate(() => (window as unknown as { log: unknown[] }).log);
  const center = (name: string) =>
    page.evaluate((name) => {
      const { x, y, width, height } = window.game.scene.find(name)!.ui.bounds;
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
