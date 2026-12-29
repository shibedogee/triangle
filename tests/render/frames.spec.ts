import { expect, test } from '@playwright/test';
import { BACKENDS, collectProblems, openPage } from './page.ts';

const POLICY = "default-src 'self'; script-src 'self' 'nonce-triangle'";

for (const backend of BACKENDS) {
  test.describe(backend, () => {
    test('counts its real draw calls, with more textures than one call can take', async ({
      page,
    }) => {
      const problems = collectProblems(page);
      await openPage(page);
      const result = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        let real = 0;
        const { drawIndexed } = GPURenderPassEncoder.prototype;
        GPURenderPassEncoder.prototype.drawIndexed = function (...args) {
          real++;
          return drawIndexed.apply(this, args);
        };
        const { drawElements } = WebGL2RenderingContext.prototype;
        WebGL2RenderingContext.prototype.drawElements = function (...args) {
          real++;
          return drawElements.apply(this, args);
        };
        const size = 100;
        const renderer = await t.createRenderer(t.makeCanvas(size, 1), backend);
        const sprites = Array.from({ length: size }, (_, i) => {
          const data = new Uint8Array([i + 1, 0, 0, 255]);
          return t.makeSprite(renderer.createTexture({ width: 1, height: 1, data }), { tx: i });
        });
        const { data } = await renderer.capture(t.pictureOf(sprites, t.pixelCamera(size, 1), 0));
        const reds = Array.from({ length: size }, (_, i) => data[i * 4]! - i - 1);
        return {
          real,
          counted: renderer.stats.drawCalls,
          wrong: reds.filter(Boolean).length,
        };
      }, backend);
      expect(result.wrong).toBe(0);
      expect(result.counted).toBe(result.real);
      expect(result.counted).toBeGreaterThan(1);
      expect(result.counted).toBeLessThanOrEqual(7);
      expect(problems).toEqual([]);
    });

    test('draws each changed frame like a new renderer would', async ({ page }) => {
      const problems = collectProblems(page);
      await openPage(page);
      const wrong = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const size = 40;
        const camera = t.pixelCamera(size, size);
        const makeAll = async () => {
          const renderer = await t.createRenderer(t.makeCanvas(size, size), backend);
          const textures = Array.from({ length: 20 }, (_, i) => {
            const data = new Uint8Array(64).map((_, at) => (at % 4 === 3 ? 255 : at * 3 + i * 9));
            return renderer.createTexture({ width: 4, height: 4, data });
          });
          return { renderer, textures };
        };
        const kept = await makeAll();
        const wrong: number[] = [];
        // Sprites move, change texture, frame and depth, come and go, and lose their textures.
        for (let step = 0; step < 6; step++) {
          const fresh = await makeAll();
          kept.textures[step * 3]!.destroy();
          const listFor = ({ textures }: typeof kept) =>
            Array.from({ length: 30 + ((step * 17) % 23) }, (_, i) => {
              const k = (i + step * 3) % 20;
              const isGone = k % 3 === 0 && k <= step * 3;
              return t.makeSprite(textures[k]!, {
                tx: (i * 7 + step * i) % size,
                ty: (i * 11 + step) % size,
                alpha: isGone ? 0 : 1,
                z: (i * step) % 5,
                frame: (i + step) % 2 ? { x: 1, y: step % 3, width: 2, height: 2 } : null,
              });
            });
          // The texture is gone, but its sprites are still listed as visible.
          const sprites = listFor(kept).map((sprite) => ({
            ...sprite,
            alpha: 1,
          }));
          const a = await kept.renderer.capture(t.pictureOf(sprites, camera, 0x112233));
          const b = await fresh.renderer.capture(t.pictureOf(listFor(fresh), camera, 0x112233));
          if (a.data.some((value, i) => value !== b.data[i])) wrong.push(step);
          fresh.renderer.destroy();
        }
        return wrong;
      }, backend);
      expect(wrong).toEqual([]);
      expect(problems).toEqual([]);
    });

    test('keeps a texture that was not drawn for a long time', async ({ page }) => {
      const problems = collectProblems(page);
      await openPage(page);
      const pixel = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const renderer = await t.createRenderer(t.makeCanvas(1, 1), backend);
        const camera = t.pixelCamera(1, 1);
        const make = (red: number) =>
          renderer.createTexture({
            width: 1,
            height: 1,
            data: new Uint8Array([red, 0, 0, 255]),
          });
        const early = [t.makeSprite(make(10))];
        const busy = [t.makeSprite(make(20))];
        renderer.render(t.pictureOf(early, camera, 0));
        const now = performance.now.bind(performance);
        performance.now = () => now() + 10 * 60_000;
        // More frames than PixiJS needs to throw away what is not in use.
        for (let i = 0; i < 2000; i++) renderer.render(t.pictureOf(busy, camera, 0));
        const { data } = await renderer.capture(t.pictureOf(early, camera, 0));
        return Array.from(data);
      }, backend);
      expect(pixel).toEqual([10, 0, 0, 255]);
      expect(problems).toEqual([]);
    });

    test('runs under a content security policy without unsafe-eval', async ({ page }) => {
      await page.route('**/tests/blank.html', async (route) => {
        const response = await route.fetch();
        const headers = {
          ...response.headers(),
          'content-security-policy': POLICY,
        };
        await route.fulfill({ response, headers });
      });
      await openPage(page);
      const problems = collectProblems(page);
      const result = await page.evaluate(async (backend) => {
        // The policy doesn't hold for what `page.evaluate` runs right away, only for later tasks.
        await new Promise((resolve) => setTimeout(resolve, 0));
        let newFunction = 'allowed';
        try {
          new Function('');
        } catch {
          newFunction = 'blocked';
        }
        const { pixels } = await window.renderTest.drawScene(backend, {
          width: 1,
          height: 1,
          textures: [{ width: 1, height: 1, pixels: [[10, 20, 30]] }],
          sprites: [{}],
        });
        return { newFunction, pixels };
      }, backend);
      expect(result).toEqual({
        newFunction: 'blocked',
        pixels: [10, 20, 30, 255],
      });
      expect(problems.filter((problem) => !problem.includes('unsafe-eval'))).toEqual([]);
    });

    test('runs no loop of its own', async ({ page }) => {
      await openPage(page);
      const requests = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        let requests = 0;
        const original = window.requestAnimationFrame;
        window.requestAnimationFrame = (callback) => {
          requests++;
          return original(callback);
        };
        const renderer = await t.createRenderer(t.makeCanvas(1, 1), backend);
        renderer.render(t.pictureOf([], t.pixelCamera(1, 1), 0));
        await new Promise((resolve) => setTimeout(resolve, 100));
        return requests;
      }, backend);
      expect(requests).toBe(0);
    });
  });
}

