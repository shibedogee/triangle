import { expect, test, type Page } from '@playwright/test';
import type { LightItem } from '../../packages/engine/src/render/index.ts';
import type { Color } from './inPage.ts';
import { BACKENDS, collectProblems, openPage } from './page.ts';

/** Tries to make a renderer and tells what came of it. */
function createRenderer(page: Page, preference: 'auto' | 'webgpu' | 'webgl2') {
  return page.evaluate(async (preference) => {
    const { createRenderer, makeCanvas } = window.renderTest;
    try {
      const { backend } = await createRenderer(makeCanvas(4, 4), preference);
      return { backend };
    } catch (error) {
      const { name, message } = error as Error;
      return { name, message };
    }
  }, preference);
}

test.describe('choosing a backend', () => {
  /** The backend modules that the page has downloaded. */
  function watchBackendModules(page: Page): string[] {
    const modules: string[] = [];
    page.on('request', (request) => {
      const name = /(webGpuBackend|webGl2Backend)\.ts/;
      const match = name.exec(request.url());
      if (match) modules.push(match[1]!);
    });
    return modules;
  }

  test('auto takes WebGPU and downloads only that', async ({ page }) => {
    const modules = watchBackendModules(page);
    await openPage(page);
    expect(await createRenderer(page, 'auto')).toEqual({ backend: 'webgpu' });
    expect(modules).toEqual(['webGpuBackend']);
  });

  const failures: Record<string, () => void> = {
    'the browser has no WebGPU': () => {
      Object.defineProperty(navigator, 'gpu', { value: undefined });
    },
    'there is no adapter': () => {
      navigator.gpu.requestAdapter = async () => null;
    },
    'the device request fails': () => {
      GPUAdapter.prototype.requestDevice = async () => {
        throw new DOMException('Out of luck', 'OperationError');
      };
    },
    'the device is lost from the start': () => {
      const { requestDevice } = GPUAdapter.prototype;
      GPUAdapter.prototype.requestDevice = async function () {
        const device = await requestDevice.call(this);
        device.destroy();
        await device.lost;
        return device;
      };
    },
  };

  for (const [reason, breakWebGpu] of Object.entries(failures)) {
    test(`auto falls back to WebGL2 when ${reason}`, async ({ page }) => {
      const modules = watchBackendModules(page);
      await openPage(page);
      await page.evaluate(breakWebGpu);
      expect(await createRenderer(page, 'auto')).toEqual({ backend: 'webgl2' });
      expect(modules).toEqual(['webGl2Backend']);
    });

    test(`webgpu rejects when ${reason}`, async ({ page }) => {
      await openPage(page);
      await page.evaluate(breakWebGpu);
      expect(await createRenderer(page, 'webgpu')).toEqual({
        name: 'RendererUnavailableError',
        message: expect.stringContaining('WebGPU'),
      });
    });
  }

  test('webgl2 is used when asked for, and rejects when it is missing', async ({ page }) => {
    await openPage(page);
    expect(await createRenderer(page, 'webgl2')).toEqual({ backend: 'webgl2' });
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    const unavailable = {
      name: 'RendererUnavailableError',
      message: expect.stringContaining('WebGL2'),
    };
    expect(await createRenderer(page, 'webgl2')).toEqual(unavailable);
    expect(await createRenderer(page, 'auto')).toEqual({
      ...unavailable,
      message: expect.stringContaining('This game needs WebGPU or WebGL2'),
    });
  });

  test('webgpu rejects a canvas that is used in another way', async ({ page }) => {
    await openPage(page);
    const name = await page.evaluate(async () => {
      const { createRenderer, makeCanvas } = window.renderTest;
      const canvas = makeCanvas(4, 4);
      canvas.getContext('2d');
      return createRenderer(canvas, 'webgpu').catch((error: Error) => error.name);
    });
    expect(name).toBe('RendererUnavailableError');
  });
});

test('reports WebGPU validation errors with console.error', async ({ page }) => {
  await openPage(page);
  const reported = page.waitForEvent('console', {
    predicate: (message) => message.type() === 'error' && message.text().startsWith('WebGPU error'),
    timeout: 5000,
  });
  await page.evaluate(async () => {
    const { createRenderer, makeCanvas, watchNextDevice } = window.renderTest;
    const watched = watchNextDevice();
    await createRenderer(makeCanvas(4, 4), 'webgpu');
    const device = await watched;
    device.createBuffer({ size: 4, usage: 0 });
    // Chrome tells about errors when the next work is sent to the GPU.
    await device.queue.onSubmittedWorkDone();
  });
  expect((await reported).text()).toContain('usages must not be 0');
});

