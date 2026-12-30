import CoffeeScript, { type Location, type SourceMap } from 'coffeescript';
import type { BuildFailure, Message, OnLoadResult, PartialMessage, Plugin } from 'esbuild';
import { browserNamesIn } from './browser-names.ts';
import { faultsIn, NO_TAGS, openTag } from './coffee-faults.ts';
import { buildDart, type BuiltDart, DART, type DartTools } from './dart/build.ts';
import { ALREADY_IMPORTED, INCLINE_NAMES, needlessImport } from './incline.ts';
import { joinPath, SCRIPT_ENDINGS } from './paths.ts';

export { ONLY_IN_BROWSERS } from './browser-names.ts';
export { type Fault, faultsIn, NO_TAGS, openTag } from './coffee-faults.ts';
export type { Compiled, DartTools } from './dart/build.ts';
export { INCLINE_NAMES } from './incline.ts';
export { isScript, joinPath, SCRIPT_ENDINGS } from './paths.ts';

/** What is used of esbuild. In a browser it is `esbuild-wasm`, after its `initialize`. */
export type Esbuild = Pick<typeof import('esbuild'), 'build'>;

/** Returns what is in a file of the project, or null if there is none with this path. */
export type ReadText = (path: string) => Promise<string | null>;

/** Something that is wrong or strange in a script. */
export interface ScriptProblem {
  /** Empty if it isn't in one place. */
  readonly path: string;
  /** Both count from 1, and are 0 without a place. */
  readonly line: number;
  readonly column: number;
  readonly message: string;
  /** The line of the script. */
  readonly text: string;
}

/** Thrown when scripts can't be compiled. The message lists what is wrong, with places. */
export class ScriptBuildError extends Error {
  override readonly name = 'ScriptBuildError';
  readonly problems: readonly ScriptProblem[];

  constructor(problems: readonly ScriptProblem[]) {
    super(problems.map(describe).join('\n'));
    this.problems = problems;
  }
}

function describe({ path, line, column, message, text }: ScriptProblem): string {
  if (path === '') return message;
  return `${path}:${line}:${column}: ${message}${text.trim() === '' ? '' : `\n    ${text.trim()}`}`;
}

export interface BuildOptions {
  readonly esbuild: Esbuild;
  /** Paths of the scripts that the game can load. Those that they import are found by themselves. */
  readonly scripts: readonly string[];
  readonly read: ReadText;
  /**
   * The address that `incline` is imported from. It may be relative to the result. Or the code of
   * the module, for a page that has the engine already and no address for it.
   */
  readonly incline: string | { readonly code: string };
  /** Makes it small and hard to read. Names of classes and functions stay. Default false. */
  readonly minify?: boolean;
  /** Lets the browser show errors and breakpoints in the original scripts. Default `none`. */
  readonly sourceMap?: 'none' | 'inline' | 'separate';
  /** The global name of what scripts get as `console`, for a page that shows what they write. Default is the browser's own. */
  readonly console?: string;
  /** Dart's compiler. It is large, so this is only called if one of the scripts is in Dart. */
  readonly dart?: () => Promise<DartTools>;
  /** Warns about what only browsers have, for games that run without one. Scripts in Dart can't reach any of it. */
  readonly forNative?: boolean;
}

export interface BuiltScripts {
  /**
   * One module that holds all scripts. Its `loadScript` returns the module of a script by its path,
   * as `startGame` wants it. A script runs when it is loaded for the first time.
   */
  readonly code: string;
  /** For `sourceMap: 'separate'`. */
  readonly map: string | null;
  readonly warnings: readonly ScriptProblem[];
  /** Imports of Incline that do nothing, since scripts have it anyway: the first in each script. Nothing is wrong with them. */
  readonly ignored: readonly ScriptProblem[];
  /** The paths of all files that are in it. */
  readonly files: readonly string[];
}

const ENTRY = 'triangle:scripts';
const NAMESPACE = 'project';
const INCLINE = 'incline';
/** A module with the names that scripts have without importing them. */
const NAMES = 'names';
const LOADERS = { ts: 'ts', js: 'js', mjs: 'js', json: 'json' } as const;

/**
 * Makes one JavaScript module out of the scripts of a game, whichever of the four languages each
 * is written in. A script can import any other, also one in another language.
 *
 * The names of Incline need no import. Where a script uses one that it hasn't made or imported itself, it
 * gets the one of Incline.
 *
 * Types are not checked, only taken out. That is the script editor's work.
 */
