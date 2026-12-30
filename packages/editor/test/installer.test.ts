import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

// People have installers that were built long ago, and each of them gets the newest files from `main`.
test('installers find what they need in the newest Triangle', () => {
  const { node } = JSON.parse(read('installer.json')) as { node: { version: string; archives: Record<string, { file: string; sha256: string; size: number }> } };
  expect(node.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(Object.keys(node.archives).sort()).toEqual(['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64']);
  for (const { file, sha256, size } of Object.values(node.archives)) {
    expect(file).toMatch(/^[\w-]+\.(zip|tar\.gz)$/);
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(size).toBeGreaterThan(1e7);
  }
  expect(JSON.parse(read('package.json'))).toHaveProperty('version');
  const start = read('start.mjs');
  expect(start).toContain("includes('--install')");
  expect(start).toContain("ADDRESS = 'http://localhost:5180/'");
});
