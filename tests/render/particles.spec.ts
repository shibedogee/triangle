import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PNG } from './png.ts';
import { BACKENDS, collectProblems, openPage } from './page.ts';

/** How many pixels differ by more than a few steps of 255. */
function differing(one: readonly number[], other: readonly number[]): number {
  let count = 0;
  for (let i = 0; i < one.length; i += 4) {
    if ([0, 1, 2].some((channel) => Math.abs(one[i + channel]! - other[i + channel]!) > 6)) count += 1;
  }
  return count;
}

test('particles that the graphics card moves look like the others, on both graphics APIs', async ({ page }) => {
  // Software WebGPU takes 20 seconds for this, and longer beside other tests.
  test.slow();
  const problems = collectProblems(page);
  const all = [];
  mkdirSync('test-results/pictures', { recursive: true });
  for (const backend of BACKENDS) {
    await openPage(page);
    const pictures = await page.evaluate((backend) => window.renderTest.drawParticles(backend), backend);
    all.push(pictures);
    for (const [name, { mesh, field }] of Object.entries(pictures)) {
      writeFileSync(`test-results/pictures/particles ${name}-${backend}.png`, PNG(192, 256, [...mesh, ...field]));
    }
  }
  expect(problems).toEqual([]);
  const [webgpu, webgl2] = all;
  const result = Object.keys(webgpu!).map((name) => {
    const [gpu, gl] = [webgpu![name]!, webgl2![name]!];
    const background = gpu.field.slice(0, 4);
    const empty = gpu.field.filter((_, i) => i % 4 === 0 && gpu.field.slice(i, i + 3).every((value, channel) => value === background[channel])).length;
    return { name, empty, webgpu: differing(gpu.mesh, gpu.field), webgl2: differing(gl.mesh, gl.field), both: differing(gpu.field, gl.field) };
  });
  // Where a corner is right at the middle of a pixel, one of them may draw it and the other not.
  const wrong = result.filter(({ empty, webgpu, webgl2, both }) => empty > 192 * 128 - 100 || Math.max(webgpu, webgl2, both) > 40);
  expect(wrong).toEqual([]);
});

for (const backend of BACKENDS) {
  test(`they cost the game itself next to nothing with ${backend}`, async ({ page }) => {
    await openPage(page);
    const { mesh, field } = await page.evaluate((backend) => window.renderTest.timeParticles(backend, 10_000), backend);
    // It was 30 to 80 times less when this was written.
    expect(field).toBeLessThan(mesh / 4);
  });
}
