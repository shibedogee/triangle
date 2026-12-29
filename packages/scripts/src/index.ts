import CoffeeScript, { type Location } from 'coffeescript';
import type { BuildFailure, Message, OnLoadResult, PartialMessage, Plugin } from 'esbuild';
import { joinPath, SCRIPT_ENDINGS } from './paths.ts';

export { isScript } from './paths.ts';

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
  /** The paths of all files that are in it. */
  readonly files: readonly string[];
}

const ENTRY = 'triangle:scripts';
const NAMESPACE = 'project';
const INCLINE = 'incline';
const LOADERS = { ts: 'ts', js: 'js', mjs: 'js', json: 'json' } as const;

/**
 * Makes one JavaScript module out of the scripts of a game, whichever of the three languages each
 * is written in. A script can import any other, also one in another language.
 *
 * Types are not checked, only taken out. That is the script editor's work.
 */
export async function buildScripts(options: BuildOptions): Promise<BuiltScripts> {
  const { esbuild, scripts, sourceMap = 'none', minify = false } = options;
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
      plugins: [projectFiles(scripts, options)],
    });
    const find = (ending: string) => outputFiles.find(({ path }) => path.endsWith(ending))?.text;
    return {
      code: find('.js')!,
      map: find('.map') ?? null,
      warnings: warnings.map(toProblem),
      files: Object.keys(metafile.inputs)
        .filter((input) => !input.startsWith(`${INCLINE}:`))
        .map((input) => input.slice(input.indexOf(':') + 1))
        .filter((path) => !ENTRY.endsWith(path)),
    };
  } catch (error) {
    const { errors } = error as Partial<BuildFailure>;
    throw errors === undefined ? error : new ScriptBuildError(errors.map(toProblem));
  }
}

function toProblem({ text: message, location }: Message): ScriptProblem {
  if (location === null) return { path: '', line: 0, column: 0, message, text: '' };
  const { file, line, column, lineText: text } = location;
  return { path: file.replace(`${NAMESPACE}:`, ''), line, column: column + 1, message, text };
}

/** Lets esbuild find and read the files of the project, wherever they are kept. */
function projectFiles(scripts: readonly string[], { read, incline }: BuildOptions): Plugin {
  const known = new Map<string, Promise<string | null>>();
  const readOnce = (path: string): Promise<string | null> => {
    const text = known.get(path) ?? read(path);
    known.set(path, text);
    return text;
  };

  /** Also finds `./enemy` for `enemy.ts`, as many write it. */
  const find = async (path: string): Promise<string | null> => {
    for (const ending of ['', ...SCRIPT_ENDINGS]) {
      if ((await readOnce(path + ending)) !== null) return path + ending;
    }
    return null;
  };

  return {
    name: 'triangle-project',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async ({ path, importer, kind }) => {
        if (kind === 'entry-point') return { path: ENTRY, namespace: NAMESPACE };
        if (path === 'incline') return typeof incline === 'string' ? { path: incline, external: true } : { path: 'incline', namespace: INCLINE };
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

      if (typeof incline !== 'string') build.onLoad({ filter: /.*/, namespace: INCLINE }, () => ({ contents: incline.code, loader: 'js' }));

      build.onLoad({ filter: /.*/, namespace: NAMESPACE }, async ({ path }) => {
        if (path === ENTRY) return { contents: entryCode(scripts), loader: 'js' };
        const source = await readOnce(path);
        if (source === null) return { errors: [{ text: `There is no file ${path} in the project` }] };
        const ending = path.slice(path.lastIndexOf('.') + 1);
        if (ending === 'coffee') return compileCoffee(path, source);
        const loader = LOADERS[ending as keyof typeof LOADERS];
        if (loader !== undefined) return { contents: source, loader };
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

function compileCoffee(path: string, source: string): OnLoadResult {
  try {
    const { js, v3SourceMap } = CoffeeScript.compile(source, {
      bare: true,
      filename: path,
      sourceMap: true,
      sourceFiles: [path.slice(path.lastIndexOf('/') + 1)],
    });
    const map = toBase64(v3SourceMap);
    return { contents: `${js}\n//# sourceMappingURL=data:application/json;base64,${map}`, loader: 'js' };
  } catch (error) {
    const { message, location } = error as Error & { location?: Location };
    if (location === undefined) throw error;
    const { first_line: line, first_column: column, last_line, last_column } = location;
    const problem: PartialMessage = {
      text: message,
      location: {
        file: path,
        line: line + 1,
        column,
        length: last_line === line ? last_column - column + 1 : 1,
        lineText: source.split('\n')[line] ?? '',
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
