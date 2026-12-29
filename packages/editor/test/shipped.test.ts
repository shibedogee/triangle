/** The scripts that come with Triangle: templates, example games and the samples of Incline. */
import { globSync, readFileSync } from 'node:fs';
import { buildScripts, isScript } from '@triangle/scripts';
import * as esbuild from 'esbuild';
import { beforeAll, expect, test, vi } from 'vitest';
import { elementsByName, namedIn } from '../src/scripts/names.ts';
import { answers } from '../src/scripts/answers.ts';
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

const folder = (path: string, pattern: string): Record<string, string> => Object.fromEntries(globSync(pattern, { cwd: root + path }).map((file) => [file, readFileSync(`${root}${path}/${file}`, 'utf8')]));

const projects: Record<string, () => Promise<Record<string, string>>> = {
  ...Object.fromEntries(['first-playable', 'three-languages', 'hosted'].map((name) => [`games/${name}`, async () => folder(`games/${name}`, '{scripts,scenes,prefabs}/**/*.*')])),
  'the samples of Incline': async () => folder('packages/incline/samples', '*.*'),
  ...Object.fromEntries(TEMPLATES.filter(({ id }) => id !== 'platformer' && id !== 'languages').map(({ name, make }) => [`the template "${name}"`, async () => Object.fromEntries([...(await make(NEW))].filter(([path]) => !path.endsWith('.png')).map(([path, data]) => [path, new TextDecoder().decode(data)]))])),
};

test.each(Object.keys(projects))('%s has scripts without mistakes, and imports nothing that is there anyway', async (name) => {
  const files = await projects[name]!();
  const scripts = Object.keys(files).filter(isScript);
  if (name !== 'the template "Empty"' && name !== 'the template "Motion"') expect(scripts).not.toEqual([]);
  answers.clear();
  // What the editor finds out about the elements of the scenes.
  const elements = elementsByName(new Map(Object.keys(files).filter((path) => /\.(?:scene|prefab)$/.test(path)).map((path) => [path, namedIn(files[path]!)])));
  answers.update({
    'triangle-names.d.ts': `export {};\ndeclare module 'incline' { interface ProjectElements {\n${[...elements].map(([each, types]) => `${JSON.stringify(each)}: ${types.map((type) => `import('incline').${type}`).join(' | ')};`).join('\n')}\n} }`,
    ...Object.fromEntries(Object.entries(files).filter(([path]) => /\.(?:ts|js|coffee)$/.test(path))),
  });
  const problems = scripts.flatMap((path) => answers.check(path).filter(({ severity }) => severity === 'error').map(({ from, to, message }) => `${path}: ${files[path]!.slice(from, to)}: ${message}`));
  expect(problems).toEqual([]);
  const { ignored, warnings } = await buildScripts({ esbuild, scripts, read: async (path) => files[path] ?? null, incline: './incline.js' });
  expect([ignored, warnings]).toEqual([[], []]);
});