for (const backend of BACKENDS) {
  test.describe(backend, () => {
    let problems: string[];

    test.beforeEach(async ({ page }) => {
      problems = collectProblems(page);
      await openPage(page);
    });

    test('render draws on the canvas what capture returns', async ({ page }) => {
      const { canvasPixels, captured, stats } = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const canvas = t.makeCanvas(5, 3);
        const renderer = await t.createRenderer(canvas, backend);
        const texture = await t.makeTexture(renderer, {
          width: 2,
          height: 1,
          pixels: [
            [255, 0, 0],
            [0, 0, 255, 128],
          ],
        });
        const sprites = [t.makeSprite(texture, { tx: 1, ty: 1 })];
        const camera = t.pixelCamera(5, 3);
        const { data } = await renderer.capture(t.pictureOf(sprites, camera, 0x20c040));
        renderer.render(t.pictureOf(sprites, camera, 0x20c040));
        return {
          canvasPixels: await t.readCanvas(canvas),
          captured: Array.from(data),
          stats: renderer.stats,
        };
      }, backend);
      expect(canvasPixels).toEqual(captured);
      expect(captured.slice(0, 4)).toEqual([0x20, 0xc0, 0x40, 255]);
      expect(captured.slice(6 * 4, 6 * 4 + 4)).toEqual([255, 0, 0, 255]);
      expect(stats).toEqual({ drawCalls: 1, sprites: 1 });
      expect(problems).toEqual([]);
    });

    test('keeps drawing right while the number of sprites goes up and down', async ({ page }) => {
      const wrong = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const size = 80;
        const renderer = await t.createRenderer(t.makeCanvas(size, size), backend);
        const white = { width: 1, height: 1, pixels: [[255, 255, 255]] } as const;
        const texture = await t.makeTexture(renderer, white);
        const wrong: number[] = [];
        for (const count of [10, 1500, 6400, 3, 6400]) {
          const sprites = Array.from({ length: count }, (_, i) =>
            t.makeSprite(texture, { tx: i % size, ty: Math.floor(i / size), tint: i + 1 }),
          );
          const { data } = await renderer.capture(t.pictureOf(sprites, t.pixelCamera(size, size), 0));
          for (let i = 0; i < size * size; i++) {
            const color = data[i * 4]! * 65536 + data[i * 4 + 1]! * 256 + data[i * 4 + 2]!;
            if (color !== (i < count ? i + 1 : 0)) wrong.push(i);
          }
        }
        return wrong;
      }, backend);
      expect(wrong).toEqual([]);
      expect(problems).toEqual([]);
    });

    test('resize sets whole sizes that the device can handle', async ({ page }) => {
      const result = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const canvas = t.makeCanvas(0, 7);
        const renderer = await t.createRenderer(canvas, backend);
        const sizes = [[canvas.width, canvas.height]];
        for (const [width, height] of [
          [30, 20],
          [0, -5],
          [10.6, NaN],
          [1e9, 1],
          [6, 4],
        ] as const) {
          renderer.resize(width, height);
          sizes.push([canvas.width, canvas.height]);
        }
        const { width, height, data } = await renderer.capture(t.pictureOf([], t.pixelCamera(6, 4), 0xffffff));
        renderer.render(t.pictureOf([], t.pixelCamera(6, 4), 0x00ff00));
        const pixels = await t.readCanvas(canvas);
        const isGreen = pixels.every((value, i) => value === [0, 255, 0, 255][i % 4]);
        return { sizes, captured: [width, height, data.length], isGreen };
      }, backend);
      const [initial, normal, tiny, broken, huge, last] = result.sizes;
      expect(initial).toEqual([1, 7]);
      expect(normal).toEqual([30, 20]);
      expect(tiny).toEqual([1, 1]);
      expect(broken).toEqual([11, 1]);
      expect(huge![0]).toBeGreaterThanOrEqual(2048);
      expect(huge![0]).toBeLessThan(1e6);
      expect(last).toEqual([6, 4]);
      expect(result.captured).toEqual([6, 4, 96]);
      expect(result.isGreen).toBe(true);
      expect(problems).toEqual([]);
    });

    test('resizing to the same size keeps the picture', async ({ page }) => {
      const pixels = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const canvas = t.makeCanvas(1, 1);
        const renderer = await t.createRenderer(canvas, backend);
        renderer.render(t.pictureOf([], t.pixelCamera(1, 1), 0xff0000));
        renderer.resize(1, 1);
        return t.readCanvas(canvas);
      }, backend);
      expect(pixels).toEqual([255, 0, 0, 255]);
    });

    test('explains what is wrong with an image', async ({ page }) => {
      const messages = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const renderer = await t.createRenderer(t.makeCanvas(4, 4), backend);
        const other = await t.createRenderer(t.makeCanvas(4, 4), backend);
        const messageOf = (action: () => void): string => {
          try {
            action();
            return 'no error';
          } catch (error) {
            return (error as Error).message;
          }
        };
        const image = (width: number, height: number, bytes: number) => () => {
          renderer.createTexture({ width, height, data: new Uint8Array(bytes) });
        };
        const foreign = other.createTexture({ width: 1, height: 1, data: new Uint8Array(4) });
        return [
          messageOf(image(2, 2, 12)),
          messageOf(image(0, 2, 0)),
          messageOf(image(1e6, 1, 4e6)),
          messageOf(() => {
            renderer.render(t.pictureOf([t.makeSprite(foreign)], t.pixelCamera(4, 4), 0));
          }),
        ];
      }, backend);
      expect(messages).toEqual([
        'An image of 2 × 2 pixels needs 16 bytes, but it has 12.',
        'An image needs at least one pixel, and this one is 0 × 2.',
        expect.stringMatching(/^This image is 1000000 × 1 pixels, .* at most \d+ pixels per side\.$/),
        'A sprite uses a texture that was made by another renderer.',
      ]);
      expect(problems).toEqual([]);
    });

    test('leaves out sprites whose texture is destroyed', async ({ page }) => {
      const { pixels, stats } = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const renderer = await t.createRenderer(t.makeCanvas(2, 1), backend);
        const white = { width: 1, height: 1, pixels: [[255, 255, 255]] } as const;
        const kept = await t.makeTexture(renderer, white);
        const gone = await t.makeTexture(renderer, white);
        gone.destroy();
        gone.destroy();
        const sprites = [t.makeSprite(gone), t.makeSprite(kept, { tx: 1 })];
        const { data } = await renderer.capture(t.pictureOf(sprites, t.pixelCamera(2, 1), 0));
        return { pixels: Array.from(data), stats: renderer.stats };
      }, backend);
      expect(pixels).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
      expect(stats).toEqual({ drawCalls: 1, sprites: 1 });
      expect(problems).toEqual([]);
    });

    test('keeps textures that nothing has drawn for minutes', async ({ page }) => {
      const [before, after] = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const size = { width: 1, height: 1 };
        const renderer = await t.createRenderer(t.makeCanvas(5, 1), backend);
        const make = (as: 'pixels' | 'premultiplied bitmap' | 'straight bitmap', color: Color) =>
          t.makeTexture(renderer, { ...size, pixels: [color], as });
        const target = renderer.createTarget(1, 1);
        const shown = [
          await make('pixels', [255, 0, 0]),
          await make('premultiplied bitmap', [0, 255, 0]),
          await make('straight bitmap', [0, 0, 255]),
          target,
          await make('pixels', [255, 255, 255]),
        ];
        // The last one is lit from its right, and its normal map faces there.
        const normalMap = await make('straight bitmap', [218, 128, 218]);
        const items = shown.map((texture, tx) => t.makeSprite(texture, { tx, ...(tx === 4 && { normalMap }) }));
        const lamp = { ...t.makeSprite(shown[4]!, { tx: -20, ty: -25, width: 50, height: 50, blend: 'add', tint: 0x606060 }), distance: 0.1 } as LightItem;
        const picture = { views: [{ camera: t.pixelCamera(5, 1), items, light: { ambient: 0x808080, lights: [lamp] } }], background: 0 };
        const yellow = { camera: t.pixelCamera(1, 1), items: [t.makeSprite(shown[4]!, { tint: 0xffff00 })] };
        renderer.render({ ...picture, textures: [{ target, view: yellow, seesItself: false, background: null }] });
        const before = await renderer.capture(picture);

        // Much later, and after so many frames that the renderer has cleaned up.
        const now = performance.now.bind(performance);
        performance.now = () => now() + 600_000;
        for (let frame = 0; frame < 2000; frame++) renderer.render(t.pictureOf([], t.pixelCamera(5, 1), 0));
        const after = await renderer.capture(picture);
        renderer.destroy();
        return [[...before.data], [...after.data]];
      }, backend);
      expect(after).toEqual(before);
      // None of them was invisible from the start.
      for (let x = 0; x < 5; x++) expect(Math.max(...before!.slice(4 * x, 4 * x + 3))).toBeGreaterThan(100);
      expect(problems).toEqual([]);
    });

    test('stops when destroyed, and leaves the canvas ready for another', async ({ page }) => {
      const result = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const canvas = t.makeCanvas(1, 1);
        const camera = t.pixelCamera(1, 1);
        const image = { width: 1, height: 1, data: new Uint8Array(4) };
        let lost = 0;
        const first = await t.createRenderer(canvas, backend);
        first.onLost = () => lost++;
        const texture = first.createTexture(image);
        first.destroy();
        first.destroy();
        texture.destroy();
        first.render(t.pictureOf([], camera, 0xff0000));
        const captureError = await first
          .capture(t.pictureOf([], camera, 0))
          .catch((error: Error) => error.message);
        let createError = '';
        try {
          first.createTexture(image);
        } catch (error) {
          createError = (error as Error).message;
        }

        const second = await t.createRenderer(canvas, backend);
        second.render(t.pictureOf([], camera, 0x00ff00));
        const pixels = await t.readCanvas(canvas);
        await new Promise((resolve) => setTimeout(resolve, 50));
        return { captureError, createError, pixels, lost };
      }, backend);
      expect(result).toEqual({
        captureError: 'This renderer was destroyed.',
        createError: 'This renderer was destroyed.',
        pixels: [0, 255, 0, 255],
        lost: 0,
      });
      expect(problems).toEqual([]);
    });

    test('tells once that the GPU is gone, and does nothing after that', async ({ page }) => {
      const result = await page.evaluate(async (backend) => {
        const t = window.renderTest;
        const canvas = t.makeCanvas(2, 2);
        const camera = t.pixelCamera(2, 2);
        const watched = backend === 'webgpu' ? t.watchNextDevice() : null;
        const renderer = await t.createRenderer(canvas, backend);
        const reasons: string[] = [];
        const lost = new Promise<void>((resolve) => {
          renderer.onLost = (reason) => {
            reasons.push(reason);
            resolve();
          };
        });
        if (watched) (await watched).destroy();
        else canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
        await lost;

        const image = { width: 1, height: 1, data: new Uint8Array(4) };
        const texture = renderer.createTexture(image);
        renderer.render(t.pictureOf([t.makeSprite(texture)], camera, 0xff0000));
        const captureError = await renderer
          .capture(t.pictureOf([], camera, 0))
          .catch((error: Error) => error.message);
        texture.destroy();
        renderer.destroy();
        await new Promise((resolve) => setTimeout(resolve, 50));
        return { calls: reasons.length, reason: typeof reasons[0], captureError };
      }, backend);
      expect(result).toEqual({
        calls: 1,
        reason: 'string',
        captureError: "Can't capture a frame: the browser took the GPU away.",
      });
    });
  });
}

for (const format of ['rgba8unorm', 'bgra8unorm'] as const) {
  test(`WebGPU captures the right colors from a ${format} canvas`, async ({ page }) => {
    const problems = collectProblems(page);
    await openPage(page);
    const pixels = await page.evaluate(async (format) => {
      navigator.gpu.getPreferredCanvasFormat = () => format;
      const { pixels } = await window.renderTest.drawScene('webgpu', {
        width: 1,
        height: 2,
        textures: [{ width: 1, height: 1, pixels: [[10, 20, 30]] }],
        sprites: [{}],
        background: 0x405060,
      });
      return pixels;
    }, format);
    expect(pixels).toEqual([10, 20, 30, 255, 0x40, 0x50, 0x60, 255]);
    expect(problems).toEqual([]);
  });
}
