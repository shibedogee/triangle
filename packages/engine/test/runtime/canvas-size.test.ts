import { afterEach, describe, expect, test } from 'vitest';
import { fitInside, followCanvasSize } from '../../src/runtime/canvas-size.ts';
import { FakeCanvas, FakeWindow, startTestGame } from './fakes.ts';

const game = { width: 1280, height: 720, aspect: 'forced', cropLimit: 0.07, beyondLimit: 'black' } as const;

function follow(canvas: FakeCanvas, window = new FakeWindow()) {
  const sizes: [number, number][] = [];
  const stop = followCanvasSize(
    canvas as unknown as HTMLCanvasElement,
    game,
    window,
    (width, height) => {
      sizes.push([width, height]);
      canvas.width = width;
      canvas.height = height;
    },
  );
  return { canvas, window, sizes, stop };
}

afterEach(() => {
  new FakeWindow().setObservesPixels(true);
});

describe('the picture inside the canvas', () => {
  test.each([
    [1280, 720, 1280, 720],
    [1600, 720, 1280, 720],
    [1280, 1000, 1280, 720],
    [1, 1, 1, 1],
  ])('a box of %i x %i holds %i x %i', (boxWidth, boxHeight, width, height) => {
    expect(fitInside(boxWidth, boxHeight, 16 / 9)).toEqual({ width, height });
  });

  test('is centered on whole pixels and keeps its shape', () => {
    for (let boxWidth = 300; boxWidth < 1500; boxWidth += 37) {
      const { width, height } = fitInside(boxWidth, 701, 16 / 9);
      expect((boxWidth - width) % 2).toBe(0);
      expect((701 - height) % 2).toBe(0);
      expect(Math.abs(width - (height * 16) / 9)).toBeLessThan(3);
      expect(width).toBeLessThanOrEqual(boxWidth);
      expect(height).toBeLessThanOrEqual(701);
    }
  });
});

describe('following the canvas', () => {
  test('uses physical pixels and leaves bars instead of stretching', () => {
    const canvas = new FakeCanvas();
    const { sizes, window } = follow(canvas, Object.assign(new FakeWindow(), { devicePixelRatio: 2 }));
    expect(sizes).toEqual([[2560, 1440]]);
    expect(canvas.style.objectFit).toBe('contain');
    canvas.show(1000, 720, window.devicePixelRatio);
    expect(sizes.at(-1)).toEqual([2000, 1124]);
    canvas.show(1000, 720, window.devicePixelRatio);
    expect(sizes).toHaveLength(2);
  });

  test('a hidden canvas keeps its size until it is shown', () => {
    const canvas = new FakeCanvas();
    canvas.css = { width: 0, height: 0 };
    const { sizes } = follow(canvas);
    expect(sizes).toEqual([]);
    canvas.show(640, 360);
    canvas.show(0, 0);
    expect(sizes).toEqual([[640, 360]]);
  });

  test('a canvas without a CSS size gets that of the game instead of growing', () => {
    const canvas = new FakeCanvas();
    canvas.css = null;
    const { sizes } = follow(canvas, Object.assign(new FakeWindow(), { devicePixelRatio: 2 }));
    expect(canvas.style).toMatchObject({ width: '1280px', aspectRatio: '1280 / 720' });
    expect(sizes).toEqual([[2560, 1440]]);
    for (const observer of canvas.observers) observer.notify(2);
    expect(sizes).toHaveLength(1);
  });

  test('works in browsers that only tell the CSS size', () => {
    const canvas = new FakeCanvas();
    const window = new FakeWindow();
    window.setObservesPixels(false);
    const { sizes, stop } = follow(canvas, window);
    canvas.show(640, 360);
    window.devicePixelRatio = 1.5;
    window.dispatchEvent(new Event('resize'));
    expect(sizes).toEqual([[1280, 720], [640, 360], [960, 540]]);
    stop();
    window.devicePixelRatio = 1;
    window.dispatchEvent(new Event('resize'));
    expect(sizes).toHaveLength(3);
    expect(canvas.observers.size).toBe(0);
  });

  test('a paused game draws again, because a resized canvas is empty', async () => {
    const { game: paused, canvas, renderer } = await startTestGame();
    const drawn = renderer.frames.length;
    canvas.show(640, 360);
    expect(paused.paused).toBe(true);
    expect(renderer.size).toEqual([640, 360]);
    expect(renderer.frames).toHaveLength(drawn + 1);
  });
});
