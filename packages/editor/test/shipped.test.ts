/** The scripts that come with Triangle: templates, example games and the samples of Incline. */
import { globSync, readFileSync } from 'node:fs';
import { buildScripts, isScript } from '@triangle/scripts';
import * as esbuild from 'esbuild';
import type { ProjectFile } from 'triangle/files';
import ts from 'typescript-js';
import { beforeAll, expect, test, vi } from 'vitest';
import { namedIn, namesFile } from '../src/scripts/names.ts';
import { answers } from '../src/scripts/answers.ts';
import { PROJECT_FILE } from '../src/project/project.ts';
import { TEMPLATES } from '../src/project/templates.ts';
import { typeFiles } from '../static-files.ts';

const root = new URL('../../../', import.meta.url).pathname;
const NEW = { name: 'New', renderer: 'auto', width: 1280, height: 720 } as const;

beforeAll(() => {
  answers.start(typeFiles());
  // The pictures don't matter here.
  const context = new Proxy({}, { get: (_all, name) => (name === 'createLinearGradient' || name === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
  vi.stubGlobal('OffscreenCanvas', class { getContext() { return context; } async convertToBlob() { return new Blob([]); } });
  vi.stubGlobal('ImageData', class { readonly data: Uint8ClampedArray; constructor(width: number, height: number) { this.data = new Uint8ClampedArray(width * height * 4); } });
});

const folder = (path: string, pattern: string): Record<string, string> => Object.fromEntries(globSync(pattern, { cwd: root + path }).filter((file) => !file.endsWith('.mjs')).map((file) => [file, readFileSync(`${root}${path}/${file}`, 'utf8')]));

const projects: Record<string, () => Promise<Record<string, string>>> = {
  ...Object.fromEntries(['first-playable', 'three-languages', 'hosted'].map((name) => [`games/${name}`, async () => folder(`games/${name}`, '{project.triangle,{prefabs,scenes,scripts,shaders,sounds,sprites}/**/*.*}')])),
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
  return Object.keys(files).filter(isScript).flatMap((path) => answers.check(path).filter(({ severity }) => severity !== 'info').map(({ from, to, message }) => `${path}: ${files[path]!.slice(from, to)}: ${message}`));
}

test.each(Object.keys(projects))('%s has scripts without mistakes, and imports nothing that is there anyway', async (name) => {
  const files = await projects[name]!();
  const scripts = Object.keys(files).filter(isScript);
  if (name !== 'the template "Empty"' && name !== 'the template "Motion"') expect(scripts).not.toEqual([]);
  expect(marksIn(files)).toEqual([]);
  const { ignored, warnings } = await buildScripts({ esbuild, scripts, read: async (path) => files[path] ?? null, incline: './incline.js' });
  expect([ignored, warnings]).toEqual([[], []]);
});

// They run just as well, so there is nothing to mark, though much less is known about them.
test.each(Object.keys(projects))('the TypeScript in %s has no marks as JavaScript either', async (name) => {
  const files = Object.fromEntries(Object.entries(await projects[name]!()).map(([path, text]) => {
    if (!path.endsWith('.ts') || path.endsWith('.d.ts')) return [path, text.replaceAll(/\.ts(?=["'])/g, '.js')];
    const { outputText } = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, removeComments: true, verbatimModuleSyntax: false } });
    return [path.replace(/ts$/, 'js'), outputText.replaceAll(/\.ts(?=["'])/g, '.js')];
  }));
  expect(marksIn(files)).toEqual([]);
});
