import { describe, expect, test } from 'vitest';
import { type AspectRules, fitPicture, placeInBox, placeOnCanvas } from '../../src/runtime/aspect.ts';
import type { CameraDef } from '../../src/runtime/camera.ts';
import { readProject, type ProjectFile } from '../../src/runtime/files/project-file.ts';
import type { NodeDef } from '../../src/runtime/files/scene-file.ts';
import { PixelAxis } from '../../src/runtime/pixel-grid.ts';
import { Input } from '../../src/incline.ts';
import { STEP, startTestGame } from './fakes.ts';

const rules = (changes: Partial<AspectRules> = {}): AspectRules => ({
  ...{ width: 320, height: 180, aspect: 'forced', cropLimit: 0.1, beyondLimit: 'black', wholeScale: true },
  ...changes,
});
const PER_METER = 16;

/** 20 x 11.25 m, of which 16 pixels make one. */
const start = (nodes: NodeDef[], project: Partial<ProjectFile> = {}, images: Record<string, [number, number]> = { 'a.png': [16, 16], 'odd.png': [5, 7] }) =>
  startTestGame({
    ...{ nodes, images },
    project: {
      ...{ display: { width: 320, height: 180 }, world: { gravity: [0, 0], pixelsPerMeter: PER_METER }, rendering: { pixelArt: true } },
      ...project,
    },
    box: { width: 1000, height: 600 },
  });

describe('a picture that is made larger by whole numbers', () => {
  const sizeOf = (width: number, height: number, changes: Partial<AspectRules> = {}) => {
    const picture = fitPicture({ width, height }, rules(changes));
    const { left, top, scale } = placeInBox({ left: 0, top: 0, width, height }, picture);
    return { picture: [picture.width, picture.height], at: [left, top], scale };
  };

  test('with a forced aspect keeps its resolution, in the middle of black edges', () => {
    expect(sizeOf(1920, 1080)).toEqual({ picture: [320, 180], at: [0, 0], scale: 6 });
    expect(sizeOf(1000, 600)).toEqual({ picture: [320, 180], at: [20, 30], scale: 3 });
    expect(sizeOf(1919, 1079).scale).toBe(5);
  });

  test('is only made smaller on a screen with fewer pixels than the game has', () => {
    expect(sizeOf(160, 90)).toEqual({ picture: [320, 180], at: [0, 0], scale: 0.5 });
  });

  test('with an adaptive aspect uses what is left over to show more of the world', () => {
    const wide = sizeOf(1366, 768, { aspect: 'adaptive' });
    expect(wide.scale).toBe(4);
    expect(wide.picture).toEqual([341, 192]);
    // The next smaller number shows more, up to what the crop limit lets a wide screen show.
    expect(sizeOf(700, 400, { aspect: 'adaptive' })).toMatchObject({ scale: 2, picture: [350, 200] });
    expect(sizeOf(3000, 400, { aspect: 'adaptive' }).picture[0]).toBe(400);
    expect(sizeOf(3000, 400, { aspect: 'adaptive', beyondLimit: 'extend' })).toMatchObject({ scale: 2, picture: [1500, 200] });
  });

  test('never cuts off more than the crop limit, on no screen', () => {
    for (let width = 330; width < 2600; width += 37) {
      for (let height = 190; height < 1500; height += 41) {
        const { picture, scale } = sizeOf(width, height, { aspect: 'adaptive' });
        expect(scale).toBeCloseTo(Math.round(scale), 9);
        expect(picture[0]).toBeGreaterThanOrEqual(320 * 0.8);
        expect(picture[1]).toBeGreaterThanOrEqual(180 * 0.8);
        expect(picture[0]! * scale).toBeLessThanOrEqual(width + 1e-6);
        expect(picture[1]! * scale).toBeLessThanOrEqual(height + 1e-6);
      }
    }
  });

  test('fills whole pixels of the canvas', () => {
    const screen = { width: 1001, height: 603 };
    expect(placeOnCanvas(screen, fitPicture(screen, rules()))).toEqual({ x: 20, y: 31, width: 960, height: 540 });
    const exact = { width: 1920, height: 1080 };
    expect(placeOnCanvas(exact, fitPicture(exact, rules()))).toBeNull();
    expect(placeOnCanvas(exact, { width: 320, height: 200 })).toBeNull();
  });

  test('leaves the edges of the canvas black in a game, and takes the pointer at the right place', async () => {
    const { game, renderer, canvas } = await start([{ name: 'C', camera: {} }]);
    game.advance(STEP);
    expect(renderer.size).toEqual([1000, 600]);
    expect(renderer.lastPicture!.area).toEqual({ x: 20, y: 30, width: 960, height: 540 });
    canvas.pointer('move', 20 + 3 * 160, 30 + 3 * 90);
    game.advance(STEP);
    expect(Input.pointer).toMatchObject({ x: 160, y: 90 });
    canvas.show(1920, 1080);
    game.advance(STEP);
    expect(renderer.lastPicture!.area).toBeNull();
  });
});

