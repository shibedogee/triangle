/** The small project in AGENTS.md, which AI agents copy. It has to be right in every line. */
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exportGame, type FileSource } from '@triangle/export';
import * as esbuild from 'esbuild';
import { expect, test } from 'vitest';
import { guideProject } from './guide-project.ts';

const root = join(import.meta.dirname, '../../..');
const written = guideProject();

test('the project in the guide for AI agents can be exported without a warning', async () => {
  expect(Object.keys(written).sort()).toEqual(['prefabs/coin.prefab', 'project.triangle', 'scenes/main.scene', 'scripts/coin.coffee', 'scripts/player.ts']);
  // Its pictures and its sound are those of the example game.
  const borrowed = ['sprites/ball.png', 'sprites/coin.png', 'sprites/crate.png', 'sounds/coin.wav'];
  const source: FileSource = {
    list: async () => [...Object.keys(written), ...borrowed],
    read: async (path) => (borrowed.includes(path) ? new Uint8Array(readFileSync(join(root, 'games/first-playable', path))) : written[path] === undefined ? null : new TextEncoder().encode(written[path])),
  };
  const engine: FileSource = { list: async () => ['page.js'], read: async () => new Uint8Array() };
  const { warnings, notes, unused } = await exportGame({ esbuild, source, engine });
  expect([warnings, notes, unused]).toEqual([[], [], []]);
});

test('the links in the guides lead somewhere', () => {
  for (const name of ['README.md', 'AGENTS.md']) {
    const links = [...readFileSync(join(root, name), 'utf8').matchAll(/(?:\]\(|src(?:set)?=")([^)"#]+)/g)].map(([, link]) => link!).filter((link) => !/^(?:https?:|\.\.\/)/.test(link));
    expect(links.length).toBeGreaterThan(3);
    expect(links.filter((link) => globSync(link, { cwd: root }).length === 0)).toEqual([]);
  }
});
