import { describe, expect, test } from 'vitest';
import { Display, Input, Node2D, type UiElement } from '../../src/incline.ts';
import { alwaysShown, type AspectRules, pictureOn, placeInBox, sizeToShrink } from '../../src/runtime/aspect.ts';
import { createPage } from '../../src/runtime/browser-page.ts';
import type { ProjectFile } from '../../src/runtime/files/project-file.ts';
import { fitInside } from '../../src/runtime/canvas-size.ts';
import { FakeCanvas, FakeWindow, STEP, startTestGame, type TestSetup } from './fakes.ts';

const rules = (changes: Partial<AspectRules> = {}): AspectRules => ({
  ...{ width: 1600, height: 900, aspect: 'adaptive', cropLimit: 0.1, beyondLimit: 'black' },
  ...changes,
});

describe('the picture of a game with the aspect "forced"', () => {
  test.each([0.5, 4 / 3, 16 / 9, 32 / 9])('is the same on a screen of %f to 1', (screen) => {
    expect(pictureOn(screen, rules({ aspect: 'forced' }))).toEqual({ width: 1600, height: 900 });
  });
});

describe('the picture of a game with the aspect "adaptive"', () => {
  test('is the resolution on a screen of the same shape', () => {
    const { width, height } = pictureOn(16 / 9, rules());
    expect(width).toBeCloseTo(1600);
    expect(height).toBeCloseTo(900);
  });

  test.each([4 / 3, 16 / 10, 1.9, 21 / 9])('shows the same amount of the world on a screen of %f to 1, and fills it', (screen) => {
    const { width, height } = pictureOn(screen, rules());
    expect(width / height).toBeCloseTo(screen);
    expect(width * height).toBeCloseTo(1600 * 900);
  });

  test('sees more at the sides of a wider screen, and less at the top and bottom', () => {
    const { width, height } = pictureOn(21 / 9, rules());
    expect(width).toBeGreaterThan(1600);
    expect(height).toBeLessThan(900);
  });

  test('stops at the crop limit and leaves black edges on wider and on narrower screens', () => {
    // Each edge may lose a tenth, so 8 of 10 parts are left.
    const wide = pictureOn(10, rules());
    expect(wide.height).toBeCloseTo(720);
    expect(wide.width).toBeCloseTo(2000);
    const narrow = pictureOn(0.1, rules());
    expect(narrow.width).toBeCloseTo(1280);
    expect(narrow.height).toBeCloseTo(1125);
  });

  test('goes on beyond the crop limit if it may extend', () => {
    const wide = pictureOn(10, rules({ beyondLimit: 'extend' }));
    expect(wide.height).toBeCloseTo(720);
    expect(wide.width).toBeCloseTo(7200);
    const narrow = pictureOn(0.1, rules({ beyondLimit: 'extend' }));
    expect(narrow.width).toBeCloseTo(1280);
    expect(narrow.height).toBeCloseTo(12800);
  });

  test('never crops with a limit of 0', () => {
    expect(pictureOn(3, rules({ cropLimit: 0 }))).toEqual({ width: 1600, height: 900 });
    const extended = pictureOn(3, rules({ cropLimit: 0, beyondLimit: 'extend' }));
    expect(extended.height).toBeCloseTo(900);
    expect(extended.width).toBeCloseTo(2700);
  });
});

test('every screen shows what is inside the crop limit', () => {
  expect(alwaysShown(rules())).toEqual({ width: 1280, height: 720 });
  expect(alwaysShown(rules({ aspect: 'forced' }))).toEqual({ width: 1600, height: 900 });
});

test('the picture is in the middle of its box, as large as it fits', () => {
  expect(placeInBox({ left: 10, top: 20, width: 1000, height: 450 }, { width: 1600, height: 900 })).toEqual({ left: 110, top: 20, scale: 0.5 });
  expect(placeInBox({ left: 0, top: 0, width: 800, height: 1000 }, { width: 1600, height: 900 })).toEqual({ left: 0, top: 275, scale: 0.5 });
});

