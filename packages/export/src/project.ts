/** Reads a project for the export: which files belong to the game, and what is wrong with them. */
import { buildScripts, type BuildOptions, type BuiltScripts, isScript, ScriptBuildError } from '@triangle/scripts';
import { ShaderError, shaderToGlsl } from '@triangle/shaders';
import { FileNames, kindOf, LoadError, type Project, readFile, readProject } from 'triangle/files';

/** The files of a project or of the built engine, wherever they are kept. Paths use `/`. */
export interface FileSource {
  list(): Promise<readonly string[]>;
  /** Null if there is no such file. */
  read(path: string): Promise<Uint8Array<ArrayBuffer> | null>;
}

/** Something that is wrong with a project. Errors stop the export. */
export interface Problem {
  readonly kind: 'error' | 'warning';
  /** With the place in it, where that is known. */
  readonly message: string;
  /** What says more about it, for tools: a `FileError`, a `LoadError` and the like. */
  readonly error?: Error;
  /** Where it is in a script or a shader. The line and the column start at 1. */
  readonly place?: { readonly path: string; readonly line: number; readonly column: number };
}

/** What is never part of a game: hidden files, what tools keep beside a project, and sources of pictures. */
const LEFT_OUT = /(^|\/)(\.|node_modules\/|dist\/|build\/)|(^|\/)(package(-lock)?|tsconfig)\.json$|\.(d\.ts|map|md|html|psd|xcf|kra|ase|aseprite)$/i;

export interface GameFiles {
  readonly project: Project;
  /** What is in the project file, to write it with changes. */
  readonly json: object;
  /** All files but the scripts, with the GLSL of the shaders. */
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  readonly scripts: BuiltScripts;
  /** Files that nothing in the game names. They are in `files` unless `onlyUsed` was set. */
  readonly unused: readonly string[];
  readonly problems: readonly Problem[];
}

export interface ReadOptions extends Pick<BuildOptions, 'esbuild' | 'minify' | 'sourceMap' | 'incline' | 'dart'> {
  readonly source: FileSource;
  readonly projectFile: string;
  /** Leaves out files that nothing names. A name that a script puts together isn't found. */
  readonly onlyUsed: boolean;
  /** Whether the game may draw with WebGL2, which has shaders of its own. */
  readonly needsGlsl: (project: Project) => boolean;
}

/** What can name other files. */
const isText = (path: string): boolean =>
  ['scene', 'prefab', 'sheet', 'json', 'bitmapFont', 'script', 'text'].includes(kindOf(path));

export async function readGame(options: ReadOptions): Promise<GameFiles> {
  const { source, projectFile, onlyUsed } = options;
  const problems: Problem[] = [];
  const fail = (error: Error, place?: Problem['place'], kind: Problem['kind'] = 'error'): void => void problems.push({ kind, message: error.message, error, ...(place && { place }) });
  const missing = (path: string, message: string, usedIn: string): LoadError => new LoadError(path, message, { isMissing: true, usedIn: [usedIn] });

  const found = (await source.list()).filter((path) => !LEFT_OUT.test(path) && path !== projectFile);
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
  const json = JSON.parse(projectText) as object;
  const project = readProject(json, projectFile);
  const names = new FileNames(found);

  const start = names.resolve(project.startScene);
  if (!known.has(start)) fail(missing(start, `${projectFile}: startScene is ${start}, which is not in the project`, `${projectFile}: startScene`));
  for (const path of Object.keys(project.audio.clips)) {
    if (!known.has(path)) fail(missing(path, `${projectFile}: audio.clips.${path} is not in the project`, `${projectFile}: audio.clips.${path}`), undefined, 'warning');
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
        fail(new LoadError(name, `${places[0] ?? path} uses ${name}, which is not in the project`, { isMissing: true, usedIn: places }));
        return [];
      });
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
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
  project.files.forEach(use);
  useNamed(projectText);
  const scripts = new Set<string>();
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    if (isScript(path)) scripts.add(path);
    else if (/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(path)) use(path.replace(/\.[^.]+$/, '.sheet'));
    if (!isText(path)) continue;
    for (const each of await check(path)) use(each);
    useNamed((await readText(path)) ?? '');
  }
  const unused = found.filter((path) => !used.has(path));
  // Those that are only in the project are checked too, since the game could load them.
  if (!onlyUsed) for (const path of unused) await check(path);

  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const wantsGlsl = options.needsGlsl(project);
  for (const path of found) {
    if (isScript(path) || (onlyUsed && !used.has(path))) continue;
    const data = await read(path);
    if (data === null) continue;
    files.set(path, data);
    if (kindOf(path) !== 'shader' || !wantsGlsl) continue;
    try {
      files.set(`${path}.glsl`, new TextEncoder().encode(shaderToGlsl(new TextDecoder().decode(data))));
    } catch (error) {
      if (!(error instanceof ShaderError)) throw error;
      const { line, column } = error;
      fail(new LoadError(path, `${path}: ${error.message}`, { cause: error }), { path, line, column });
    }
  }

  let built: BuiltScripts = { code: '', map: null, warnings: [], ignored: [], files: [] };
  try {
    built = await buildScripts({ ...options, scripts: [...scripts].sort(), read: readText });
    for (const { path, line, column, message } of built.warnings) {
      problems.push({ kind: 'warning', message: `${path}:${line}: ${message}`, place: { path, line, column } });
    }
  } catch (error) {
    if (!(error instanceof ScriptBuildError)) throw error;
    fail(error);
  }
  // A script that another one imports is used, whatever it is called there.
  const inScripts = new Set(built.files);
  return { project, json, files, scripts: built, unused: unused.filter((path) => !inScripts.has(path)), problems };
}
