/** The scripts that come with Triangle: templates, example games, the samples of Incline and those in the guide for AI agents. */
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dartTools } from '@triangle/dart/node';
import { buildScripts, isScript } from '@triangle/scripts';
import * as esbuild from 'esbuild';
import { readShader } from 'triangle/editor';
import type { ProjectFile } from 'triangle/files';
import ts from 'typescript-js';
import { beforeAll, expect, test, vi } from 'vitest';
import { namedIn, namesFile } from '../src/scripts/names.ts';
import { answers } from '../src/scripts/answers.ts';
import { PROJECT_FILE } from '../src/project/project.ts';
import { TEMPLATES } from '../src/project/templates.ts';
import { typeFiles } from '../static-files.ts';
import { guideProject } from './guide-project.ts';

const root = join(import.meta.dirname, '../../..');
const NEW = { name: 'New', renderer: 'auto', width: 1280, height: 720 } as const;

beforeAll(() => {
  answers.start(typeFiles());
  // The pictures don't matter here.
  const context = new Proxy({}, { get: (_all, name) => (name === 'createLinearGradient' || name === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
  vi.stubGlobal('OffscreenCanvas', class { getContext() { return context; } async convertToBlob() { return new Blob([]); } });
  vi.stubGlobal('ImageData', class { readonly data: Uint8ClampedArray; constructor(width: number, height: number) { this.data = new Uint8ClampedArray(width * height * 4); } });
});

const folder = (path: string, pattern: string): Record<string, string> => Object.fromEntries(globSync(pattern, { cwd: join(root, path) }).filter((file) => !file.endsWith('.mjs')).map((file) => [file, readFileSync(join(root, path, file), 'utf8')]));

const projects: Record<string, () => Promise<Record<string, string>>> = {
  ...Object.fromEntries(['first-playable', 'four-languages', 'hosted'].map((name) => [`games/${name}`, async () => folder(`games/${name}`, '{project.triangle,{prefabs,scenes,scripts,shaders,sounds,sprites}/**/*.*}')])),
  'the guide for AI agents': async () => ({ ...guideProject(), 'sounds/coin.wav': '' }),
  'the samples of Incline': async () => folder('packages/incline/samples', '*.*'),
  ...Object.fromEntries(TEMPLATES.filter(({ id }) => id !== 'platformer' && id !== 'languages').map(({ name, make }) => [`the template "${name}"`, async () => Object.fromEntries([...(await make(NEW))].filter(([path]) => !path.endsWith('.png')).map(([path, data]) => [path, new TextDecoder().decode(data)]))])),
};

/** What the script editor marks in the scripts of a project, but for hints. */
function marksIn(files: Readonly<Record<string, string>>): string[] {
  answers.clear();
  // Samples aren't a project, so they have no names of their own but those of their scenes.
  const settings = JSON.parse(files[PROJECT_FILE] ?? '{}') as ProjectFile;
  const scenes = new Map(Object.keys(files).filter((path) => /\.(?:scene|prefab)$/.test(path)).map((path) => [path, namedIn(files[path]!)]));
  answers.update({
    'triangle-names.d.ts': namesFile(settings, Object.keys(files), scenes),
    ...Object.fromEntries(Object.entries(files).filter(([path]) => /\.(?:ts|js|coffee)$/.test(path))),
  });
  // Dart has a server of its own, which only runs in browsers. Its compiler still finds the errors.
  return Object.keys(files).filter((path) => isScript(path) && !path.endsWith('.dart')).flatMap((path) => answers.check(path).filter(({ severity }) => severity !== 'info').map(({ from, to, message }) => `${path}: ${files[path]!.slice(from, to)}: ${message}`));
}

test.each(Object.keys(projects))('%s has scripts without mistakes, and imports nothing that is there anyway', async (name) => {
  const files = await projects[name]!();
  const scripts = Object.keys(files).filter(isScript);
  if (name !== 'the template "Empty"' && name !== 'the template "Motion"') expect(scripts).not.toEqual([]);
  expect(marksIn(files)).toEqual([]);
  const { ignored, warnings } = await buildScripts({ esbuild, dart: dartTools, scripts, read: async (path) => files[path] ?? null, incline: './incline.js' });
  expect([ignored, warnings]).toEqual([[], []]);
  // Dart's compiler takes some seconds when it runs for the first time.
}, 30_000);

// They run just as well, so there is nothing to mark, though much less is known about them.
test.each(Object.keys(projects))('the TypeScript in %s has no marks as JavaScript either', async (name) => {
  const files = Object.fromEntries(Object.entries(await projects[name]!()).map(([path, text]) => {
    if (!path.endsWith('.ts') || path.endsWith('.d.ts')) return [path, text.replaceAll(/\.ts(?=["'])/g, '.js')];
    const { outputText } = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, removeComments: true, verbatimModuleSyntax: false } });
    return [path.replace(/ts$/, 'js'), outputText.replaceAll(/\.ts(?=["'])/g, '.js')];
  }));
  expect(marksIn(files)).toEqual([]);
});

test('the settings of shaders have a usual value, so that the preview shows what they do', async () => {
  const bare: string[] = [];
  for (const [name, make] of Object.entries(projects)) {
    for (const [path, text] of Object.entries(await make())) {
      if (!path.endsWith('.wgsl')) continue;
      for (const { name: setting, first } of readShader(path, text, null).settings) if (setting !== 'time' && !first) bare.push(`${name}: ${setting} in ${path}`);
    }
  }
  expect(bare).toEqual([]);
});

/** The scripts of each template, by its name. */
const templates = async (): Promise<[name: string, scripts: [path: string, text: string][]][]> => Promise.all(TEMPLATES.map(async ({ id, name }) => {
  const files = await projects[id === 'platformer' ? 'games/first-playable' : id === 'languages' ? 'games/four-languages' : `the template "${name}"`]!();
  return [name, Object.entries(files).filter(([path]) => isScript(path))];
}));
const endingOf = (path: string): string => path.split('.').at(-1)!;

test('up to four scripts of a template each have a language of their own, and more have all four', async () => {
  const single: Record<string, number> = { ts: 0, js: 0, coffee: 0, dart: 0 };
  for (const [name, scripts] of await templates()) {
    const languages = scripts.map(([path]) => endingOf(path));
    if (languages.length === 1) single[languages[0]!]! += 1;
    expect([name, new Set(languages).size]).toEqual([name, Math.min(languages.length, 4)]);
  }
  // Templates with one script are spread evenly.
  expect(Math.max(...Object.values(single)) - Math.min(...Object.values(single))).toBeLessThan(2);
});

test('the scripts of the templates say what they are, also to the script editor', async () => {
  const bare: string[] = [];
  for (const [name, scripts] of await templates()) {
    for (const [path, text] of scripts) {
      const lines = text.split('\n');
      // Only what a script imports may come before its first comment.
      if (!/^(?:\/\/|\/\*|#)/.test(lines.find((line) => line !== '' && !line.startsWith('import'))!)) bare.push(`${name}, ${path}: nothing at the top`);
      const classAt = lines.findIndex((line) => /^(?:export (?:default )?)?class /.test(line));
      const described = endingOf(path) === 'coffee' ? /^#\*\*/ : /^\/\/\/|^\/\*\*|^ \*\/$/;
      if (!described.test(lines[classAt - 1] ?? '')) bare.push(`${name}, ${path}: ${lines[classAt]}`);
      // A plain comment above a class, a field or a method isn't shown anywhere else in CoffeeScript.
      if (endingOf(path) === 'coffee') lines.forEach((line, index) => { if (/^(?: {2})?#(?!\*\*)/.test(line) && /^(?:export default class| {2}@?\w+:)/.test(lines[index + 1] ?? '')) bare.push(`${name}, ${path}: ${line}`); });
    }
  }
  expect(bare).toEqual([]);
});

test('the examples in Dart in the script guide can be built', async () => {
  const guide = readFileSync(join(root, 'packages/incline/README.md'), 'utf8');
  const examples = [...guide.matchAll(/^ {4}\/\/ Dart(?:,.*)?\n((?: {4}.*\n|\n(?= {4}))+)/gm)].map(([, text]) => text!.replaceAll(/^ {4}/gm, ''));
  expect(examples.length).toBeGreaterThan(9);
  const files = new Map(examples.map((text, index) => {
    const [, classes = '', rest] = /^(class[^]*?\n}\n)?([^]*)$/.exec(text)!;
    const inner = /^(?:@|late |\/\/\/)/.test(rest!) ? rest : `Future<void> example() async {\n${rest}\n}`;
    return [`example${index}.dart`, `${classes}${rest === '' ? '' : `class Example extends Node2D {\n  late Node2D other;\n  int health = 1;\n${inner}\n}\n`}`];
  }));
  const { warnings } = await buildScripts({ esbuild, dart: dartTools, scripts: [...files.keys()], read: async (path) => files.get(path) ?? null, incline: './incline.js' });
  expect(warnings).toEqual([]);
}, 30_000);

test('templates with a script in Dart say so, since it has to be downloaded', async () => {
  for (const { name, usesDart = false, make } of TEMPLATES) {
    if (name === 'Platformer' || name === 'Four languages') continue;
    expect([name, usesDart]).toEqual([name, [...(await make(NEW)).keys()].some((path) => path.endsWith('.dart'))]);
  }
  expect(TEMPLATES.find(({ id }) => id === 'languages')!.usesDart).toBe(true);
});
