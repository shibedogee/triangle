import { describe, expect, test } from 'vitest';
import type { ProjectFile } from 'triangle/files';
import { aboutScreen, customRatio, displayOf, isShape, resized, resolutionFor, rulesOf, SCREENS, screenBox, SHAPES } from '../src/project/aspect.ts';

const project = (display: ProjectFile['display']): ProjectFile => ({ format: 1, name: 'Test', startScene: 'a.scene', display });

describe('the resolution of a shape', () => {
  test.each([
    [16 / 9, 1280, 720],
    [4 / 3, 960, 720],
    [16 / 10, 1152, 720],
    [21 / 9, 1680, 720],
    [1, 720, 720],
    [9 / 16, 720, 1280],
  ])('%f to 1 keeps the shorter side of 1280 x 720', (ratio, width, height) => {
    expect(resolutionFor(ratio, { width: 1280, height: 720 })).toEqual({ width, height });
  });

  test('goes back to where it was', () => {
    const upright = resolutionFor(9 / 16, { width: 320, height: 180 });
    expect(upright).toEqual({ width: 180, height: 320 });
    expect(resolutionFor(16 / 9, upright)).toEqual({ width: 320, height: 180 });
  });

  test('stays within what the settings allow', () => {
    expect(resolutionFor(100, { width: 1280, height: 720 })).toEqual({ width: 8192, height: 82 });
    expect(resolutionFor(1 / 100, { width: 20, height: 20 })).toEqual({ width: 20, height: 2000 });
  });
});

test('one side of the resolution takes the other one along', () => {
  expect(resized('width', 640, 16 / 9)).toEqual({ width: 640, height: 360 });
  expect(resized('height', 1080, 4 / 3)).toEqual({ width: 1440, height: 1080 });
  expect(resized('height', 8192, 16 / 9)).toEqual({ width: 8192, height: 4608 });
});

test('a shape is known by the resolution, also where it is rounded', () => {
  const shapeOf = (width: number, height: number) => SHAPES.find(({ ratio }) => isShape({ width, height }, ratio))?.name;
  expect(shapeOf(1366, 768)).toBe('16:9');
  expect(shapeOf(800, 450)).toBe('16:9');
  expect(shapeOf(640, 480)).toBe('4:3');
  expect(shapeOf(420, 180)).toBe('21:9');
  expect(shapeOf(1000, 700)).toBe(undefined);
});

test('a ratio of one’s own is shown in small numbers', () => {
  expect(customRatio({ width: 1000, height: 600 })).toEqual([5, 3]);
  expect(customRatio({ width: 1721, height: 720 })).toEqual([2.39, 1]);
  expect(customRatio({ width: 720, height: 1721 })).toEqual([1, 2.39]);
});

describe('trying a screen', () => {
  const adaptive = project({ width: 1600, height: 900, aspect: 'adaptive', cropLimit: 0.1 });

  test('without one the picture is that of the project', () => {
    expect(displayOf(adaptive, 'project')).toEqual({ width: 1600, height: 900, perMeter: 32 });
    expect(displayOf(undefined, 'project')).toEqual({ width: 1280, height: 720, perMeter: 32 });
  });

  test('the picture changes with "adaptive" only', () => {
    expect(displayOf(adaptive, 'superwide').height).toBeCloseTo(720);
    expect(displayOf(project({ width: 1600, height: 900 }), 'superwide')).toMatchObject({ width: 1600, height: 900 });
  });

  test('the screen holds all of the picture, and what is beside it is black', () => {
    const box = screenBox(project({ width: 1600, height: 900 }), 'superwide');
    expect(box.height).toBeCloseTo(900);
    expect(box.width).toBeCloseTo(3200);
    const upright = screenBox(project({ width: 1600, height: 900 }), 'phone-upright');
    expect(upright.width).toBeCloseTo(1600);
    expect(upright.height).toBeCloseTo((1600 * 19.5) / 9);
  });

  test('a screen that is no longer known counts as none', () => {
    expect(displayOf(adaptive, 'watch')).toMatchObject({ width: 1600, height: 900 });
  });
});

describe('what a screen does to the game, in words', () => {
  const about = (display: ProjectFile['display'], id: string) => aboutScreen(project({ width: 1600, height: 900, ...display }), SCREENS.find((each) => each.id === id)!);

  test.each([
    [{}, 'wide', 'all of it'],
    [{}, 'superwide', 'black at the sides'],
    [{}, 'phone-upright', 'black above and below'],
    [{ aspect: 'adaptive' }, 'wide', 'all of it'],
    [{ aspect: 'adaptive', cropLimit: 0.1 }, 'ultrawide', '16 % wider, 7 % less above and below'],
    [{ aspect: 'adaptive', cropLimit: 0.1 }, 'superwide', '25 % wider, 10 % less above and below, black at the sides'],
    [{ aspect: 'adaptive', cropLimit: 0.1, beyondLimit: 'extend' }, 'superwide', '60 % wider, 10 % less above and below'],
    [{ aspect: 'adaptive', cropLimit: 0, beyondLimit: 'extend' }, 'old', '33 % taller'],
    [{ aspect: 'adaptive', cropLimit: 0.1 }, 'old', '15 % taller, 7 % less at the sides'],
  ] as const)('%j on %s: %s', (display, id, words) => {
    expect(about(display, id)).toBe(words);
  });
});

describe('scaling by whole numbers', () => {
  const small = (more: Partial<ProjectFile>): ProjectFile => ({ ...project({ width: 320, height: 180 }), ...more });
  const pixelArt = small({ rendering: { pixelArt: true } });
  const about = (file: ProjectFile, id: string) => aboutScreen(file, SCREENS.find((each) => each.id === id)!);

  test('comes with pixel art, unless the project says something else', () => {
    expect(rulesOf(pixelArt).wholeScale).toBe(true);
    expect(rulesOf(small({})).wholeScale).toBe(false);
    expect(rulesOf({ ...pixelArt, display: { wholeScale: false } }).wholeScale).toBe(false);
    expect(rulesOf(small({ display: { wholeScale: true } })).wholeScale).toBe(true);
  });

  test('says how large the pixels are, and what is black', () => {
    expect(about(pixelArt, 'wide')).toBe('6×');
    expect(about(pixelArt, 'laptop')).toBe('6×, black above and below');
    expect(about(pixelArt, 'old')).toBe('6×, black all around');
    expect(about(small({ display: { width: 1280, height: 720, wholeScale: true } }), 'phone-upright')).toBe('too few pixels for 1×, black above and below');
  });

  test('the screen that is tried is as large as its pixels say', () => {
    const { width, height } = screenBox(pixelArt, 'old');
    expect([width, height]).toEqual([expect.closeTo(2048 / 6), 256]);
  });

  test('a picture that adapts takes the pixels that are left', () => {
    const adaptive = small({ display: { width: 320, height: 180, aspect: 'adaptive', beyondLimit: 'extend' }, rendering: { pixelArt: true } });
    expect(displayOf(adaptive, 'laptop')).toMatchObject({ width: 320, height: 200 });
    expect(about(adaptive, 'laptop')).toBe('6×, 11 % taller');
  });
});
