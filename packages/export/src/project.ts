/** Reads a project for the export: which files belong to the game, and what is wrong with them. */
import { buildScripts, type BuildOptions, type BuiltScripts, isScript, ScriptBuildError } from '@triangle/scripts';
import { glslToWgsl, isGenerated, readGlsl, ShaderError, shaderToGlsl } from '@triangle/shaders';
import { type AxisActionDef, type ButtonActionDef, FileError, FileNames, kindOf, LoadError, NameError, Place, type Project, type ProjectFile, readFile, readProject } from 'triangle/files';
import { type PictureWishes, wishesFor } from './pack.ts';
import { pictureSize, type PictureSize } from './picture-size.ts';

/** The files of a project or of the built engine, wherever they are kept. Paths use `/`. */
export interface FileSource {
  /** For those that know it without reading the file. */
  readonly sizeOf?: (path: string) => Promise<number | null>;
  list(): Promise<readonly string[]>;
  /** Null if there is no such file. */
  read(path: string): Promise<Uint8Array<ArrayBuffer> | null>;
}

/** Something that is wrong with a project. Errors stop the export. */
export interface Problem {
  readonly kind: 'error' | 'warning';
  /** What it is a problem of. `files` are those that others name, and what is in scenes and the like, and `formats` those that a native game can't read. */
  readonly about: 'start' | 'files' | 'formats' | 'sounds' | 'input' | 'textures' | 'shaders' | 'scripts';
  /** With the place in it, where that is known. */
  readonly message: string;
  /** What says more about it, for tools: a `FileError`, a `LoadError` and the like. */
  readonly error?: Error;
  /** Where it is in a script or a shader. The line and the column start at 1. */
  readonly place?: { readonly path: string; readonly line: number; readonly column: number };
}

/** Thrown when a project has errors. The message lists all of them. */
export class ExportError extends Error {
  override readonly name = 'ExportError';
  readonly problems: readonly Problem[];

  constructor(problems: readonly Problem[]) {
    super(problems.map(({ message }) => message).join('\n'));
    this.problems = problems;
  }
}

/** What is never part of a game: hidden files, what tools keep beside a project, sources of pictures, and shaders that were put away. */
const LEFT_OUT = /(^|\/)(\.|node_modules\/|dist\/|build\/)|(^|\/)(package(-lock)?|tsconfig)\.json$|\.(d\.ts|map|md|html|psd|xcf|kra|ase|aseprite|archived)$/i;
/** GLSL that takes the place of what would be made from the WGSL file with the same name before it. */
const BESIDE_WGSL = /\.wgsl\.glsl$/i;

/** How much of everything there is. */
export interface GameCounts {
  readonly files: number;
  /** The endings of the scripts, such as `ts`, and how many have them. */
  readonly scripts: ReadonlyMap<string, number>;
  readonly actions: number;
  readonly shaders: number;
}

export interface GameFiles {
  readonly project: Project;
  /** What is in the project file, to write it with changes. */
  readonly json: object;
  /** All files but the scripts, with what the shaders need for each graphics API. */
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  /** Those of them that were made from others. */
  readonly made: ReadonlySet<string>;
  readonly scripts: BuiltScripts;
  /** Files that nothing in the game names. They are in `files` unless `onlyUsed` was set. */
  readonly unused: readonly string[];
  readonly problems: readonly Problem[];
  readonly counts: GameCounts;
  /** Pictures that are part of the game, by path. */
  readonly pictures: ReadonlyMap<string, PictureSize>;
  readonly wishes: PictureWishes;
}

export interface CheckedGame {
  readonly warnings: readonly Problem[];
  /** What is good to know, but nothing to change. */
  readonly notes: readonly string[];
  /** Files of the project that nothing names. */
  readonly unused: readonly string[];
  readonly counts: GameCounts;
  /** Pictures that are part of the game, by path, as they are in the project. */
  readonly pictures: ReadonlyMap<string, PictureSize>;
  readonly wishes: PictureWishes;
}

export const checkedOf = ({ problems, scripts, unused, counts, pictures, wishes }: GameFiles): CheckedGame => ({
  warnings: problems,
  notes: scripts.ignored.map(({ path, line, message }) => `${path}:${line}: ${message}`),
  ...{ unused, counts, pictures, wishes },
});

