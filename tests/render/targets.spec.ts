import { expect, test } from '@playwright/test';
import { BACKENDS, collectProblems, openPage } from './page.ts';

/** RGBA numbers as `rrggbb`, a list for each row. */
function rowsOf(pixels: readonly number[], width: number): string[][] {
  const colors = Array.from({ length: pixels.length / 4 }, (_, i) =>
    pixels.slice(4 * i, 4 * i + 4).map((value) => value.toString(16).padStart(2, '0')).join('').replace(/ff$/, ''));
  return Array.from({ length: colors.length / width }, (_, y) => colors.slice(y * width, (y + 1) * width));
}

for (const backend of BACKENDS) {
  test.describe(backend, () => {
    let problems: string[];

    test.beforeEach(async ({ page }) => {
      problems = collectProblems(page);
      await openPage(page);
    });

    test('a picture can fill a part of the canvas, and the rest is black', async ({ page }) => {
      const [plain, faded, captured] = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const canvas = t.makeCanvas(7, 6);
        const renderer = await t.createRenderer(canvas, backend);
        const red = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 0, 0, 255]) });
        // 2 x 2 meters on 4 x 4 pixels. The sprite is in the bottom right one of the four corners.
        const picture = { ...t.pictureOf([t.makeSprite(red, { tx: 1, ty: 1 })], t.pixelCamera(2, 2), 0x0000ff), area: { x: 2, y: 1, width: 4, height: 4 } };
        renderer.render(picture);
        const plain = await t.readCanvas(canvas);
        renderer.render({ ...picture, effects: [{ kind: 'color', enabled: true, ...{ brightness: 1, contrast: 1, saturation: 0, hue: 0 } }] });
        const faded = await t.readCanvas(canvas);
        const { width, data } = await renderer.capture(picture);
        return [plain, faded, [width, ...data]];
      }, backend);
      const picture = [
        '.......',
        '..bbbb.',
        '..bbbb.',
        '..bbrr.',
        '..bbrr.',
        '.......',
      ].map((row) => [...row].map((letter) => ({ '.': '000000', b: '0000ff', r: 'ff0000' })[letter]));
      expect(rowsOf(plain!, 7)).toEqual(picture);
      const gray = rowsOf(faded!, 7);
      expect(gray[0]!.concat(gray.map((row) => row[6]!))).toEqual(Array(13).fill('000000'));
      expect(gray[4]![5]).toMatch(/^(..)\1\1$/);
      expect(gray[4]![5]).not.toBe('000000');
      // Off screen there are no edges.
      expect(captured![0]).toBe(4);
      expect(rowsOf(captured!.slice(1), 4)[3]).toEqual(['0000ff', '0000ff', 'ff0000', 'ff0000']);
      expect(problems).toEqual([]);
    });

    test('edges are smooth with antialiasing, also on textures, and draw calls have as many sprites as they may', async ({ page }) => {
      const results = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const read = async (quality: object) => {
          const canvas = t.makeCanvas(16, 16);
          const renderer = await t.createRenderer(canvas, backend, quality);
          const white = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
          const turned = t.makeSprite(white, { width: 8, height: 8, anchorX: 0.5, anchorY: 0.5, tx: 8, ty: 8, a: Math.cos(0.4), b: Math.sin(0.4), c: -Math.sin(0.4), d: Math.cos(0.4) });
          const camera = t.pixelCamera(16, 16);
          const grays = (pixels: ArrayLike<number>) => Array.from(pixels).filter((value, index) => index % 4 === 0 && value > 5 && value < 250).length;
          const plain = t.pictureOf([turned], camera, 0);
          const onCanvas = (renderer.render(plain), grays(await t.readCanvas(canvas)));
          const captured = grays((await renderer.capture(plain)).data);
          const group = { group: [turned], alpha: 1, z: 0, effects: [], mask: null };
          renderer.render(t.pictureOf([group], camera, 0));
          const inGroup = grays(await t.readCanvas(canvas));
          const target = renderer.createTarget(16, 16);
          renderer.render({ ...t.pictureOf([t.makeSprite(target)], camera, 0), textures: [{ target, view: { camera, items: [turned] }, seesItself: false, background: 0 }] });
          const onTexture = grays(await t.readCanvas(canvas));
          renderer.render(t.pictureOf([0, 1, 2, 3, 4].map((tx) => t.makeSprite(white, { tx })), camera, 0));
          const { drawCalls } = renderer.stats;
          const row = (await t.readCanvas(canvas)).slice(0, 24).filter((_value, index) => index % 4 === 0);
          renderer.destroy();
          return { onCanvas, captured, inGroup, onTexture, drawCalls, row };
        };
        return [await read({}), await read({ antialias: true, spritesPerBatch: 2 })];
      }, backend);
      const row = [255, 255, 255, 255, 255, 0];
      expect(results[0]).toEqual({ onCanvas: 0, captured: 0, inGroup: 0, onTexture: 0, drawCalls: 1, row });
      const { drawCalls, row: drawn, ...smooth } = results[1]!;
      expect({ drawCalls, row: drawn }).toEqual({ drawCalls: 3, row });
      for (const [where, count] of Object.entries(smooth)) expect(count, where).toBeGreaterThan(10);
    });

    test('a picture can be drawn larger first, and then each pixel is the average of what it covers', async ({ page }) => {
      const [half, part, captured] = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const canvas = t.makeCanvas(2, 2);
        const renderer = await t.createRenderer(canvas, backend);
        const white = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
        const dot = (tx: number, ty: number, tint: number) => t.makeSprite(white, { tx, ty, tint });
        // One red pixel of 4 at the top left, a row of blue at the bottom.
        const items = [dot(1, 0, 0xff0000), ...[0, 1, 2, 3].map((x) => dot(x, 3, 0x0000ff))];
        const picture = { ...t.pictureOf(items, t.pixelCamera(4, 4), 0), resolution: { width: 4, height: 4 } };
        renderer.render(picture);
        const half = await t.readCanvas(canvas);
        const { data } = await renderer.capture(picture);
        // 3 x 3 pixels on 2 x 2, so the one in the middle is shared by all four, in a part of the canvas.
        renderer.resize(4, 3);
        renderer.render({
          ...t.pictureOf([dot(1, 1, 0xffffff), dot(2, 0, 0x00ff00)], t.pixelCamera(3, 3), 0),
          area: { x: 1, y: 1, width: 2, height: 2 },
          resolution: { width: 3, height: 3 },
        });
        return [half, await t.readCanvas(canvas), [...data]];
      }, backend);
      expect(rowsOf(half!, 2)).toEqual([['400000', '000000'], ['000080', '000080']]);
      expect(captured).toEqual(half);
      // A quarter of the middle is a ninth of what each covers, and the corner is four ninths.
      expect(rowsOf(part!, 4)).toEqual([
        ['000000', '000000', '000000', '000000'],
        ['000000', '1c1c1c', '1c8e1c', '000000'],
        ['000000', '1c1c1c', '1c1c1c', '000000'],
      ]);
      expect(problems).toEqual([]);
    });

    test('a camera draws on a texture that a sprite shows, the right way up', async ({ page }) => {
      const pictures = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const canvas = t.makeCanvas(4, 2);
        const renderer = await t.createRenderer(canvas, backend);
        const white = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
        const target = renderer.createTarget(2, 2);
        const dot = (tx: number, ty: number, tint: number) => t.makeSprite(white, { tx, ty, tint });
        const view = { camera: t.pixelCamera(2, 2), items: [dot(0, 0, 0xff0000), dot(1, 0, 0x00ff00), dot(0, 1, 0x0000ff)] };
        const screen = t.pictureOf([t.makeSprite(target, { tx: 1 })], t.pixelCamera(4, 2), 0x202020);
        const shown = [];
        const show = async (picture: typeof screen) => {
          renderer.render(picture);
          shown.push(await t.readCanvas(canvas));
        };
        await show(screen);
        await show({ ...screen, textures: [{ target, view, seesItself: false, background: 0x202020 }] });
        // It keeps what is on it.
        await show(screen);
        await show({ ...screen, textures: [{ target, view: { ...view, items: [dot(0, 0, 0xffff00)] }, seesItself: false, background: null }] });
        const { data } = await renderer.capture(screen);
        shown.push([...data]);
        target.destroy();
        await show({ ...screen, views: [{ camera: t.pixelCamera(4, 2), items: [dot(0, 0, 0xffffff)] }] });
        renderer.destroy();
        return shown;
      }, backend);
      const [empty, first, kept, clear, captured, gone] = pictures.map((pixels) => rowsOf(pixels, 4));
      const gray = '202020';
      expect(empty).toEqual([[gray, gray, gray, gray], [gray, gray, gray, gray]]);
      expect(first).toEqual([[gray, 'ff0000', '00ff00', gray], [gray, '0000ff', gray, gray]]);
      expect(kept).toEqual(first);
      expect(clear).toEqual([[gray, 'ffff00', gray, gray], [gray, gray, gray, gray]]);
      expect(captured).toEqual(clear);
      expect(gone).toEqual([['ffffff', gray, gray, gray], [gray, gray, gray, gray]]);
      expect(problems).toEqual([]);
    });

    test('a camera that sees its own screen shows the last picture on it, one deeper each time', async ({ page }) => {
      const pictures = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const canvas = t.makeCanvas(4, 1);
        const renderer = await t.createRenderer(canvas, backend);
        const white = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
        const target = renderer.createTarget(4, 1);
        // It has a red dot at the left, and itself moved to the right by one.
        const view = { camera: t.pixelCamera(4, 1), items: [t.makeSprite(white, { tint: 0xff0000 }), t.makeSprite(target, { tx: 1, z: 1 })] };
        const picture = { ...t.pictureOf([t.makeSprite(target)], t.pixelCamera(4, 1), 0x000040), textures: [{ target, view, seesItself: true, background: 0x000040 }] };
        const shown = [];
        for (let frame = 0; frame < 4; frame++) {
          renderer.render(picture);
          shown.push(await t.readCanvas(canvas));
        }
        return shown;
      }, backend);
      expect(pictures.map((pixels) => rowsOf(pixels, 4)[0])).toEqual([1, 2, 3, 4].map((dots) =>
        Array.from({ length: 4 }, (_, x) => (x < dots ? 'ff0000' : '000040'))));
      expect(problems).toEqual([]);
    });
  });
}
