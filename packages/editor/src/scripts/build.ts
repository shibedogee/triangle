/** Turns the scripts of the open project into code that runs, in the browser. */
import { batch, signal, type Signal } from '@preact/signals';
import { buildScripts, type Esbuild, isScript, ScriptBuildError, type ScriptProblem } from '@triangle/scripts';
import * as wasm from 'esbuild-wasm';
import wasmURL from 'esbuild-wasm/esbuild.wasm?url';
import { exposedOptions, type FieldOptions, incline, typeOfScript } from 'triangle/editor';
import { LoadError } from 'triangle/files';
import type { OpenProject } from '../project/project.ts';
import { beforeClose, kept, messageOf, project } from '../state.ts';
import { playTools } from './dart.ts';
import { loadModule, Places } from './module.ts';

export type { Place } from './module.ts';
export { Places } from './module.ts';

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

/** Whether scripts are built when they are saved, and not only before the game plays. */
export const buildOnSave = kept('buildOnSave', true);

/** One build, for the list of what they did. */
export interface BuildEntry {
  readonly at: Date;
  /** How long it took, in milliseconds. */
  readonly took: number;
  readonly scripts: number;
  /** Letters of the code that it made. Null if it failed. */
  readonly size: number | null;
  readonly problems: readonly ScriptProblem[];
}
/** The last builds of the open project, the newest one last. */
export const buildLog: Signal<readonly BuildEntry[]> = signal([]);
const MOST_ENTRIES = 50;

let latest: { readonly open: OpenProject; readonly version: number; readonly built: Promise<Built> } | null = null;
let version = 0;
/** Counts builds, for which one began last. */
let newest = 0;

beforeClose.push(() => { newest += 1; problems.value = []; buildLog.value = []; isBuilding.value = false; });

/** Tells the builder that scripts have changed. */
export const scriptsChanged = (): void => void (version += 1);

export function build(): Promise<Built> {
  const open = project.peek();
  if (open === null) throw new Error('No project is open');
  if (latest?.open === open && latest.version === version) return latest.built;
  const built = run(open);
  const own = { open, version, built };
  latest = own;
  // Scripts with a mistake have it until they change. Anything else, such as a compiler that couldn't be loaded, may be gone the next time.
  built.catch((error: unknown) => { if (!(error instanceof ScriptBuildError) && latest === own) latest = null; });
  return built;
}

async function run(open: OpenProject): Promise<Built> {
  const own = (newest += 1);
  // An older build can end after a newer one, or after its project was closed. What it found no longer counts.
  const isNewest = (): boolean => own === newest;
  isBuilding.value = true;
  const start = performance.now();
  const scripts = open.paths.peek().filter(isScript);
  const log = (size: number | null, found: readonly ScriptProblem[]): void => { buildLog.value = [...buildLog.peek().slice(1 - MOST_ENTRIES), { at: new Date(), took: performance.now() - start, scripts: scripts.length, size, problems: found }]; };
  try {
    const { code, map, warnings, ignored } = await buildScripts({
      esbuild: await esbuild(), dart: playTools, scripts, incline: { code: INCLINE }, console: CONSOLE, sourceMap: 'separate',
      read: async (path) => open.text(path),
    });
    const places = new Places(map);
    const { loadScript } = (await loadModule(code.replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'), map)) as { loadScript: LoadScript };
    if (isNewest()) {
      batch(() => {
        problems.value = warnings;
        buildCount.value += 1;
        log(code.length, warnings);
      });
    }
    return { loadScript, warnings, ignored, places };
  } catch (error) {
    if (isNewest()) batch(() => {
      if (error instanceof ScriptBuildError) problems.value = error.problems;
      log(null, error instanceof ScriptBuildError ? error.problems : [{ path: '', line: 0, column: 0, message: messageOf(error), text: '' }]);
    });
    throw error;
  } finally {
    if (isNewest()) isBuilding.value = false;
  }
}

// What scripts let the inspector change

export interface ExposedField {
  readonly name: string;
  readonly options: FieldOptions;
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
  if (typeof Script !== 'function') throw new LoadError(path, path.endsWith('.dart') ? `${path} has no class for a node. It needs "class … extends Node2D"` : `${path} has no default export. It needs "export default class … extends Node2D"`);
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