export interface ReadOptions extends Pick<BuildOptions, 'esbuild' | 'minify' | 'sourceMap' | 'incline' | 'dart' | 'forNative'> {
  readonly source: FileSource;
  readonly projectFile: string;
  /** Leaves out files that nothing names. A name that a script puts together isn't found. */
  readonly onlyUsed: boolean;
  /** Files that the page needs, apart from the game, by what they are for. The names are those of a preset. */
  readonly needed: Readonly<Partial<Record<'icon' | 'loadingImage' | 'noSupport', string | undefined>>>;
  readonly startScene?: string | undefined;
  /** What else is wrong with the files, for the place where the game will run. Nothing names those in `unused`. */
  readonly checkFiles?: ((files: GameFiles['files'], unused: readonly string[]) => readonly Problem[]) | undefined;
  /** Called when all but the scripts is checked, and before they are built. */
  readonly onChecked?: ((game: Pick<GameFiles, 'files' | 'problems'>, scripts: number) => Promise<void>) | undefined;
  /** Whether the game may draw with WebGL2, which has shaders of its own. */
  readonly needsGlsl: (project: Project) => boolean;
  /** The same for WebGPU and WGSL. */
  readonly needsWgsl: (project: Project) => boolean;
  /** Throws a `ShaderError` where WebGL2 doesn't take GLSL that was written by hand. Only browsers can tell. */
  readonly checkGlsl?: ((path: string, glsl: string) => void) | undefined;
}

/** What can name other files. */
const isText = (path: string): boolean =>
  ['scene', 'prefab', 'sheet', 'json', 'bitmapFont', 'script', 'text'].includes(kindOf(path));

const NEEDED = { icon: 'The icon', loadingImage: 'The picture for the loading screen', noSupport: 'The page for browsers without support,' };

/** The largest pictures that all graphics cards can show, also those of older phones. */
const SAFE_PICTURE = 4096;
/** The largest that WebGPU and most cards on WebGL2 can. */
const MOST_PICTURE = 8192;

