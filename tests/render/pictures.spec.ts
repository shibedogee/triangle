import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PNG } from './png.ts';
import { BACKENDS, collectProblems, openPage } from './page.ts';

const NAMES = [
  'mesh',
  'quads',
  'blends',
  'opacity',
  'mask',
  'overlay',
  'light',
  'views',
  'cover',
  'transparent',
  'project shader',
  'project shader in GLSL',
  ...['blur', 'glow', 'outline', 'dropShadow', 'color', 'flash', 'dissolve', 'bloom', 'pixelate'],
  ...['wave', 'sway', 'vignette', 'scanlines', 'chromaticAberration', 'curtain'],
] as const;

test('groups, effects, lights and views look the same with WebGPU and WebGL2', async ({ page }) => {
  const problems = collectProblems(page);
  await openPage(page);
  const all = [];
  for (const backend of BACKENDS) {
    all.push(await page.evaluate((backend) => window.renderTest.drawPictures(backend), backend));
  }
  const [gpu, gl] = all as [Record<string, number[]>, Record<string, number[]>];
  expect(Object.keys(gpu).sort()).toEqual([...NAMES].sort());
  mkdirSync('test-results/pictures', { recursive: true });
  const different: string[] = [];
  for (const name of NAMES) {
    for (const [backend, pixels] of [['webgpu', gpu[name]!], ['webgl2', gl[name]!]] as const) {
      writeFileSync(`test-results/pictures/${name}-${backend}.png`, PNG(96, 64, pixels));
    }
    const worst = gpu[name]!.reduce((most, value, i) => Math.max(most, Math.abs(value - gl[name]![i]!)), 0);
    if (worst > 3) different.push(`${name}: ${worst}`);
  }
  expect(different).toEqual([]);
  expect(problems).toEqual([]);

  const at = (name: string, x: number, y: number): number[] => gpu[name]!.slice((y * 96 + x) * 4, (y * 96 + x) * 4 + 4);
  /** GPUs may round the last bit differently. */
  const near = (color: readonly number[], expected: readonly number[]): void => {
    const isNear = color.every((channel, i) => Math.abs(channel - expected[i]!) <= 1);
    expect(isNear ? expected : color).toEqual(expected);
  };
  // A red square from 32 to 64 across and 16 to 48 down, on blue.
  near(at('opacity', 48, 32), [128, 0, 127, 255]);
  near(at('mask', 34, 32), [0, 0, 255, 255]);
  near(at('mask', 48, 32), [255, 0, 0, 255]);
  near(at('outline', 30, 32), [255, 255, 255, 255]);
  near(at('outline', 20, 32), [0, 0, 255, 255]);
  near(at('dropShadow', 66, 40), [0, 0, 127, 255]);
  near(at('flash', 48, 32), [255, 255, 255, 255]);
  near(at('flash', 10, 32), [0, 0, 255, 255]);
  near(at('cover', 48, 32), [128, 0, 0, 255]);
  near(at('light', 10, 32), [0, 0, 51, 255]);
  near(at('light', 48, 32), [255, 0, 0, 255]);
  near(at('transparent', 10, 32), [0, 0, 0, 0]);
  near(at('transparent', 48, 32), [255, 0, 0, 128]);
  near(at('project shader', 48, 32), [128, 0, 0, 255]);
  // The left half is turned around, and the first row is red.
  near(at('project shader in GLSL', 48, 16), [255, 0, 0, 255]);
  expect(at('project shader in GLSL', 36, 40)).not.toEqual(at('project shader in GLSL', 60, 40));
  near(at('curtain', 5, 32), [0, 255, 0, 255]);
  near(at('curtain', 90, 32), [0, 0, 255, 255]);
  near(at('views', 24, 32), [255, 0, 0, 255]);
  near(at('views', 72, 32), [255, 0, 0, 255]);
  near(at('blends', 15, 15), [255, 0, 255, 255]);
  near(at('scanlines', 5, 10), [0x20, 0x40, 0x60, 255]);
  near(at('scanlines', 5, 11), [0x10, 0x20, 0x30, 255]);
});