describe('a picture on fewer pixels than the game has', () => {
  test('is drawn in the size of the game first', () => {
    expect(sizeToShrink({ width: 800, height: 450 }, { width: 1600, height: 900 })).toEqual({ width: 1600, height: 900 });
    // No row may be missing from a picture whose size isn't whole.
    expect(sizeToShrink({ width: 800, height: 420 }, { width: 1657.3, height: 868.9 })).toEqual({ width: 1658, height: 869 });
    expect(sizeToShrink({ width: 1590, height: 900 }, { width: 1600, height: 900 })).toEqual({ width: 1600, height: 900 });
  });

  test('is drawn at once if there are as many pixels, or only rounding took some', () => {
    for (const [width, height] of [[1600, 900], [3200, 1800], [1601, 900], [1600, 901], [1601, 901], [2000, 900]] as const) {
      expect(sizeToShrink(fitInside(width, height, 16 / 9), { width: 1600, height: 900 }), `${width} x ${height}`).toBeNull();
    }
  });

  test('is told to the renderer, and no longer once the canvas is large enough', async () => {
    const { game, renderer, canvas } = await startTestGame({
      nodes: [{ name: 'C', camera: {} }],
      project: { display: { width: 640, height: 480 } },
      box: { width: 320, height: 240 },
    });
    game.advance(STEP);
    expect(renderer.size).toEqual([320, 240]);
    expect(renderer.lastPicture!.resolution).toEqual({ width: 640, height: 480 });
    for (const [width, height] of [[640, 480], [960, 720]] as const) {
      canvas.show(width, height);
      game.advance(STEP);
      expect(renderer.size).toEqual([width, height]);
      expect(renderer.lastPicture!.resolution).toBeNull();
    }
  });
});

