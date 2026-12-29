/** The part of the build that is only for scripts in Dart: one program out of all of them, and a module for each. */
import { joinPath } from '../paths.ts';
import { type DartLibrary, type DartProblem, type ForeignScript, libraryOf, makeProgram } from './program.ts';
import { readDart } from './read.ts';
import { dartRuntime } from './runtime.ts';

/** What makes JavaScript out of Dart, wherever it runs. */
export interface DartTools {
  /** `incline.dart`, which says what Incline has. */
  readonly incline: string;
  /** Dart's license, which has to come along with a game that has some of Dart in it. */
  readonly license: string;
  /** Writes down scripts in other languages as Dart sees them. */
  describe(paths: readonly string[], read: (path: string) => Promise<string | null>): Promise<ReadonlyMap<string, ForeignScript>>;
  /** Compiles files, which can use `package:incline`, to a script that runs `main`. */
  compile(files: ReadonlyMap<string, string>, main: string): Promise<Compiled>;
}
export type Compiled =
  | { readonly code: string }
  /** `path` and `at` are in what was compiled. */
  | { readonly problems: readonly { readonly path: string; readonly at: number; readonly message: string }[] };

interface Place { readonly path: string; readonly at: number }
export interface BuiltDart {
  readonly sources: ReadonlyMap<string, string>;
  /** The module that runs all of it. */
  readonly program: string;
  readonly modules: ReadonlyMap<string, string>;
  readonly problems: readonly { readonly path: string; readonly at: number | null; readonly message: string }[];
  /** Imports of Incline, which scripts have anyway: the first in each script. */
  readonly needless: readonly Place[];
}

/** What the modules of scripts in Dart import. */
export const DART = 'triangle:dart';
const NOTHING: BuiltDart = { sources: new Map(), program: '', modules: new Map(), problems: [], needless: [] };

const IMPORTS = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*(["'])(\.[^"'\n]*)\1/g;

const libraries = new Map<string, DartLibrary>();
export function dartLibrary(incline: string): DartLibrary {
  const known = libraries.get(incline) ?? libraryOf(incline);
  libraries.set(incline, known);
  return known;
}

/** All scripts in Dart that the game can come to, and those in other languages that they import or that import them. */
async function collect(scripts: readonly string[], find: (path: string) => Promise<string | null>, read: (path: string) => Promise<string | null>): Promise<{ sources: Map<string, string>; foreign: Set<string>; extended: Set<string>; problems: DartProblem[]; needless: Place[] }> {
  const sources = new Map<string, string>();
  const foreign = new Set<string>();
  const extended = new Set<string>();
  const problems: DartProblem[] = [];
  const needless: Place[] = [];
  const seen = new Set<string>();
  const queue = [...scripts];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (seen.has(path)) continue;
    seen.add(path);
    const text = await read(path);
    // The build reports what isn't there where it is imported.
    if (text === null || path.endsWith('.json')) continue;
    if (!path.endsWith('.dart')) {
      for (const [, , address] of text.matchAll(IMPORTS)) {
        const other = joinPath(path, address!);
        const found = other === null ? null : await find(other);
        if (found === null) continue;
        queue.push(found);
        if (found.endsWith('.dart')) extended.add(found);
      }
      continue;
    }
    sources.set(path, text);
    for (const { uri, kind, prefix, at } of readDart(text).imports) {
      if (uri.startsWith('dart:')) continue;
      if (uri === 'package:incline/incline.dart') {
        if (kind === 'import' && prefix === null && !needless.some((each) => each.path === path)) needless.push({ path, at: text.lastIndexOf('import', at) });
        continue;
      }
      const report = (message: string): void => void problems.push({ path, at, message });
      if (/^\w+:/.test(uri)) { report(`Scripts can import Dart's own libraries, such as "dart:math", and files of the project, such as "enemy.dart". "${uri}" is neither`); continue; }
      const other = joinPath(path, uri);
      if (other === null || (await read(other)) === null) { report(`There is no file ${other ?? uri} in the project`); continue; }
      if (!/\.(?:ts|js|mjs|coffee|dart)$/.test(other)) { report(`Scripts can only import scripts. Load ${other} with Assets`); continue; }
      queue.push(other);
      if (!other.endsWith('.dart')) foreign.add(other);
    }
  }
  return { sources, foreign, extended, problems, needless };
}

export async function buildDart(scripts: readonly string[], find: (path: string) => Promise<string | null>, read: (path: string) => Promise<string | null>, load?: () => Promise<DartTools>): Promise<BuiltDart> {
  const { sources, foreign, extended, problems, needless } = await collect(scripts, find, read);
  if (sources.size === 0) return NOTHING;
  if (problems.length > 0) return { ...NOTHING, sources, problems };
  if (load === undefined) return { ...NOTHING, sources, problems: [{ path: [...sources.keys()][0]!, at: 0, message: 'This script is in Dart, but the build was started without Dart’s compiler' }] };
  const tools = await load();
  const program = makeProgram(sources, foreign.size === 0 ? new Map() : await tools.describe([...foreign], read), dartLibrary(tools.incline), extended);
  if (program.problems.length > 0) return { ...NOTHING, sources, problems: program.problems };
  const compiled = await tools.compile(program.files, program.main);
  if ('problems' in compiled) {
    return { ...NOTHING, sources, problems: compiled.problems.map(({ path, at, message }) => {
      const place = program.placeOf(path, at);
      return place === null ? { path: sources.has(path) ? path : '', at: null, message } : { path, at: place, message };
    }) };
  }
  return {
    sources, needless, problems: [], modules: program.modules,
    program: `import * as incline from 'incline';
export const dart = (${dartRuntime.toString()})(incline);
globalThis.triangleDart = dart;
${compiled.code}
delete globalThis.triangleDart;
`,
  };
}
