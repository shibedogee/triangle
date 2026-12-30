/** `npm run export -- <project folder> [options]` */
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import { dartTools } from '@triangle/dart/node';
import { installRuntime, isTarget, runtimeFile, runtimeStates } from '@triangle/native/runtime';
import * as esbuild from 'esbuild';
import { openFolder } from './folder.ts';
import type { ExportPreset, ProjectFile } from 'triangle/files';
import { type CheckedGame, type CompressBrotli, exportGame, exportNative, type FileSource, FIRST_PRESETS, isNative, makeOf, nativeOptionsOf, optionsOf, outputNameOf, readRuntime, zip } from './index.ts';

const HELP = `Exports a game for the web, or as a native program.

  npm run export -- <project folder> [options]

  --out <path>      Where to: a folder, a file that ends in .zip, or one that ends in .html, which
                    then holds the whole game. Default: build/web in the project folder
  --preset <name>   A preset of the Export window: Release, Debug, Kiosk, Windows or Linux, unless
                    the project has others. What else is given here goes first. Pictures and sounds
                    stay as they are, since only the editor can pack them. Default for --out: in build
  --title <text>    Title of the page or window. Default: the name of the project
  --icon <path>     A picture of the project for the browser's tab, or a PNG for a native program
  --renderer <name> auto, webgpu or webgl2. Default: the one of the project
  --only-used       Leaves out files that no other file names
  --debug           Lets Debug work and keeps the scripts readable

  --target <name>   Makes a program that runs without a browser, for windows-x64 or linux-x64. The
                    first time, that downloads Triangle's runtime for it. --out is a folder, a .zip
                    or an .exe, and by default the name of the target in build
  --native <path>   The folder of another runtime, which packages/native/README.md is about. Its
                    targets can have other names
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
      native: { type: 'string' },
      target: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  const [folder] = positionals;
  if (values.help === true || folder === undefined) {
    console.log(HELP);
    return;
  }
  const root = resolve(folder);
  const preset = values.preset === undefined ? null : await findPreset(root, values.preset);
  if (values.native !== undefined || values.target !== undefined || (preset !== null && isNative(preset.preset))) return runNative(root, preset, values);
  const { renderer } = values;
  if (renderer !== undefined && renderer !== 'auto' && renderer !== 'webgpu' && renderer !== 'webgl2') {
    throw new Error(`--renderer must be auto, webgpu or webgl2, not ${renderer}`);
  }
  const out = resolve(values.out ?? join(root, 'build', preset === null ? 'web' : preset.file));
  const { files, warnings, notes, unused } = await exportGame({
    ...{ esbuild, dart: dartTools },
    source: openProject(root),
    engine: openFolder(join(import.meta.dirname, '../dist')),
    ...(preset !== null && optionsOf({ ...preset.preset, make: out.endsWith('.zip') ? 'zip' : out.endsWith('.html') ? 'html' : 'folder' }, { brotli })),
    shape: out.endsWith('.html') ? 'html' : 'folder',
    ...(values.title !== undefined && { title: values.title }),
    ...(values.icon !== undefined && { icon: values.icon }),
    ...(renderer !== undefined && { renderer }),
    ...(values['only-used'] === true && { onlyUsedFiles: true }),
    ...(values.debug === true && { debug: true, minify: false, sourceMap: true }),
  });
  tell({ notes, warnings, unused });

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
    await emptyFolder(out, ['index.html', 'engine', 'game']);
    size = await writeFolder(out, files);
  }
  console.log(`${out}: ${files.size} files, ${(size / 1e6).toFixed(1)} MB`);
}

type NativeValues = { readonly [name in 'out' | 'title' | 'icon' | 'native' | 'target']?: string } & { readonly [name in 'debug' | 'only-used']?: boolean };

async function runNative(root: string, found: Preset | null, values: NativeValues): Promise<void> {
  const preset = found?.preset ?? { name: '' };
  if (values.native === undefined && preset.runtime === 'own') throw new Error(`"${preset.name}" is for a runtime of your own. Say with --native where its folder is`);
  const asked = values.target ?? (isNative(preset) ? preset.target : undefined);
  const { runtime, target } = values.native === undefined ? await trianglesRuntime(asked!) : await ownRuntime(resolve(values.native), asked);
  const wanted = { ...preset, target };
  const out = resolve(values.out ?? join(root, 'build', found === null ? target : found.fileFor(wanted)));
  const make = out.endsWith('.zip') ? 'zip' : extname(out).toLowerCase() === '.exe' || makeOf(wanted) === 'program' ? 'program' : 'folder';
  const { files, program, ...told } = await exportNative({
    ...{ esbuild, dart: dartTools, source: openProject(root), engine: openFolder(join(import.meta.dirname, '../../native/dist')), runtime },
    ...nativeOptionsOf(wanted),
    ...(values.title !== undefined && { title: values.title }),
    ...(values.icon !== undefined && { icon: values.icon }),
    ...(values['only-used'] === true && { onlyUsedFiles: true }),
    ...(values.debug === true && { debug: true, minify: false }),
  });
  tell(told);
  const megabytes = (size: number): string => `${(size / 1e6).toFixed(1)} MB`;
  if (make === 'folder') {
    await emptyFolder(out, ['THIRD-PARTY-NOTICES.txt', program]);
    const size = await writeFolder(out, files);
    await chmod(join(out, program), 0o755);
    console.log(`${out}: ${files.size} files, ${megabytes(size)}. "${program}" starts the game`);
    return;
  }
  await mkdir(dirname(out), { recursive: true });
  if (make === 'zip') {
    const data = await zip(files, { programs: [program] });
    await writeFile(out, data);
    console.log(`${out}: ${files.size} files, ${megabytes(data.length)}. "${program}" starts the game`);
    return;
  }
  const beside = [...files.keys()].filter((path) => path !== program && path !== 'THIRD-PARTY-NOTICES.txt');
  if (beside.length > 0) throw new Error(`This runtime needs files beside its program: ${beside.join(', ')}. Make a folder or a .zip`);
  const data = files.get(program)!;
  await writeFile(out, data);
  await chmod(out, 0o755);
  console.log(`${out}: the whole game, ${megabytes(data.length)}`);
}

interface Runtime {
  readonly runtime: FileSource;
  readonly target: string;
}

async function ownRuntime(folder: string, target: string | undefined): Promise<Runtime> {
  const runtime = openFolder(folder);
  const { targets } = await readRuntime(runtime);
  const wanted = target ?? (targets.length === 1 ? targets[0]!.id : undefined);
  if (wanted === undefined) throw new Error(`Say with --target what the program is for: ${targets.map(({ id }) => id).join(' or ')}`);
  return { runtime, target: wanted };
}

/** The runtime that comes with Triangle, which is downloaded when it is needed for the first time. */
async function trianglesRuntime(target: string): Promise<Runtime> {
  const states = runtimeStates();
  if (!isTarget(target)) throw new Error(`Triangle has no runtime for ${target}, only for ${Object.keys(states).join(' and ')}. Another one is given with --native`);
  if (states[target].place !== 'here') await installRuntime(target);
  return { target, runtime: { list: async () => [], read: (path) => runtimeFile(target, path) } };
}

const openProject = (root: string): FileSource => openFolder(root, (name) => name.startsWith('.') || ['node_modules', 'dist', 'build'].includes(name));

function tell({ notes, warnings, unused }: Pick<CheckedGame, 'notes' | 'warnings' | 'unused'>): void {
  for (const note of notes) console.log(note);
  for (const { message } of warnings) console.warn(`Warning: ${message}`);
  if (unused.length > 0) console.warn(`No file names these: ${unused.join(', ')}`);
}

/** Gives how many bytes these are. */
async function writeFolder(folder: string, files: ReadonlyMap<string, Uint8Array>): Promise<number> {
  let size = 0;
  for (const [path, data] of files) {
    size += data.length;
    const file = join(folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
  }
  return size;
}

const brotli: CompressBrotli = async (data, isText) =>
  Uint8Array.from(await promisify(brotliCompress)(data, { params: { [constants.BROTLI_PARAM_MODE]: isText ? constants.BROTLI_MODE_TEXT : constants.BROTLI_MODE_GENERIC } }));

interface Preset {
  readonly preset: ExportPreset;
  /** What it calls the file. */
  readonly file: string;
  readonly fileFor: (preset: ExportPreset) => string;
}

async function findPreset(root: string, name: string): Promise<Preset> {
  const { name: title, export: { presets = [] } = {} } = JSON.parse(await readFile(join(root, 'project.triangle'), 'utf8')) as ProjectFile;
  const all = presets.length > 0 ? presets : FIRST_PRESETS;
  const preset = all.find((each) => each.name.toLowerCase() === name.toLowerCase());
  if (preset === undefined) throw new Error(`There is no preset "${name}". The project has: ${all.map((each) => each.name).join(', ')}`);
  const fileFor = (wanted: ExportPreset): string => outputNameOf(wanted, title);
  return { preset, file: fileFor(preset), fileFor };
}

/** Takes an earlier export away, which has these files and folders. What else is there stays, and a folder without them is left alone. */
async function emptyFolder(folder: string, expected: readonly string[]): Promise<void> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch {
    return;
  }
  if (names.length === 0) return;
  if (!expected.every((name) => names.includes(name))) {
    throw new Error(`${folder} has files in it that are no earlier export. Choose another folder`);
  }
  for (const name of expected) await rm(join(folder, name), { recursive: true });
}

try {
  await run();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