describe('the settings of a project', () => {
  const read = (rendering: ProjectFile['rendering'], display?: ProjectFile['display']) => {
    const project = readProject({ format: 1, name: 'G', startScene: 'a.scene', ...(rendering && { rendering }), ...(display && { display }) });
    return [project.rendering.textureFilter, project.rendering.snapToPixels, project.display.wholeScale];
  };

  test('"pixelArt" turns on all of it, and each part can be set alone', () => {
    expect(read(undefined)).toEqual(['nearest', false, false]);
    expect(read({ pixelArt: true })).toEqual(['nearest', true, true]);
    expect(read({ pixelArt: true, snapToPixels: false })).toEqual(['nearest', false, true]);
    expect(read({ pixelArt: true }, { wholeScale: false })).toEqual(['nearest', true, false]);
    expect(read({ snapToPixels: true, textureFilter: 'linear' }, { wholeScale: true })).toEqual(['linear', true, true]);
  });
});

/** In pixels of the images. */
const pixels = (meters: number): number => meters * PER_METER;
const isWhole = (value: number): boolean => Math.abs(value - Math.round(value)) < 1e-6;

describe('drawing on whole pixels', () => {
  test('moves the picture, and the nodes stay where they are', async () => {
    const { game, renderer } = await start([
      { name: 'A', position: [1.01, 2.02], sprite: { texture: 'a.png' }, children: [{ name: 'B', position: [0.5, 0], sprite: { texture: 'a.png' } }] },
    ]);
    game.advance(STEP);
    const [a, b] = renderer.lastFrame.sprites;
    expect(pixels(a!.tx)).toBeCloseTo(16);
    expect(pixels(a!.ty)).toBeCloseTo(32);
    expect(b!.tx - a!.tx).toBeCloseTo(0.5);
    expect(game.scene.find('A')!.position).toMatchObject({ x: 1.01, y: 2.02 });
  });

  test('puts the corner of a picture with odd sides on a pixel, whichever way it looks', async () => {
    const { game, renderer } = await start([
      { name: 'A', position: [1, 1], sprite: { texture: 'odd.png' } },
      { name: 'B', position: [1, 1], scale: [-1, 1], sprite: { texture: 'odd.png' } },
      { name: 'C', position: [1, 1], rotation: Math.PI / 2, sprite: { texture: 'odd.png' } },
    ]);
    game.advance(STEP);
    const [a, b, c] = renderer.lastFrame.sprites;
    expect(isWhole(pixels(a!.tx) - 2.5)).toBe(true);
    expect(isWhole(pixels(a!.ty) - 3.5)).toBe(true);
    expect(b!.tx).toBeCloseTo(a!.tx);
    expect(isWhole(pixels(c!.tx) - 3.5)).toBe(true);
    expect(isWhole(pixels(c!.ty) - 2.5)).toBe(true);
  });

  test('is off unless the project asks for it', async () => {
    const { game, renderer } = await start([{ name: 'A', position: [1.01, 2.02], sprite: { texture: 'a.png' } }], { rendering: {} });
    game.advance(STEP);
    expect(renderer.lastFrame.sprites[0]).toMatchObject({ tx: 1.01, ty: 2.02 });
  });

  test('puts the edges of the picture between pixels, also with an odd number of them', async () => {
    const { game, renderer } = await start([{ name: 'C', position: [1.03, 0], camera: { zoom: 2 } }], { display: { width: 322, height: 181 } });
    game.advance(STEP);
    const { x, y, width, height } = renderer.lastFrame.camera;
    expect(isWhole(pixels(x - width / 2))).toBe(true);
    expect(isWhole(pixels(y - height / 2))).toBe(true);
  });

  test('never shows the pixel beside the limits of the camera', async () => {
    const { game, renderer } = await start([{ name: 'C', position: [-50, 50], camera: { limits: { x: -10.03, y: 0, width: 40, height: 20.02 } } }]);
    game.advance(STEP);
    const { x, y, width, height } = renderer.lastFrame.camera;
    expect(x - width / 2).toBeGreaterThanOrEqual(-10.03);
    expect(x - width / 2).toBeCloseTo(-10);
    expect(y + height / 2).toBeCloseTo(20);
  });

  test('a turned camera is left alone', async () => {
    const { game, renderer } = await start([{ name: 'C', position: [1.03, 0], rotation: 0.3, camera: {} }]);
    game.advance(STEP);
    expect(renderer.lastFrame.camera.x).toBeCloseTo(1.03);
  });
});

