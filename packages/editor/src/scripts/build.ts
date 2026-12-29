/** Turns the scripts of the open project into code that runs, in the browser. */
import { signal, type Signal } from '@preact/signals';
import { buildScripts, type Esbuild, isScript, ScriptBuildError, type ScriptProblem } from '@triangle/scripts';
import * as wasm from 'esbuild-wasm';
import wasmURL from 'esbuild-wasm/esbuild.wasm?url';
import { type ExposeOptions, exposedOptions, incline, typeOfScript } from 'triangle/editor';
import { LoadError } from 'triangle/files';
import type { OpenProject } from '../project/project.ts';
import { beforeClose, messageOf, project } from '../state.ts';

export type LoadScript = (path: string) => Promise<object>;

let compiler: Promise<Esbuild> | null = null;

/** It is 14 MB, so it is loaded when it is needed for the first time. */
export function esbuild(): Promise<Esbuild> {
  compiler ??= wasm.initialize({ wasmURL, worker: true })
    // Some pages don't allow the worker that it starts from a text.
    .catch((error: unknown) => { console.warn(error); return wasm.initialize({ wasmURL, worker: false }); })
    .then(() => wasm as unknown as Esbuild)
    .catch((error: unknown) => { compiler = null; throw error; });
  return compiler;
}

// Scripts share the engine with the editor's page, so they get it from there and not by an address.
const SHARED = Symbol.for('triangle.incline');
(globalThis as Record<symbol, unknown>)[SHARED] = incline;
const INCLINE = `const incline = globalThis[Symbol.for('triangle.incline')];\n${Object.keys(incline).map((name) => `export const ${name} = incline.${name};`).join('\n')}\n`;

/** Where scripts find what they get as `console`. It writes to the browser's own console and to the editor's. */
const CONSOLE = 'triangleConsole';
type Level = 'log' | 'warn' | 'error';
let onConsole: (level: Level, values: readonly unknown[]) => void = () => {};
export const scriptConsole: Console = Object.create(console, Object.fromEntries(Object.entries({ log: 'log', info: 'log', debug: 'log', warn: 'warn', error: 'error' } as const).map(([name, level]) => [name, {
  value: (...values: unknown[]): void => {
    console[name as Level](...values);
    onConsole(level, values);
  },
}])));
(globalThis as Record<string, unknown>)[CONSOLE] = scriptConsole;
export const followConsole = (follow: typeof onConsole): void => void (onConsole = follow);

export interface Built {
  readonly loadScript: LoadScript;
  readonly warnings: readonly ScriptProblem[];
  /** Imports of Incline that do nothing. */
  readonly ignored: readonly ScriptProblem[];
  readonly places: Places;
}

/** What is wrong with the scripts as they were built last. */
export const problems: Signal<readonly ScriptProblem[]> = signal([]);
export const isBuilding = signal(false);
/** Counts builds that worked, for what shows something out of the scripts. */
export const buildCount = signal(0);

let latest: { readonly open: OpenProject; readonly version: number; readonly built: Promise<Built> } | null = null;
let version = 0;

beforeClose.push(() => { problems.value = []; });

/** Tells the builder that scripts have changed. */
export const scriptsChanged = (): void => void (version += 1);

export function build(): Promise<Built> {
  const open = project.peek();
  if (open === null) throw new Error('No project is open');
  if (latest?.open === open && latest.version === version) return latest.built;
  const built = run(open);
  latest = { open, version, built };
  return built;
}