export async function buildScripts(options: BuildOptions): Promise<BuiltScripts> {
  const { esbuild, scripts, sourceMap = 'none', minify = false, console } = options;
  const coffees = new Map<string, Coffee>();
  const ignored = new Map<string, ScriptProblem>();
  const foreign = new Map<string, readonly ScriptProblem[]>();
  const files = findIn(options.read);
  const dart = await buildDart(scripts, files.find, files.read, options.dart);
  if (dart.problems.length > 0) throw new ScriptBuildError(dart.problems.map(({ path, at, message }) => ({ path, message, ...(at === null ? { line: 0, column: 0, text: '' } : placeIn(dart.sources.get(path)!, at)) })));
  for (const { path, at } of dart.needless) ignored.set(path, { path, message: ALREADY_IMPORTED, ...placeIn(dart.sources.get(path)!, at) });
  try {
    const { outputFiles, warnings, metafile } = await esbuild.build({
      entryPoints: [ENTRY],
      outfile: 'scripts.js',
      bundle: true,
      write: false,
      metafile: true,
      format: 'esm',
      // Browsers don't have decorators yet. This turns them into plain code.
      target: 'es2022',
      platform: 'browser',
      charset: 'utf8',
      legalComments: 'inline',
      logLevel: 'silent',
      minify,
      // Error messages name the class of a script. Two scripts can have classes of the same name.
      keepNames: true,
      sourcemap: ({ none: false, inline: 'inline', separate: 'linked' } as const)[sourceMap],
      tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
      inject: [NAMES],
      ...(console !== undefined && { define: { console } }),
      plugins: [projectFiles(scripts, options, files, dart, coffees, ignored, foreign)],
    });
    const find = (ending: string) => outputFiles.find(({ path }) => path.endsWith(ending))?.text;
    return {
      code: find('.js')!,
      map: find('.map') ?? null,
      warnings: [...warnings.map(toProblem), ...[...foreign.keys()].sort().flatMap((path) => foreign.get(path)!)],
      ignored: [...ignored.values()].sort((a, b) => (a.path < b.path ? -1 : 1)),
      files: Object.keys(metafile.inputs)
        .filter((input) => !input.startsWith(`${INCLINE}:`))
        .map((input) => input.slice(input.indexOf(':') + 1))
        .filter((path) => !ENTRY.endsWith(path)),
    };
  } catch (error) {
    const { errors } = error as Partial<BuildFailure>;
    throw errors === undefined ? error : new ScriptBuildError(inScripts(errors.map(toProblem), coffees));
  }
}

function toProblem({ text: message, location }: Message): ScriptProblem {
  if (location === null) return { path: '', line: 0, column: 0, message, text: '' };
  const { file, line, column, lineText: text } = location;
  return { path: file.replace(`${NAMESPACE}:`, ''), line, column: column + 1, message: message.includes('JSX syntax extension') ? NO_TAGS : message, text };
}

/** A script in CoffeeScript that was compiled. esbuild only sees the JavaScript. */
interface Coffee { readonly source: string; readonly map: SourceMap }

/** Puts what esbuild says about compiled CoffeeScript at its place in the script. */
function inScripts(problems: readonly ScriptProblem[], coffees: ReadonlyMap<string, Coffee>): ScriptProblem[] {
  const found = new Map([...coffees].map(([path, { source }]) => [path, faultsIn(CoffeeScript.compile(source, { ast: true, bare: true }))]));
  return problems.flatMap((problem, index): ScriptProblem[] => {
    const { path, line, column } = problem;
    const coffee = coffees.get(path);
    if (coffee === undefined || line === 0) return [problem];
    const { source, map } = coffee;
    const faults = found.get(path)!;
    // They say it better, and all at once.
    if (faults.length > 0) return problems.findIndex((each) => each.path === path) === index ? faults.map(({ from, message }) => ({ path, message, ...placeIn(source, from) })) : [];
    const [row, at] = map.sourceLocation([line - 1, column - 1]) ?? [0, 0];
    return [{ ...problem, line: row + 1, column: at + 1, text: source.split('\n')[row] ?? '' }];
  });
}

function placeIn(source: string, at: number): { line: number; column: number; text: string } {
  const start = source.lastIndexOf('\n', at - 1) + 1;
  return { line: source.slice(0, start).split('\n').length, column: at - start + 1, text: source.slice(start).split('\n', 1)[0]! };
}

interface Files {
  readonly read: ReadText;
  /** Also finds `./enemy` for `enemy.ts`, as many write it. */
  readonly find: (path: string) => Promise<string | null>;
}

/** Reads each file only once. */
function findIn(read: ReadText): Files {
  const known = new Map<string, Promise<string | null>>();
  const readOnce = (path: string): Promise<string | null> => {
    const text = known.get(path) ?? read(path);
    known.set(path, text);
    return text;
  };

  return {
    read: readOnce,
    find: async (path) => {
      for (const ending of ['', ...SCRIPT_ENDINGS]) if ((await readOnce(path + ending)) !== null) return path + ending;
      return null;
    },
  };
}

