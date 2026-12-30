import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { licensesOf } from '../../export/src/notices.ts';
import { authorIn, credits } from '../credits.ts';

const [game, native, editor] = credits();
const row = (name: string) => [...game!.rows, ...editor!.rows].find((each) => each.name === name);

test('the credits name everything that is in games and in the editor', () => {
  expect(game!.rows).toHaveLength(licensesOf(['triangle']).length);
  // CodeMirror, Lezer and Preact Signals are several packages each, with one license.
  const licenses = new Set(licensesOf(['@triangle/editor']).map(({ text }) => text));
  const shown = new Set([...game!.rows, ...editor!.rows].map(({ text }) => text));
  expect([...licenses].filter((text) => !shown.has(text)).map((text) => authorIn(text))).toEqual([]);
  expect(editor!.rows.map(({ name }) => name)).toEqual(expect.arrayContaining(['CodeMirror', 'Dart 3.14.5', 'Vorbis 1.3.7', 'Ogg 1.3.6', 'libwebp 1.6.0', 'Brotli 1.2.0', 'Inter, JetBrains Mono, Space Grotesk']));
});

test('each has an author, a license, a use and a text', () => {
  for (const { name, by, license, use, text } of [...game!.rows, ...editor!.rows]) {
    expect(by, name).toMatch(/\S/);
    // Addresses are nobody's business here. The text has them where its author wrote them.
    expect(by, name).not.toMatch(/@\w+\.|https?:/);
    expect(license, name).toMatch(/^(MIT|ISC|BSL-1\.0|BSD-3-Clause|Apache-2\.0|OFL-1\.1)$/);
    expect(use, name).toMatch(/\S/);
    expect(text.length, name).toBeGreaterThan(500);
  }
});

test('those of native games have the whole notice of the runtime, each part once', () => {
  const notices = readFileSync(new URL('../../native/NOTICES.txt', import.meta.url), 'utf8');
  const line = '-'.repeat(80);
  const parts = notices.split(`\n${line}\n\n`).map((part) => part.trim());
  expect(native!.rows.flatMap(({ text }) => text.split(`\n\n${line}\n\n`)).sort()).toEqual(parts.sort());
  expect(native!.rows.map(({ name }) => name)).toEqual(['V8', 'ICU', 'ClearScript', 'SDL', 'wgpu', 'stb', 'dr_libs', 'Packages in V8, SDL and wgpu']);
  for (const { name, by, use, license, text } of native!.rows) {
    expect([by, use, license].every((each) => /\S/.test(each)), name).toBe(true);
    expect(text.length, name).toBeGreaterThan(500);
  }
});

test('they say who made something, and for what', () => {
  expect(row('Box2D')).toMatchObject({ by: '(c) 2022 Erin Catto', license: 'MIT', use: 'Physics, as WebAssembly' });
  expect(row('gifuct-js')).toMatchObject({ by: '(c) 2015 Matt Way', use: 'Used by PixiJS' });
  expect(row('js-binary-schema-parser')).toMatchObject({ use: 'Used by gifuct-js' });
  // Of the two licenses that it offers, it is this one.
  expect(row('naga-wasm 31.1.0')).toMatchObject({ license: 'MIT', text: expect.stringContaining('MIT License') as string });
});
