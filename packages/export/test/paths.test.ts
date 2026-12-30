/** Triangle has to start from any folder, also from one like "My Projects" or on a drive of Windows. */
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

test('no file finds its folder through the path of an address, which has %20 for a space and /C: for a drive', () => {
  const root = join(import.meta.dirname, '../../..');
  const files = globSync(['*.{ts,mjs,js}', '{games,packages,tests}/**/*.{ts,tsx,mjs,js}'], { cwd: root, exclude: (path) => /(?:^|[\\/])(?:node_modules|dist|dart2js|build)$/.test(path) });
  expect(files.length).toBeGreaterThan(200);
  expect(files.filter((path) => /import\.meta\.url\)\.pathname/.test(readFileSync(join(root, path), 'utf8')))).toEqual([]);
});

test('the file that starts Triangle has the line ends of Windows, without which it skips lines', () => {
  const lines = readFileSync(join(import.meta.dirname, '../../../Start Triangle.cmd'), 'utf8').split('\n');
  expect(lines.pop()).toBe('');
  expect(lines.filter((line) => !line.endsWith('\r'))).toEqual([]);
});