/** Lets esbuild find and read the files of the project, wherever they are kept. */
function projectFiles(scripts: readonly string[], { esbuild, incline, forNative = false }: BuildOptions, { read, find }: Files, dart: BuiltDart, coffees: Map<string, Coffee>, ignored: Map<string, ScriptProblem>, foreign: Map<string, readonly ScriptProblem[]>): Plugin {
  const lookIn = async (path: string, source: string, code: string | undefined, loader: 'js' | 'ts'): Promise<void> => {
    if (!forNative || code === undefined) return;
    foreign.set(path, (await browserNamesIn(esbuild, source, code, loader)).map(({ at, message }) => ({ path, message, ...placeIn(source, at) })));
  };
  return {
    name: 'triangle-project',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async ({ path, importer, kind }) => {
        // esbuild asks for this one as if it was an entry, too.
        if (kind === 'entry-point') return path === NAMES ? { path, namespace: INCLINE } : { path: ENTRY, namespace: NAMESPACE };
        if (path === 'incline') return typeof incline === 'string' ? { path: incline, external: true } : { path: 'incline', namespace: INCLINE };
        if (path === DART) return { path, namespace: INCLINE };
        if (/^https?:/.test(path)) return { path, external: true };
        const isFromEntry = importer === ENTRY;
        if (!isFromEntry && !path.startsWith('.')) {
          const text = `Scripts can import "incline", files of the project such as "./enemy.ts", and addresses that begin with https. "${path}" is none of these`;
          return { errors: [{ text }] };
        }
        const wanted = isFromEntry ? path : joinPath(importer, path);
        const found = wanted === null ? null : await find(wanted);
        if (found !== null) return { path: found, namespace: NAMESPACE };
        return { errors: [{ text: `There is no file ${wanted ?? path} in the project` }] };
      });

      build.onLoad({ filter: /.*/, namespace: INCLINE }, ({ path }) => {
        if (path === DART) return { contents: dart.program, loader: 'js' };
        if (path === NAMES) return { contents: `export { ${INCLINE_NAMES.join(', ')} } from '${INCLINE}';`, loader: 'js' };
        return typeof incline === 'string' ? null : { contents: incline.code, loader: 'js' };
      });

      build.onLoad({ filter: /.*/, namespace: NAMESPACE }, async ({ path }) => {
        if (path === ENTRY) return { contents: entryCode(scripts), loader: 'js' };
        const source = await read(path);
        if (source === null) return { errors: [{ text: `There is no file ${path} in the project` }] };
        const ending = path.slice(path.lastIndexOf('.') + 1);
        if (ending === 'dart') return { contents: dart.modules.get(path)!, loader: 'js' };
        if (ending === 'coffee') {
          const compiled = compileCoffee(path, source, coffees);
          const at = needlessImport((compiled.contents as string | undefined) ?? '');
          if (at >= 0) {
            const { line, column } = placeIn(compiled.contents as string, at);
            const [row, from] = coffees.get(path)!.map.sourceLocation([line - 1, column - 1]) ?? [0, 0];
            ignored.set(path, { path, line: row + 1, column: from + 1, message: ALREADY_IMPORTED, text: source.split('\n')[row]! });
          }
          await lookIn(path, source, compiled.contents as string | undefined, 'js');
          return compiled;
        }
        const loader = LOADERS[ending as keyof typeof LOADERS];
        if (loader !== undefined) {
          const at = loader === 'json' ? -1 : needlessImport(source);
          if (at >= 0) ignored.set(path, { path, message: ALREADY_IMPORTED, ...placeIn(source, at) });
          if (loader !== 'json') await lookIn(path, source, source, loader);
          return { contents: source, loader };
        }
        return { errors: [{ text: `Scripts can only import scripts and .json files. Load ${path} with Assets` }] };
      });
    },
  };
}

/** Without splitting, esbuild puts what is imported this way into the same file, and runs it later. */
function entryCode(scripts: readonly string[]): string {
  const entries = scripts.map((path) => `  ${JSON.stringify(path)}: () => import(${JSON.stringify(path)}),\n`);
  return `const scripts = {\n${entries.join('')}};
export async function loadScript(path) {
  if (!Object.hasOwn(scripts, path)) throw new Error('This game was built without the script');
  return scripts[path]();
}
`;
}

function compileCoffee(path: string, source: string, coffees: Map<string, Coffee>): OnLoadResult {
  try {
    const { js, v3SourceMap, sourceMap } = CoffeeScript.compile(source, {
      bare: true,
      filename: path,
      sourceMap: true,
      sourceFiles: [path.slice(path.lastIndexOf('/') + 1)],
    });
    coffees.set(path, { source, map: sourceMap });
    const map = toBase64(v3SourceMap);
    return { contents: `${js}\n//# sourceMappingURL=data:application/json;base64,${map}`, loader: 'js' };
  } catch (error) {
    const { message, location } = error as Error & { location?: Location };
    if (location === undefined) throw error;
    const { first_line, first_column, last_line, last_column } = location;
    const lines = source.split('\n');
    const tag = openTag(message, source, lines.slice(0, first_line).join('\n').length + (first_line > 0 ? 1 : 0) + first_column);
    if (tag !== null) {
      const { line, column, text: lineText } = placeIn(source, tag.from);
      return { errors: [{ text: tag.message, location: { file: path, line, column: column - 1, length: tag.to - tag.from, lineText } }] };
    }
    const problem: PartialMessage = {
      text: message,
      location: {
        file: path,
        line: first_line + 1,
        column: first_column,
        length: last_line === first_line ? last_column - first_column + 1 : 1,
        lineText: lines[first_line] ?? '',
      },
    };
    return { errors: [problem] };
  }
}

function toBase64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