/** Sounds that a script plays by their names, where the name is written out. */
const PLAYS = /\bAudio\s*\.\s*play(?:OneShot|Music|Synced)?\s*\(?\s*\[?\s*(['"`])((?:(?!\1)[^\n\\$#{}])+)\1/g;

export async function readGame(options: ReadOptions): Promise<GameFiles> {
  const { source, projectFile, onlyUsed } = options;
  const problems: Problem[] = [];
  const fail = (about: Problem['about'], error: Error, place?: Problem['place'], kind: Problem['kind'] = 'error'): void => void problems.push({ kind, about, message: error.message, error, ...(place && { place }) });
  const missing = (path: string, message: string, usedIn: string): LoadError => new LoadError(path, message, { isMissing: true, usedIn: [usedIn] });

  const whole = await source.list();
  const all = whole.filter((path) => !LEFT_OUT.test(path) && path !== projectFile);
  const found = all.filter((path) => !BESIDE_WGSL.test(path));
  const known = new Set(found);
  const bytes = new Map<string, Promise<Uint8Array<ArrayBuffer> | null>>();
  const read = (path: string): Promise<Uint8Array<ArrayBuffer> | null> => {
    const data = bytes.get(path) ?? source.read(path);
    bytes.set(path, data);
    return data;
  };
  const readText = async (path: string): Promise<string | null> => {
    const data = await read(path);
    return data && new TextDecoder().decode(data);
  };

  const projectText = await readText(projectFile);
  if (projectText === null) throw new Error(`There is no ${projectFile} in the project`);
  // How it was exported is none of the game's business.
  const { export: { presets = [] } = {}, scripting: _scripting, ...json } = JSON.parse(projectText) as Pick<ProjectFile, 'startScene' | 'export' | 'scripting'>;
  if (options.startScene !== undefined) Object.assign(json, { startScene: options.startScene });
  const project = readProject(json, projectFile);
  const names = new FileNames(found);
  /** Where the project says that an export needs a file, if it does so in a preset. */
  const usedBy = (key: keyof typeof options.needed | 'startScene', path: string): string => {
    const index = presets.findIndex((each) => each[key] === path);
    return index < 0 ? `${projectFile}: ${key === 'startScene' ? key : 'export'}` : `${projectFile}: export.presets[${index}].${key}`;
  };

  const start = names.resolve(project.startScene);
  if (!known.has(start)) fail('start', missing(start, `${projectFile}: startScene is ${start}, which is not in the project`, options.startScene === undefined ? `${projectFile}: startScene` : usedBy('startScene', options.startScene)));
  for (const [key, path] of Object.entries(options.needed) as [keyof typeof options.needed, string | undefined][]) {
    if (path !== undefined && !(key === 'noSupport' ? whole.includes(path) : known.has(path))) fail('files', missing(path, `${NEEDED[key]} ${path} is not in the project`, usedBy(key, path)));
  }
  for (const path of Object.keys(project.audio.clips)) {
    if (!known.has(path)) fail('sounds', missing(path, `${projectFile}: audio.clips.${path} is not in the project`, `${projectFile}: audio.clips.${path}`), undefined, 'warning');
  }
  for (const [name, action] of Object.entries(project.actions)) {
    const { bindings = [], negative = [], positive = [], analog = [] } = action as Partial<ButtonActionDef & AxisActionDef>;
    if (bindings.length + negative.length + positive.length + analog.length > 0) continue;
    const place = new Place(projectFile, `input.actions.${name}`);
    fail('input', new FileError(`${projectFile}: the action "${name}" has no key or button yet`, { place }), undefined, 'warning');
  }

  /** Reads a scene and the like as the game will do, and looks if what it uses is there. */
  const check = async (path: string): Promise<readonly string[]> => {
    const kind = path === start ? 'scene' : kindOf(path);
    if (!(kind === 'scene' || kind === 'prefab' || kind === 'sheet' || kind === 'json' || kind === 'bitmapFont')) return [];
    try {
      const { needs } = readFile(path, kind, (await readText(path))!);
      return [...needs].flatMap(([name, places]) => {
        const used = names.resolve(name);
        if (known.has(used)) return [used];
        fail('files', new LoadError(name, `${places[0] ?? path} uses ${name}, which is not in the project`, { isMissing: true, usedIn: places }));
        return [];
      });
    } catch (error) {
      fail(path === start ? 'start' : 'files', error instanceof Error ? error : new Error(String(error)));
      return [];
    }
  };

  // What the game uses is found from the project file on: a file counts if one that counts names it.
  const byName = new Map<string, string[]>();
  for (const path of found) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    byName.set(name, [...(byName.get(name) ?? []), path]);
  }
  const used = new Set<string>();
  const waiting: string[] = [];
  const use = (path: string): void => {
    if (used.has(path) || !known.has(path)) return;
    used.add(path);
    waiting.push(path);
  };
  const useNamed = (text: string): void => {
    for (const [name, paths] of byName) if (text.includes(name)) paths.forEach(use);
  };
  use(start);
  [...project.files, ...[options.needed.icon, options.needed.loadingImage].flatMap((path) => path ?? [])].forEach(use);
  useNamed(JSON.stringify(json));
  const scripts = new Set<string>();
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    if (isScript(path)) scripts.add(path);
    else if (/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(path)) use(path.replace(/\.[^.]+$/, '.sheet'));
    if (!isText(path)) continue;
    for (const each of await check(path)) use(each);
    useNamed((await readText(path)) ?? '');
  }
  // What only the page of another export has isn't something that the game lacks.
  const forPages = new Set(presets.flatMap(({ icon, loadingImage }) => [icon, loadingImage]));
  const unused = found.filter((path) => !used.has(path) && !forPages.has(path));
  // Those that are only in the project are checked too, since the game could load them.
  if (!onlyUsed) for (const path of unused) await check(path);

  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const made = new Set<string>();
  const [wantsGlsl, wantsWgsl] = [options.needsGlsl(project), options.needsWgsl(project)];
  /** `path` is the shader whose mistakes are told. */
  const attempt = (path: string, run: () => void): void => {
    try {
      run();
    } catch (error) {
      if (!(error instanceof ShaderError || error instanceof FileError)) throw error;
      const [, line, column] = / \(line (\d+), column (\d+)\)$/.exec(error.message) ?? [];
      const message = error instanceof FileError ? error.message : `${path}: ${error.message}`;
      fail('shaders', new LoadError(path, message, { cause: error }), { path, line: Number(line ?? 0), column: Number(column ?? 0) });
    }
  };
  /** Puts what is made from a shader beside it. */
  const add = (path: string, text: string): void => {
    files.set(path, new TextEncoder().encode(text));
    made.add(path);
  };
  for (const path of found) {
    if (isScript(path) || (onlyUsed && !used.has(path))) continue;
    const data = await read(path);
    if (data === null) continue;
    files.set(path, data);
    if (kindOf(path) !== 'shader') continue;
    const beside = `${path}.glsl`;
    const byHand = path.endsWith('.glsl') ? path : all.includes(beside) && !isGenerated((await readText(beside))!) ? beside : null;
    if (byHand === null) {
      if (wantsGlsl) attempt(path, () => add(beside, shaderToGlsl(new TextDecoder().decode(data))));
      continue;
    }
    const glsl = (await readText(byHand))!;
    files.set(byHand, (await read(byHand))!);
    attempt(byHand, () => {
      readGlsl(byHand, glsl, null);
      if (wantsGlsl) options.checkGlsl?.(byHand, glsl);
      if (wantsWgsl) add(`${byHand}.wgsl`, glslToWgsl(byHand, glsl));
    });
  }

  const pictures = new Map([...files].flatMap(([path, data]) => {
    const size = kindOf(path) === 'texture' ? pictureSize(data) : null;
    return size === null ? [] : [[path, size] as const];
  }));
  for (const [path, { width, height }] of pictures) {
    const most = Math.max(width, height);
    if (most <= SAFE_PICTURE) continue;
    const whom = most > MOST_PICTURE ? 'most graphics cards can’t show it' : `the graphics chips of some phones only take ${SAFE_PICTURE}`;
    fail('textures', new LoadError(path, `${path} is ${width} × ${height}, and ${whom}`), undefined, 'warning');
  }

  // Only names that are written out are found, so this is no more than a hint.
  const fileOf = (name: string): string => {
    try {
      return names.resolve(name);
    } catch {
      // Several files have this name, and the game will say so.
      return name;
    }
  };
  for (const path of [...scripts].sort()) {
    const lines = ((await readText(path)) ?? '').split('\n');
    for (const [index, line] of lines.entries()) {
      if (/^\s*(\/\/|#|\*)/.test(line)) continue;
      for (const match of line.matchAll(PLAYS)) {
        const name = match[2]!;
        const file = fileOf(name);
        if (Object.hasOwn(project.audio.clips, file)) continue;
        const message = `${path}:${index + 1} plays "${name}", which is ${known.has(file) ? `not in the list of sounds of ${projectFile}` : 'not in the project'}`;
        fail('sounds', new NameError(message, 'sound', known.has(file) ? file : name, Object.keys(project.audio.clips)), { path, line: index + 1, column: match.index + 1 }, 'warning');
      }
    }
  }
  problems.push(...(options.checkFiles?.(files, unused) ?? []));
  await options.onChecked?.({ files, problems }, scripts.size);

  let built: BuiltScripts = { code: '', map: null, warnings: [], ignored: [], files: [] };
  try {
    built = await buildScripts({ ...options, scripts: [...scripts].sort(), read: readText });
    for (const { path, line, column, message } of built.warnings) {
      problems.push({ kind: 'warning', about: 'scripts', message: `${path}:${line}: ${message}`, place: { path, line, column } });
    }
  } catch (error) {
    if (!(error instanceof ScriptBuildError)) throw error;
    fail('scripts', error);
  }
  // A script that another one imports is used, whatever it is called there.
  const inScripts = new Set(built.files);
  const endings = new Map<string, number>();
  for (const path of new Set([...scripts, ...built.files].filter(isScript))) {
    const ending = path.slice(path.lastIndexOf('.') + 1);
    endings.set(ending, (endings.get(ending) ?? 0) + 1);
  }
  const counts = {
    files: found.length,
    scripts: endings,
    actions: Object.keys(project.actions).length,
    shaders: [...files.keys()].filter((path) => kindOf(path) === 'shader' && !made.has(path)).length,
  };
  return { project, json, files, made, scripts: built, unused: unused.filter((path) => !inScripts.has(path)), problems, counts, pictures, wishes: wishesFor(files) };
}