describe('a camera that goes along with a node', () => {
  /** Where the node is on the screen and where the picture is in the world, for each frame. */
  const follow = async (camera: CameraDef, speedAt: (frame: number) => number, frames = 400) => {
    const { game, renderer } = await start([
      { name: 'Hero', sprite: { texture: 'a.png' } },
      { name: 'Camera', camera: { follow: 'Hero', ...camera } },
    ]);
    const hero = game.scene.find('Hero')!;
    const onScreen: number[] = [];
    const picture: number[] = [];
    for (let frame = 0; frame < frames; frame++) {
      hero.position.x += speedAt(frame) * STEP;
      game.advance(STEP);
      const { sprites, camera: view } = renderer.lastFrame;
      onScreen.push(Math.round(pixels(sprites[0]!.tx - view.x)));
      picture.push(Math.round(pixels(view.x)));
    }
    return { onScreen, picture };
  };
  const stepsOf = (values: readonly number[]): number[] => values.slice(1).map((value, index) => value - values[index]!);

  test('keeps it at the same pixel of the screen', async () => {
    const { onScreen } = await follow({}, () => 1.37);
    expect(new Set(onScreen).size).toBe(1);
  });

  test('and smoothly, it doesn\'t tremble, and the world never goes backwards', async () => {
    for (const speed of [0.4, 1.37, 3.1, 7.77]) {
      const { onScreen, picture } = await follow({ smoothing: 0.3 }, (frame) => (frame < 250 ? speed : 0));
      expect(Math.min(...stepsOf(picture))).toBeGreaterThanOrEqual(0);
      // It moves away from the middle while the camera gets faster, and back once it has stopped.
      const steps = stepsOf(onScreen);
      expect(Math.min(...steps.slice(0, 240))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...steps.slice(252))).toBeLessThanOrEqual(0);
      expect(Math.abs(onScreen.at(-1)!)).toBeLessThanOrEqual(1);
    }
  });

  test('stands still while the node is in the dead zone', async () => {
    const { picture } = await follow({ deadZone: [4, 4] }, (frame) => (frame < 80 ? 1.3 : 0));
    expect(new Set(picture).size).toBe(1);
    const further = await follow({ deadZone: [4, 4] }, () => 1.3);
    expect(Math.min(...stepsOf(further.picture))).toBe(0);
    expect(Math.max(...stepsOf(further.picture))).toBe(1);
  });

  test('is right again after a jump', () => {
    const axis = new PixelAxis();
    expect(axis.move(0.4, 0.4, 0)).toBe(0);
    expect(axis.move(100.4, 0.4, 0)).toBe(100);
    expect(axis.move(100.4, 100.4, 100)).toBe(100);
  });
});
