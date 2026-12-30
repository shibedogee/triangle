/** How the files of a project name each other, and what they say after some of them got other paths. */
import { joinPath, SCRIPT_ENDINGS } from '@triangle/scripts';
import { FileNames, kindOf } from 'triangle/files';

/** From one file to another that it names. */
export function fromFile(file: string, path: string): string {
  return joinPath(file, path) ?? path;
}

/** How `file` has to write the path of another one. */
export function toFile(file: string, path: string): string {
  const from = file.split('/').slice(0, -1);
  const to = path.split('/');
  while (from.length > 0 && to.length > 1 && from[0] === to[0]) { from.shift(); to.shift(); }
  return [...from.map(() => '..'), ...to].join('/');
}

/** Whether a file can name others, apart from what scripts put together. */
export const canName = (path: string): boolean => ['scene', 'prefab', 'sheet', 'json', 'script', 'bitmapFont'].includes(kindOf(path)) || path === 'project.triangle';

/** The words by which tile maps and tilesets, ours and those of Tiled, name others. They start at their own folder. */
const TILE_KEYS = new Set(['image', 'normalMap', 'tileset', 'source']);
const isTiles = (path: string, value: object): boolean => /\.(tileset|tilemap|tmj|tsj)$/i.test(path) || (kindOf(path) === 'json' && 'tiledversion' in value);

