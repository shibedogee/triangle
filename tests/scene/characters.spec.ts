import { expect, test } from '@playwright/test';
import { BACKENDS } from '../render/page.ts';
import { PNG } from '../render/png.ts';
import { difference, play, startScene, type TestScene } from './scene.ts';

const box = (name: string, y: number, z: number, color: string, size: readonly [number, number]) => ({
  name, position: [0, y] as const, z, sprite: { texture: 'white.png', size, tint: color },
});
/** A red body with a green shield in front of it and a blue cape behind it. Their places say otherwise. */
const knight = (name: string, x: number, y: number, drawsAsOne: boolean) => ({
  name, position: [x, y] as const, layer: 'Entities', ...(drawsAsOne && { drawsAsOne }),
  children: [box('Shield', -1, 1, '#00ff00', [1, 1]), box('Cape', 1, -1, '#0000ff', [3, 3]), box('Body', 0, 0, '#ff0000', [2, 4])],
});

const scene: TestScene = {
  project: { layers: [{ name: 'Entities', z: 0, sortBy: 'y' }] },
  files: { 'white.png': PNG(1, 1, [255, 255, 255, 255]) },
  nodes: [
    // On the left the parts are sorted one by one, and on the right each knight is one.
    knight('Front', -5, 1, false), knight('Back', -6, -1, false),
    knight('Front as one', 5, 1, true), knight('Back as one', 4, -1, true),
  ],
};

test('a character that is drawn as one keeps its parts together, on both graphics APIs', async ({ page }) => {
  const pictures: Awaited<ReturnType<typeof play>>[] = [];
  for (const backend of BACKENDS) {
    const problems = await startScene(page, backend, scene);
    pictures.push(await play(page, 1 / 60, `characters-${backend}`));
    expect(problems).toEqual([]);
  }
  expect(difference(pictures[0]!, pictures[1]!)).toBeLessThanOrEqual(2);
  const at = (x: number, y: number): string => pictures[0]!.at(320 + x * 32, 180 + y * 32).slice(0, 6);
  // The shield is in front of its body, although it is higher up.
  expect(at(5, 0)).toBe('00ff00');
  expect(at(4, -2)).toBe('00ff00');
  // All of the one in front covers the one behind it, its cape too.
  expect(at(3.75, 0.75)).toBe('0000ff');
  expect(at(-6.25, 0.75)).toBe('ff0000');
  expect(at(3.75, 0.25)).toBe('ff0000');
});
