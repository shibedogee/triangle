/** `npm run export -- <project folder> [options]` */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import { dartTools } from '@triangle/dart/node';
import * as esbuild from 'esbuild';
import { openFolder } from './folder.ts';
import type { ExportPreset, ProjectFile } from 'triangle/files';
import { type CompressBrotli, exportGame, fileNameOf, FIRST_PRESETS, optionsOf, zip } from './index.ts';

const HELP = `Exports a game for the web.

  npm run export -- <project folder> [options]

  --out <path>      Where to: a folder, a file that ends in .zip, or one that ends in .html, which
                    then holds the whole game. Default: build/web in the project folder
  --preset <name>   A preset of the Export window: Release, Debug or Kiosk, unless the project has
                    others. What else is given here goes first. Pictures and sounds stay as they
                    are, since only the editor can pack them. Default for --out: in build
  --title <text>    Title of the page. Default: the name of the project
  --icon <path>     A picture of the project for the browser's tab
  --renderer <name> auto, webgpu or webgl2. Default: the one of the project
  --only-used       Leaves out files that no other file names
  --debug           Lets Debug work and keeps the scripts readable
`;

async function run(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      preset: { type: 'string' },
      title: { type: 'string' },
      icon: { type: 'string' },
      renderer: { type: 'string' },
      'only-used': { type: 'boolean' },
      debug: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  const [folder] = positionals;
  if (values.help === true || folder === undefined) {
    console.log(HELP);
    return;
  }
  const { renderer } = values;
  if (renderer !== undefined && renderer !== 'auto' && renderer !== 'webgpu' && renderer !== 'webgl2') {
    throw new Error(`--renderer must be auto, webgpu or webgl2, not ${renderer}`);
  }
  const root = resolve(folder);
  const preset = values.preset === undefined ? null : await findPreset(root, values.preset);
  const out = resolve(values.out ?? join(root, 'build', preset === null ? 'web' : preset.file));
  const { files, warnings, notes, unused } = await exportGame({
    ...{ esbuild, dart: dartTools },
    source: openFolder(root, (name) => name.startsWith('.') || ['node_modules', 'dist', 'build'].includes(name)),
    engine: openFolder(join(import.meta.dirname, '../dist')),
    ...(preset !== null && optionsOf({ ...preset.preset, make: out.endsWith('.zip') ? 'zip' : out.endsWith('.html') ? 'html' : 'folder' }, { brotli })),
    shape: out.endsWith('.html') ? 'html' : 'folder',
    ...(values.title !== undefined && { title: values.title }),
    ...(values.icon !== undefined && { icon: values.icon }),
    ...(renderer !== undefined && { renderer }),
    ...(values['only-used'] === true && { onlyUsedFiles: true }),
    ...(values.debug === true && { debug: true, minify: false, sourceMap: true }),
  });
  for (const note of notes) console.log(note);
  for (const { message } of warnings) console.warn(`Warning: ${message}`);
  if (unused.length > 0) console.warn(`No file names these: ${unused.join(', ')}`);

  let size = 0;
  if (out.endsWith('.zip')) {
    const data = await zip(files);
    size = data.length;
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, data);
  } else if (out.endsWith('.html')) {
    const data = files.get('index.html')!;
    size = data.length;
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, data);
    await writeFile(join(dirname(out), 'THIRD-PARTY-NOTICES.txt'), files.get('THIRD-PARTY-NOTICES.txt')!);
  } else {
    await emptyFolder(out);
    for (const [path, data] of files) {
      size += data.length;
      const file = join(out, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, data);
    }
  }
  console.log(`${out}: ${files.size} files, ${(size / 1e6).toFixed(1)} MB`);
}

const brotli: CompressBrotli = async (data, isText) =>
  Uint8Array.from(await promisify(brotliCompress)(data, { params: { [constants.BROTLI_PARAM_MODE]: isText ? constants.BROTLI_MODE_TEXT : constants.BROTLI_MODE_GENERIC } }));

/** The preset with this name, and what it calls the file. */
async function findPreset(root: string, name: string): Promise<{ readonly preset: ExportPreset; readonly file: string }> {
  const { name: title, export: { presets = [] } = {} } = JSON.parse(await readFile(join(root, 'project.triangle'), 'utf8')) as ProjectFile;
  const all = presets.length > 0 ? presets : FIRST_PRESETS;
  const preset = all.find((each) => each.name.toLowerCase() === name.toLowerCase());
  if (preset === undefined) throw new Error(`There is no preset "${name}". The project has: ${all.map((each) => each.name).join(', ')}`);
  const { make = 'html', file = fileNameOf(title) } = preset;
  return { preset, file: make === 'folder' ? file : `${file}.${make}` };
}

/** Takes an earlier export away. A folder with anything else in it is left alone. */
async function emptyFolder(folder: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch {
    return;
  }
  if (names.length === 0) return;
  if (!names.includes('index.html') || !names.includes('engine') || !names.includes('game')) {
    throw new Error(`${folder} has files in it that are no earlier export. Choose another folder`);
  }
  await rm(folder, { recursive: true });
}

try {
  await run();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