/** Dart writes the file without `./`: `import 'b.dart' as b;` */
const DART_IMPORTS = /^(\s*(?:import|export|part(?:\s+of)?)\s+)(['"])(?!\w+:)([^'"\n]*)\2/gm;

/** The code of a script without its imports in Dart, which look like any other name of a file. */
export const withoutImports = (path: string, code: string): string => (path.endsWith('.dart') ? code.replace(DART_IMPORTS, '') : code);

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Finds the whole path of a file in the code of a script. One with a folder can't mean anything else, wherever it
 * stands. A name alone has to be in quotes. `more/sounds/a.wav` and `sounds/a.wav.old` are other files.
 */
const wholeIn = (path: string): RegExp => (path.includes('/')
  ? new RegExp(`(?:(?<=res://)|(?<![\\p{L}\\p{N}_./-]))${escaped(path)}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'gu')
  : new RegExp(`(?<=(["'\`])(?:res://)?)${escaped(path)}(?=\\1)`, 'gu'));

/** Whether the code has the name of a file alone between quotes, and only that file has it. */
export function isNameIn(code: string, path: string, paths: readonly string[]): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (!code.includes(name) || paths.some((each) => each !== path && each.endsWith(`/${name}`))) return false;
  return ['"', "'", '`'].some((quote) => code.includes(quote + name + quote));
}

/** Whether the code of a script has the path of a file, or its name in quotes if no other file has it. */
export const isNamedIn = (code: string, path: string, paths: readonly string[]): boolean => (code.includes(path) && wholeIn(path).test(code)) || isNameIn(code, path, paths);

/** Puts something in place of the name of a file wherever that stands alone in quotes. */
export const withName = (code: string, name: string, next: string): string => code.replace(new RegExp(`(["'\`])${escaped(name)}\\1`, 'g'), (_, quote: string) => quote + next + quote);

/** `import { a } from './b'`, `import './b'`, `export … from './b'` and `import('./b')`. */
const IMPORTS = /(\b(?:from|import)\s*\(?\s*)(['"])(\.[^'"\n]*)\2/g;

export class Moves {
  /** From old paths to new ones. */
  readonly #moves: ReadonlyMap<string, string>;
  readonly #paths: ReadonlySet<string>;
  readonly #names: FileNames;
  /** What became of the parts of files, so that the same is the same afterwards too, also in the steps of undo. */
  readonly #done = new WeakMap<object, object>();

  /** `paths` are all files as they were called before. */
  constructor(moves: ReadonlyMap<string, string>, paths: readonly string[]) {
    this.#moves = moves;
    this.#paths = new Set(paths);
    this.#names = new FileNames(paths);
  }

  /**
   * What `path`, as it was called before, has to say now: JSON that was read, or the text of a
   * script or a font. It is the same object if nothing in it changes.
   */
  in<T>(path: string, value: T): T {
    if (typeof value === 'string') {
      const kind = kindOf(path);
      if (path.endsWith('.dart')) return this.#dart(path, value) as T;
      if (kind === 'script') return this.#code(value).replace(IMPORTS, (_, before: string, quote: string, name: string) => `${before}${quote}${this.#import(path, name)}${quote}`) as T;
      if (kind === 'bitmapFont') return value.replace(/^(page\b.*\bfile=)(?:"([^"\n]*)"|(\S+))/gm, (_, before: string, quoted: string | undefined, plain: string) => `${before}"${this.#beside(path, quoted ?? plain)}"`) as T;
      return value;
    }
    if (typeof value !== 'object' || value === null) return value;
    if (isTiles(path, value)) return this.#walk(value, (name, key) => (TILE_KEYS.has(key) ? this.#beside(path, name) : name)) as T;
    return this.#walk(value, (name, key) => (key === 'name' || key === 'text' ? name : this.#whole(name))) as T;
  }

  #walk(value: unknown, change: (name: string, key: string) => string, key = ''): unknown {
    if (typeof value === 'string') return change(value, key);
    if (typeof value !== 'object' || value === null) return value;
    const known = this.#done.get(value);
    if (known !== undefined) return known;
    let result: object = value;
    if (Array.isArray(value)) {
      // Those of tile maps have nothing else, and can be long.
      if (typeof value[0] === 'number' && typeof value.at(-1) === 'number') return value;
      const next = value.map((each) => this.#walk(each, change, key));
      if (next.some((each, index) => each !== value[index])) result = next;
    } else {
      // A property in a file of Tiled, whose name is in another place.
      const { name } = value as { readonly name?: unknown };
      const entries = Object.entries(value).map(([own, each]) => [this.#moves.get(own) ?? own, this.#walk(each, change, own === 'value' && typeof name === 'string' ? name : own)] as const);
      if (entries.some(([own, each]) => (value as Record<string, unknown>)[own] !== each)) result = Object.fromEntries(entries);
    }
    this.#done.set(value, result);
    return result;
  }

  /** The whole paths in the code of a script. */
  #code(code: string): string {
    let next = code;
    for (const [from, to] of this.#moves) if (next.includes(from)) next = next.replace(wholeIn(from), () => to);
    return next;
  }

  /** What a script in Dart imports starts at its own folder, and can look like the whole path of another file. */
  #dart(path: string, code: string): string {
    let next = '';
    let at = 0;
    for (const { 0: line, 1: before, 2: quote, 3: name, index } of code.matchAll(DART_IMPORTS)) {
      next += `${this.#code(code.slice(at, index))}${before}${quote}${this.#beside(path, name!)}${quote}`;
      at = index + line.length;
    }
    return next + this.#code(code.slice(at));
  }

  /** A path from the project's folder on, with or without `res://`, or a name that only one file has. */
  #whole(name: string): string {
    const to = this.#moves.get(name);
    if (to !== undefined || !name.includes('.')) return to ?? name;
    try {
      return this.#moves.get(this.#names.resolve(name)) ?? name;
    } catch {
      // Several files have this name.
      return name;
    }
  }

  /** A path from the folder of `file` on. */
  #beside(file: string, name: string): string {
    const path = joinPath(file, name);
    if (path === null || !this.#paths.has(path)) return name;
    return this.#written(file, name, path);
  }

  /** The same for imports, which can leave the ending out. */
  #import(file: string, name: string): string {
    const path = joinPath(file, name);
    const ending = path === null ? undefined : ['', ...SCRIPT_ENDINGS].find((each) => this.#paths.has(path + each));
    if (path === null || ending === undefined) return name;
    const next = this.#written(file, name, path + ending);
    if (next === name) return name;
    const short = ending === '' ? next : next.replace(/\.\w+$/, '');
    return short.startsWith('.') ? short : `./${short}`;
  }

  /** `name` leads from `file` to `path`. This is how it has to be written now. */
  #written(file: string, name: string, path: string): string {
    const next = toFile(this.#moves.get(file) ?? file, this.#moves.get(path) ?? path);
    return next === toFile(file, path) ? name : next;
  }
}