async function run(open: OpenProject): Promise<Built> {
  isBuilding.value = true;
  try {
    const { code, map, warnings, ignored } = await buildScripts({
      esbuild: await esbuild(), scripts: open.paths.peek().filter(isScript), incline: { code: INCLINE }, console: CONSOLE, sourceMap: 'separate',
      read: async (path) => open.text(path),
    });
    const places = new Places(map);
    const { loadScript } = (await loadModule(code.replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'), map)) as { loadScript: LoadScript };
    problems.value = warnings;
    buildCount.value += 1;
    return { loadScript, warnings, ignored, places };
  } catch (error) {
    if (error instanceof ScriptBuildError) problems.value = error.problems;
    throw error;
  } finally {
    isBuilding.value = false;
  }
}

/** Runs the text of a module. The names in the source map make the browser's own tools show the scripts. */
async function loadModule(code: string, map: string | null): Promise<object> {
  const text = map === null ? code : `${code}//# sourceMappingURL=data:application/json;base64,${toBase64(map)}\n`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
  try {
    return (await import(/* @vite-ignore */ url)) as object;
  } catch (error) {
    // A page may forbid modules from such addresses, but allow them in the page itself.
    if (!/fetch|import|load/i.test(messageOf(error))) throw error;
    return await loadInPage(text);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadInPage(code: string): Promise<object> {
  return new Promise((resolve, reject) => {
    const key = `triangle-${crypto.randomUUID()}`;
    const shared = globalThis as unknown as Record<string, unknown>;
    const script = document.createElement('script');
    script.type = 'module';
    const done = (run: () => void): void => {
      delete shared[key];
      removeEventListener('error', failed);
      script.remove();
      run();
    };
    const failed = (event: ErrorEvent): void => done(() => reject(event.error ?? new Error(event.message)));
    shared[key] = (module: object) => done(() => resolve(module));
    addEventListener('error', failed);
    script.textContent = code.replace(/\nexport \{([^}]*)\};?/, (_all, names: string) =>
      `\nglobalThis[${JSON.stringify(key)}]({ ${names.split(',').map((each) => { const [own, as] = each.trim().split(' as '); return `${as ?? own}: ${own}`; }).join(', ')} });`);
    document.head.append(script);
  });
}

function toBase64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// From the built code back to the scripts

export interface Place { readonly path: string; readonly line: number; readonly column: number }

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Reads a source map, to say where in the scripts an error comes from. */
export class Places {
  readonly #map: { readonly sources: readonly string[]; readonly mappings: string } | null;
  #lines: (readonly [column: number, source: number, line: number, from: number])[][] | null = null;

  constructor(map: string | null) {
    this.#map = map === null ? null : JSON.parse(map);
  }

  /** Counts from 1, as the browser does. */
  find(line: number, column: number): Place | null {
    if (this.#map === null) return null;
    this.#lines ??= decode(this.#map.mappings);
    const segment = this.#lines[line - 1]?.findLast(([at]) => at <= column - 1);
    if (segment === undefined) return null;
    const source = this.#map.sources[segment[1]] ?? '';
    const path = source.replace(/^.*?(project|incline):/, '');
    return source.includes('incline:') ? null : { path, line: segment[2] + 1, column: segment[3] + 1 };
  }

  /** The first place in a script that the stack of an error names. */
  ofError(error: unknown): Place | null {
    for (let each = error; each instanceof Error; each = each.cause) {
      if (each.cause instanceof Error) continue;
      for (const [, line, column] of (each.stack ?? '').matchAll(/blob:[^\s)]*?:(\d+):(\d+)/g)) {
        const place = this.find(Number(line), Number(column));
        if (place !== null) return place;
      }
    }
    return null;
  }
}

function decode(mappings: string): (readonly [number, number, number, number])[][] {
  let [source, line, from] = [0, 0, 0];
  return mappings.split(';').map((row) => {
    let column = 0;
    const segments: [number, number, number, number][] = [];
    for (const text of row.split(',')) {
      if (text === '') continue;
      const values: number[] = [];
      let [value, shift] = [0, 0];
      for (const letter of text) {
        const digit = DIGITS.indexOf(letter);
        value += (digit & 31) << shift;
        shift += 5;
        if (digit & 32) continue;
        values.push(value & 1 ? -(value >> 1) : value >> 1);
        [value, shift] = [0, 0];
      }
      column += values[0]!;
      if (values.length < 4) continue;
      source += values[1]!;
      line += values[2]!;
      from += values[3]!;
      segments.push([column, source, line, from]);
    }
    return segments;
  });
}

// What scripts let the inspector change

export interface ExposedField {
  readonly name: string;
  readonly options: ExposeOptions;
  /** The value that it starts with. */
  readonly first: unknown;
  /** From the inspector's way of writing a value to that of the script. */
  readonly write: (value: unknown) => unknown;
  readonly read: (value: unknown) => unknown;
}

const hex = (value: unknown): unknown => (typeof value === 'number' ? `#${value.toString(16).padStart(6, '0').toUpperCase()}` : value);
const same = (value: unknown): unknown => value;

async function classIn(path: string): Promise<new () => incline.SceneNode> {
  const { loadScript } = await build();
  const { default: Script } = (await loadScript(path)) as { default?: new () => incline.SceneNode };
  if (typeof Script !== 'function') throw new LoadError(path, `${path} has no default export. It needs "export default class … extends Node2D"`);
  return Script;
}

/** What the nodes of a script have to be, such as `Node2D` or `Button`. */
export const baseOf = async (path: string): Promise<string> => typeOfScript(await classIn(path));

/** The fields that the class of a script exposes. */
export async function exposedOf(path: string): Promise<readonly ExposedField[]> {
  const Script = await classIn(path);
  const fields = exposedOptions(Script);
  if (fields.size === 0) return [];
  let node: Record<string, unknown> = {};
  try {
    node = new Script() as unknown as Record<string, unknown>;
  } catch (error) {
    // Its first values may need a running game. The fields can be set all the same.
    console.warn(error);
  }
  return [...fields].map(([name, options]) => {
    const value = node[name];
    const isPlain = value === null || ['string', 'number', 'boolean'].includes(typeof value) || Array.isArray(value);
    const isPoint = typeof value === 'object' && value !== null && 'x' in value && 'y' in value;
    if (isPoint) return { name, options, first: [value.x, value.y], write: (next) => (Array.isArray(next) ? { x: next[0], y: next[1] } : next), read: (next) => (typeof next === 'object' && next !== null && 'x' in next && 'y' in next ? [next.x, next.y] : next) };
    if (options.type === 'color' && typeof value === 'number') return { name, options, first: hex(value), write: (next) => (typeof next === 'string' ? Number.parseInt(next.slice(1), 16) : next), read: hex };
    if (options.choices?.some((each) => typeof each === 'number')) return { name, options, first: String(value), write: (next) => (typeof next === 'string' && options.choices!.includes(Number(next)) ? Number(next) : next), read: (next) => (next === undefined ? next : String(next)) };
    return { name, options, first: isPlain ? value : undefined, write: same, read: same };
  });
}