describe('a game with the aspect "adaptive"', () => {
  /** 40 x 30 m, and 32 x 24 m of them are on every screen. */
  const start = (display: ProjectFile['display'] = {}, more: Partial<TestSetup> = {}) =>
    startTestGame({
      project: { display: { width: 400, height: 300, aspect: 'adaptive', cropLimit: 0.1, ...display }, world: { pixelsPerMeter: 10 } },
      box: { width: 400, height: 300 },
      ...more,
    });

  test('its camera sees what fits the screen, without stretching it', async () => {
    const { game, canvas, renderer } = await start();
    canvas.show(1200, 625);
    game.advance(STEP);
    const { width, height } = renderer.lastFrame.camera;
    expect(renderer.size).toEqual([1200, 625]);
    expect(width / height).toBeCloseTo(1200 / 625);
    expect(width * height).toBeCloseTo(40 * 30);
    expect(width).toBeGreaterThan(40);
  });

  test('beyond the crop limit it has black edges, or goes on', async () => {
    const black = await start();
    black.canvas.show(3000, 480);
    black.game.advance(STEP);
    expect(black.renderer.size).toEqual([1000, 480]);
    expect(black.canvas.style.backgroundColor).toBe('black');
    expect(black.renderer.lastFrame.camera).toMatchObject({ width: 50, height: 24 });
    const extended = await start({ beyondLimit: 'extend' });
    extended.canvas.show(3000, 480);
    extended.game.advance(STEP);
    expect(extended.renderer.size).toEqual([3000, 480]);
    expect(extended.renderer.lastFrame.camera).toMatchObject({ width: 150, height: 24 });
  });

  test('scripts know the size from the start, and are told when it changes', async () => {
    const seen: string[] = [];
    class Watcher extends Node2D {
      override onReady() {
        seen.push(`${Math.round(Display.width)} x ${Math.round(Display.height)}`);
        Display.onResize(() => seen.push(`${Math.round(Display.width)} x ${Math.round(Display.height)}`));
      }
    }
    const { canvas } = await start({}, {
      nodes: [{ name: 'W', script: { file: 'watcher.ts' } }],
      scripts: { 'watcher.ts': Watcher },
      box: { width: 3000, height: 480 },
    });
    expect(seen).toEqual(['500 x 240']);
    canvas.show(800, 600);
    expect(seen).toEqual(['500 x 240', '400 x 300']);
    // The same shape in another size changes nothing for the game.
    canvas.show(400, 300);
    expect(seen).toHaveLength(2);
  });

  test('a paused game shows its new shape at once', async () => {
    const { canvas, renderer, game } = await start({ beyondLimit: 'extend' });
    game.advance(STEP);
    canvas.show(3000, 480);
    expect(renderer.lastFrame.camera).toMatchObject({ width: 150, height: 24 });
  });

  test('what a listener sees and changes belongs to the new shape, also in a paused game', async () => {
    const seen: number[] = [];
    class Follower extends Node2D {
      override onReady() {
        Display.onResize(() => {
          const { view } = this.scene.find('Eye')!.camera;
          seen.push(view.width);
          this.position.x = view.width / 2;
        });
      }
    }
    const { canvas, renderer } = await start({ beyondLimit: 'extend' }, {
      nodes: [
        { name: 'Eye', camera: {} },
        { name: 'F', script: { file: 'follower.ts' }, sprite: { texture: 'dot.png' } },
      ],
      images: { 'dot.png': [10, 10] },
      scripts: { 'follower.ts': Follower },
    });
    canvas.show(3000, 480);
    expect(seen).toEqual([150]);
    expect(renderer.lastFrame.sprites[0]).toMatchObject({ tx: 75 });
  });

  test('elements of the user interface hold on to the edges that are seen', async () => {
    const { canvas, game } = await start({ beyondLimit: 'extend' }, {
      nodes: [{ name: 'B', type: 'Panel', anchor: 'bottomRight', width: 100, height: 50 }],
    });
    canvas.show(3000, 480);
    game.advance(STEP);
    const { x, y } = game.scene.find<UiElement>('B')!.bounds;
    expect([x, y]).toEqual([1400, 190]);
  });

  test('the pointer is where the picture shows it', async () => {
    const { canvas, game } = await start({}, {
      project: {
        display: { width: 400, height: 300, aspect: 'adaptive', cropLimit: 0.1 },
        world: { pixelsPerMeter: 10 },
        input: { actions: { left: { kind: 'button', bindings: [{ touch: 'left' }] }, right: { kind: 'button', bindings: [{ touch: 'right' }] } } },
      },
    });
    // The picture has 1000 of the 3000 pixels, with edges of 1000 beside it.
    canvas.show(3000, 480);
    canvas.pointer('down', 1960, 480, 1, { pointerType: 'touch' });
    game.advance(STEP);
    expect(Input.pointer.x).toBeCloseTo(480);
    expect(Input.pointer.y).toBeCloseTo(240);
    expect(Input.pointer.world.x).toBeCloseTo(23);
    expect(Input.pointer.world.y).toBeCloseTo(12);
    expect([Input.down('left'), Input.down('right')]).toEqual([false, true]);
    canvas.pointer('up', 1960, 480, 0, { pointerType: 'touch' });
    canvas.pointer('down', 1470, 100, 1, { pointerType: 'touch' });
    game.advance(STEP);
    expect([Input.down('left'), Input.down('right')]).toEqual([true, false]);
  });
});

test('a notch counts only where it covers the picture, and not the black edges', () => {
  const canvas = new FakeCanvas();
  canvas.css = { width: 1000, height: 450 };
  const probe = { style: {}, remove: () => {} };
  const window = new FakeWindow();
  Object.assign(window.document, { createElement: () => probe, body: { append: () => {} } });
  Object.assign(window, { innerWidth: 1000, innerHeight: 450, getComputedStyle: () => ({ paddingLeft: '180px', paddingTop: '0px', paddingRight: '40px', paddingBottom: '45px' }) });
  const size = { width: 1600, height: 900 };
  const page = createPage(canvas as unknown as HTMLCanvasElement, window, size);
  // The picture is 800 wide, with edges of 100.
  expect(page.safeArea).toEqual({ left: 0.1, top: 0, right: 0, bottom: 0.1 });
  Object.assign(size, { width: 2000 });
  page.measure();
  expect(page.safeArea).toEqual({ left: 0.18, top: 0, right: 0.04, bottom: 0.1 });
});
