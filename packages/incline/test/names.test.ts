import { readFileSync } from 'node:fs';
import { INCLINE_NAMES } from '@triangle/scripts';
import { expect, test } from 'vitest';
import { namesPage } from '../make-names.ts';

test('the page with all names is up to date. "npm run names -w incline" writes it again', () => {
  const page = readFileSync(new URL('../names.md', import.meta.url), 'utf8');
  expect(page).toBe(namesPage());
  for (const name of INCLINE_NAMES) expect(page).toMatch(new RegExp(`^- \`${name}\`: \\w`, 'm'));
});