test('several renderers share a page, also after one of them is gone', async ({ page }) => {
  const problems = collectProblems(page);
  await openPage(page);
  const colors = await page.evaluate(async () => {
    const t = window.renderTest;
    const camera = t.pixelCamera(1, 1);
    const makeView = async (backend: 'webgpu' | 'webgl2', red: number) => {
      const renderer = await t.createRenderer(t.makeCanvas(1, 1), backend);
      const data = new Uint8Array([red, 0, 0, 255]);
      const sprites = [t.makeSprite(renderer.createTexture({ width: 1, height: 1, data }))];
      const draw = async () => (await renderer.capture(t.pictureOf(sprites, camera, 0))).data[0]!;
      return { renderer, draw };
    };
    const views = [
      await makeView('webgpu', 1),
      await makeView('webgl2', 2),
      await makeView('webgpu', 3),
      await makeView('webgl2', 4),
    ];
    const colors: number[] = [];
    for (const { draw } of [...views, ...views]) colors.push(await draw());
    views[0]!.renderer.destroy();
    views[1]!.renderer.destroy();
    for (const { draw } of views.slice(2)) colors.push(await draw());
    return colors;
  });
  expect(colors).toEqual([1, 2, 3, 4, 1, 2, 3, 4, 3, 4]);
  expect(problems).toEqual([]);
});
