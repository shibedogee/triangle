/** Runs the open project in the editor's own page. */
import { batch, effect, signal, type Signal } from '@preact/signals';
import { kindOf } from 'triangle/files';
import { incline } from 'triangle/editor';
import { type Game, type RendererPreference, ScriptError, startGame } from 'triangle/player';
import { displayOf } from '../project/aspect.ts';
import { API_NAMES, apisOf, type GraphicsApi, missingApi, rendererOf } from '../project/graphics.ts';
import { nameOf, type OpenProject } from '../project/project.ts';
import { type Action, beforeClose, dockTab, helping, inGame, kept, messageOf, openScript, project, scenePath, showFile, toast, toasts, type Workspace, workspace } from '../state.ts';
import { troublesOf } from '../remedies.ts';
import { bakeStale } from '../scene/mesh-tool.ts';
import { archivesOf, drawsNothing, mistakeIn, shaderFile } from '../shader/by-hand.ts';
import { startNaga } from '../shader/naga.ts';
import { switchToAutomatic } from '../shader/switching.ts';
import { build, buildOnSave, type Built, followConsole, type Place, Places, scriptsChanged } from '../scripts/build.ts';
import { runLine } from './scope.ts';

export interface LogLine {
  readonly id: number;
  readonly time: number;
  readonly level: 'log' | 'warn' | 'error';
  readonly text: string;
  readonly place: Place | null;
  /** How often it came in a row. */
  readonly count: number;
  /** What failed, to find what helps against it. */
  readonly error?: unknown;
  /** What helps, where that is known already. */
  readonly ways?: readonly Action[];
  /** For what no script has written: who did, and where that leads to. */
  readonly from?: { readonly name: string; readonly go: () => void };
}

export type PlayState = 'stopped' | 'starting' | 'running' | 'paused';

export const state: Signal<PlayState> = signal('stopped');
export const game: Signal<Game | null> = signal(null);
/** Why the last start failed. `missing` is the graphics API that the browser doesn't have. */
export const failure: Signal<{ readonly error: unknown; readonly place: Place | null; readonly missing: GraphicsApi | null } | null> = signal(null);
effect(() => { inGame.value = state.value !== 'stopped' || failure.value !== null; });
/** The first error of a script in the running game, until it is closed or solved. */
export const stumbled: Signal<{ readonly error: unknown; readonly text: string; readonly place: Place | null } | null> = signal(null);
export const progress = signal(0);
export const logs: Signal<readonly LogLine[]> = signal([]);
export const renderer: Signal<RendererPreference> = kept('playRenderer', 'auto');
export const isMuted = kept('muted', false);
export const hotReload = kept('hotReload', true);
export const showColliders = signal(false);
export const showNavigation = signal(false);
export const showStats = kept('play.stats', true);
/** Changes about ten times a second while the game runs, for what shows its state. */
export const tick = signal(0);
/** Seconds that the game has run, without pauses. */
export const played = signal(0);
/** How long a frame took, in milliseconds. */
export interface Frame {
  readonly total: number;
  readonly scripts: number;
  readonly physics: number;
  readonly render: number;
  readonly audio: number;
  /** What happened in it that isn't in every frame, such as `Slime.prefab first spawned`. */
  readonly cause: string | null;
}
/** The last 240 of them, the newest last. */
export const frames: Frame[] = [];

/** A file that the game has loaded, or a request of a script to another place. */
export interface Loaded {
  readonly id: number;
  /** Seconds, as in the console. */
  readonly time: number;
  readonly name: string;
  readonly kind: string;
  /** Null if the browser doesn't tell it. */
  readonly bytes: number | null;
  readonly ms: number;
  /** Null for one that worked. */
  readonly problem: string | null;
}
export const network: Signal<readonly Loaded[]> = signal([]);

/** Bytes that all scripts of the page hold, which only Chrome and Edge tell. */
const heap = (): number | null => (performance as { readonly memory?: { readonly usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
let heapBefore = 0;
/** What it was before that, in the last half minute. */
let idle: number[] = [];
if (heap() !== null) setInterval(() => { if (state.peek() === 'stopped') idle = [...idle.slice(-29), heap()!]; }, 1000);
/** What it was in the last seconds. It goes up until the browser throws away what nothing needs any more. */
let heaps: number[] = [];
/** What has come to it since the game was started, as far as it is still needed. */
export const scriptMemory = (): number | null => (heaps.length === 0 ? null : Math.max(Math.min(...heaps) - heapBefore, 0));
/** The place in the page that the game's canvas goes into. */
export const holder: Signal<HTMLElement | null> = signal(null);

let places: Places = new Places(null);
let logCount = 0;
/** Milliseconds that the game has run until `lastFrame`, which is null while it stands still. */
let ran = 0;
let lastFrame: number | null = null;
/** Seconds since the game began to load, without pauses. */
const elapsed = (): number => (ran + (lastFrame === null ? 0 : performance.now() - lastFrame)) / 1000;
/** For the next frame, unless something else was already in it. */
let cause: string | null = null;
/** Goes up with each start and stop, so that a slow start notices that it isn't wanted any more. */
let run = 0;

/** The scripts that the console has told about an import that does nothing. */
const told = new Set<string>();

// The console

export function log(level: LogLine['level'], text: string, place: Place | null = null, help: Pick<LogLine, 'error' | 'ways' | 'from'> = {}): void {
  const last = logs.peek().at(-1);
  if (last?.text === text && last.level === level && last.place?.path === place?.path && last.place?.line === place?.line) logs.value = [...logs.peek().slice(0, -1), { ...last, count: last.count + 1 }];
  else logs.value = [...logs.peek().slice(-499), { id: (logCount += 1), time: elapsed(), level, text, place, count: 1, ...help }];
}

const lineOfEngine = (text: string, go: () => void): Omit<LogLine, 'id' | 'time'> => ({ level: 'log', text, place: null, count: 1, from: { name: 'engine', go } });
/** Adds a line. `before` is where the lines begin that scripts have written since then. */
function byEngine(line: ReturnType<typeof lineOfEngine>, time = elapsed(), before = logs.peek().length): void {
  logs.value = [...logs.peek().slice(0, before), { ...line, id: (logCount += 1), time }, ...logs.peek().slice(before)].slice(-500);
}

/** Imports of Incline are fine, but do nothing. Each start of the game tells it once for each script. */
function logIgnored({ ignored }: Built): void {
  for (const { path, line, column, message } of ignored) {
    if (told.has(path)) continue;
    told.add(path);
    log('log', message, { path, line, column });
  }
}

/** Shows a value as the browser's console would, but only some levels deep. */
export function inspect(value: unknown, depth = 2): string {
  if (typeof value === 'string') return depth === 2 ? value : JSON.stringify(value);
  if (typeof value === 'number') return String(Number(value.toFixed(4)));
  if (typeof value === 'function') return `ƒ ${value.name}`;
  if (typeof value !== 'object' || value === null) return String(value);
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (Array.isArray(value)) return depth === 0 ? `[${value.length}]` : `[${value.slice(0, 20).map((each) => inspect(each, depth - 1)).join(', ')}${value.length > 20 ? ', …' : ''}]`;
  const kind = value.constructor?.name ?? '';
  if ('position' in value && 'name' in value) return `${kind} "${String(value.name)}"`;
  if (value instanceof Map || value instanceof Set) return `${kind}(${value.size})`;
  if ('x' in value && 'y' in value && Object.keys(value).length <= 2) return `(${inspect(value.x)}, ${inspect(value.y)})`;
  if (depth === 0) return `${kind} {…}`;
  const entries = Object.entries(value).slice(0, 12).map(([key, each]) => `${key}: ${inspect(each, depth - 1)}`);
  return `${kind === 'Object' || kind === '' ? '' : `${kind} `}{ ${entries.join(', ')} }`;
}

/** A shader that was put away leaves the picture as it is, so that nobody looks for the reason in the game. */
async function logArchived(open: OpenProject): Promise<void> {
  const shaders = open.filesOfKind('shader').filter((path) => drawsNothing(open, path) && open.usersOf(path).length > 0);
  if (shaders.length === 0) return;
  await startNaga();
  for (const path of shaders) {
    const [archived] = archivesOf(open, path) as [string];
    const mistake = mistakeIn(archived, open.text(archived)!, apisOf(open.settings.value.peek()));
    log('warn', `${path} draws the picture as it is. What was written in it is archived${mistake === null ? ', and would run now' : `: ${mistake.message}`}`, { path: archived, line: Math.max(mistake?.line ?? 1, 1), column: Math.max(mistake?.column ?? 1, 1) });
  }
}

/** What a script writes, with its place. */
const logValues = (level: LogLine['level'], values: readonly unknown[]): void => log(level, values.map((each) => inspect(each)).join(' '), places.ofError(new Error()));
followConsole(logValues);

function reportError(error: unknown): void {
  const cause = error instanceof ScriptError && error.cause instanceof Error ? error.cause : null;
  console.error(error);
  const place = places.ofError(error);
  const isScript = error instanceof ScriptError;
  const text = isScript ? `${cause?.name ?? 'Error'}: ${cause?.message ?? messageOf(error.cause)}` : messageOf(error);
  log('error', isScript ? `${text}  (${error.hook} of "${error.node}")` : text, place, { error });
  if (stumbled.peek() === null && !hasStumbled) stumbled.value = { error, text, place };
  hasStumbled = true;
}
/** Told once for each start and each reload, however many errors follow. */
let hasStumbled = false;

/** Why something can't be heard. If a script asked for it just now, its place is known. */
function reportWarning(warning: Error): void {
  console.warn(warning.message);
  const place = places.ofError(new Error());
  log('warn', warning.message, place, { error: warning });
  if (warned.has(warning.message)) return;
  const [first, ...others] = helping.remediesOf(warning, { place });
  warned.add(warning.message);
  if (first !== undefined) toast('warn', warning.message, place === null ? undefined : `${nameOf(place.path)}:${place.line}`, first, ...others);
}
/** The messages about the running game, which are gone when it starts again. */
const warned = new Set<string>();
function forgetWarnings(): void {
  toasts.value = toasts.peek().filter(({ kind, title }) => kind !== 'warn' || !warned.has(title));
  warned.clear();
  stumbled.value = null;
  hasStumbled = false;
}

// What the game loads

function addLoaded(entry: Omit<Loaded, 'id'>): void {
  network.value = [...network.peek().slice(-499), { id: (logCount += 1), ...entry }];
}

/** Notes how long a file took, how large it is and whether it was there. */
async function followed(url: string, load: () => Promise<Response>): Promise<Response> {
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  const about = { time: elapsed(), name, kind: kindOf(name) };
  const from = performance.now();
  try {
    const response = await load();
    const { size } = await response.clone().blob();
    addLoaded({ ...about, bytes: response.ok ? size : null, ms: performance.now() - from, problem: response.ok ? null : 'not there' });
    if (game.peek() !== null) cause ??= `${nameOf(name)} was loaded`;
    return response;
  } catch (error) {
    addLoaded({ ...about, bytes: null, ms: performance.now() - from, problem: messageOf(error) });
    throw error;
  }
}

/** What scripts ask from other places. The browser tells it when it is done. */
function followRequests(): () => void {
  const observer = new PerformanceObserver((list) => {
    for (const { name, initiatorType, startTime, duration, encodedBodySize, responseStatus } of list.getEntries() as PerformanceResourceTiming[]) {
      if (!/^https?:/.test(name) || new URL(name).origin === location.origin || ['script', 'link', 'css'].includes(initiatorType)) continue;
      // Firefox and Safari don't have the status of all of them.
      const isBad = (responseStatus as number | undefined ?? 0) >= 400;
      addLoaded({ time: Math.max(elapsed() - (performance.now() - startTime) / 1000, 0), name, kind: 'request', bytes: encodedBodySize || null, ms: duration, problem: isBad ? `answered ${responseStatus}` : null });
    }
  });
  observer.observe({ type: 'resource' });
  return () => observer.disconnect();
}
let endRequests: (() => void) | null = null;

// Starting and stopping

/** The engine wants what each shader needs beside it. Here that is made when it is asked for. */
export async function fetchFor(open: OpenProject, url: string): Promise<Response> {
  const path = decodeURIComponent(new URL(url).pathname.slice(1));
  if (/\.(wgsl|glsl)$/.test(path)) await startNaga();
  return (await shaderFile(path, (each) => open.text(each), apisOf(open.settings.value.peek()))) ?? open.fetch(path);
}

/** Takes the scripts out of a scene or prefab, to see how its bodies move by themselves. */
function withoutScripts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutScripts);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'script').map(([key, each]) => [key, withoutScripts(each)]));
}

let backTo: Workspace | null = null;
let lastStart: Parameters<typeof start> = [];
/** The scene that the game begins with, if it isn't the first one of the project. */
export const startScene = (): string | null => { const { value } = scenePath; return lastStart[0] === true && value !== null && kindOf(value) === 'scene' ? value : null; };

/** `physics` runs the scene that is open without its scripts, and shows its colliders. */
export async function start(fromScene = false, physics = false): Promise<void> {
  const open = project.peek();
  if (open === null || state.peek() === 'starting') return;
  stop();
  lastStart = [fromScene, physics];
  told.clear();
  forgetWarnings();
  backTo = physics ? 'Physics' : null;
  const own = (run += 1);
  batch(() => {
    state.value = 'starting';
    failure.value = null;
    progress.value = 0;
    logs.value = [];
    network.value = [];
    workspace.value = 'Scene';
    dockTab.value = 'Console';
  });
  [ran, lastFrame, heapBefore, heaps] = [0, null, Math.min(...idle, heap() ?? 0), []];
  // Characters would walk through walls that have moved since.
  const again = bakeStale();
  if (again.length > 0) log('log', `Baked the navigation mesh of ${again.join(', ')} again, because walls have changed`);
  let canvas: HTMLCanvasElement | null = null;
  try {
    const built = await build();
    if (own !== run) return;
    ({ places } = built);
    for (const { path, line, column, message } of built.warnings) log('warn', message, path === '' ? null : { path, line, column });
    logIgnored(built);
    await logArchived(open);
    const host = await holderReady();
    // A canvas keeps the graphics API that it was used with first, so each start gets a new one.
    canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'The running game');
    host.replaceChildren(canvas);
    const file = open.runnable();
    const scene = startScene();
    lastFrame = performance.now();
    const lines = logs.peek().length;
    let loaded = 0;
    endRequests = followRequests();
    const started = await startGame({
      canvas, project: scene === null ? file : { ...file, startScene: scene },
      baseUrl: 'https://project.invalid/',
      fetch: async (url) => {
        const response = await followed(url, () => fetchFor(open, url));
        return physics && response.ok && /\.(scene|prefab)$/.test(new URL(url).pathname) ? Response.json(withoutScripts(await response.json())) : response;
      }, loadScript: built.loadScript,
      renderer: renderer.peek() === 'auto' ? rendererOf(file) : renderer.peek(),
      onProgress: (value) => { if (own !== run) return; progress.value = value; loaded = elapsed(); },
      onError: reportError,
      onWarning: (warning) => { if (own === run) reportWarning(warning); },
      onLog: logValues,
    });
    if (own !== run) return started.destroy();
    started.audio.master.muted = isMuted.peek();
    started.debug.showColliders = physics || showColliders.peek();
    started.debug.showNavigation = showNavigation.peek();
    frames.length = 0;
    const { width, height } = displayOf(file, 'project');
    const frameRate = file.display?.frameRate;
    byEngine(lineOfEngine(`Renderer: ${API_NAMES[started.backend]}, ${width} × ${height}, vsync on${frameRate === undefined ? '' : `, at most ${frameRate} fps`}`, () => { workspace.value = 'Settings'; }), loaded, lines);
    byEngine(aboutScene(started), loaded, lines + 1);
    batch(() => {
      game.value = started;
      state.value = 'running';
    });
    canvas.focus({ preventScroll: true });
    watch(started, own);
  } catch (error) {
    if (own !== run) return;
    console.error(error);
    canvas?.remove();
    const place = (error as { problems?: readonly Place[] }).problems?.[0] ?? places.ofError(error);
    const about = { place: place?.path ? place : null };
    for (const each of error instanceof AggregateError ? troublesOf(error, about) : [{ message: messageOf(error), error, about }]) log('error', each.message, about.place, { error: each.error });
    batch(() => {
      failure.value = { error, place: place?.path ? place : null, missing: missingApi(error) };
      state.value = 'stopped';
    });
  }
}

/** Starts what failed to start again, with any graphics API that the browser has if one was missing. */
export async function tryAgain(anyGraphics = false): Promise<void> {
  const missing = failure.peek()?.missing ?? null;
  if (anyGraphics && missing !== null) {
    if (!(await switchToAutomatic(project.peek()!, missing))) return;
    renderer.value = 'auto';
  }
  return start(...lastStart);
}

const holderReady = (): Promise<HTMLElement> => new Promise((resolve) => {
  let done = false;
  const end = effect(() => {
    if (holder.value === null || done) return;
    done = true;
    resolve(holder.value);
  });
  if (done) end();
});

const countOf = (count: number, name: string, names = `${name}s`): string => `${count} ${count === 1 ? name : names}`;

/** A node and all below it. */
export function* walkLive(node: incline.SceneNode): Generator<incline.SceneNode> {
  yield node;
  for (const child of node.children) yield* walkLive(child);
}

function aboutScene(own: Game): ReturnType<typeof lineOfEngine> {
  const { path, root } = own.scene;
  // Scripts may have added more already.
  const nodes = root.children.flatMap((each) => [...walkLive(each)]).filter((each) => own.childrenAtStart(each) !== null);
  return lineOfEngine(`Loaded ${nameOf(path)}: ${countOf(nodes.length, 'node')}, ${countOf(nodes.filter((each) => each instanceof incline.Node2D && each.has('body')).length, 'body', 'bodies')}`, () => { showFile(path); workspace.value = 'Assets'; });
}

/** Takes samples of how long the frames took, and tells when another scene has begun. */
function watch(own: Game, id: number): void {
  let last = 0;
  let count = -1;
  let { scene } = own;
  cause = `${nameOf(scene.path)} began`;
  played.value = 0;
  const step = (time: number): void => {
    if (id !== run || game.peek() !== own) return;
    requestAnimationFrame(step);
    if (own.scene !== scene) {
      ({ scene } = own);
      byEngine(aboutScene(own));
      cause = `${nameOf(scene.path)} began`;
    }
    if (state.peek() !== 'running') return;
    // A tab that nobody sees has no frames.
    if (lastFrame !== null) ran += Math.min(Math.max(time - lastFrame, 0), 1000);
    lastFrame = time;
    const { stats, debug: { firsts, frames: number } } = own;
    // The screen can be faster than the game.
    if (number !== count) {
      count = number;
      if (firsts.length > 0) cause ??= `${firsts.map(nameOf).join(' and ')} first spawned`;
      frames.push({ total: stats.frameMs, scripts: stats.scriptsMs, physics: stats.physicsMs, render: stats.renderMs, audio: stats.audioMs, cause });
      cause = null;
      if (frames.length > 240) frames.shift();
    }
    if (time - last < 100) return;
    last = time;
    const held = heap();
    if (held !== null) heaps = [...heaps.slice(-59), held];
    batch(() => { played.value = ran / 1000; tick.value += 1; });
  };
  requestAnimationFrame(step);
}

export function stop(): void {
  run += 1;
  const running = game.peek();
  batch(() => {
    game.value = null;
    state.value = 'stopped';
    failure.value = null;
  });
  // The last lines of the console keep their times.
  ran = elapsed() * 1000;
  lastFrame = null;
  endRequests?.();
  endRequests = null;
  running?.destroy();
  holder.peek()?.replaceChildren();
  if (backTo !== null && workspace.peek() === 'Scene') workspace.value = backTo;
  backTo = null;
}

export function togglePause(): void {
  const running = game.peek();
  if (running === null) return;
  if (state.peek() === 'paused') running.resume();
  else running.pause();
  ran = elapsed() * 1000;
  lastFrame = state.peek() === 'paused' ? performance.now() : null;
  state.value = state.peek() === 'paused' ? 'running' : 'paused';
  tick.value += 1;
}

/** Runs one frame. A game that runs is paused first. */
export function step(): void {
  const running = game.peek();
  if (running === null) return;
  if (state.peek() === 'running') togglePause();
  running.advance(1 / 60);
  ran += 1000 / 60;
  batch(() => { played.value = ran / 1000; tick.value += 1; });
}

/** Starts over with all that has changed in the project, from the same scene. */
export const restart = (): Promise<void> => start(...lastStart);

export function setMuted(value: boolean): void {
  isMuted.value = value;
  const running = game.peek();
  if (running !== null) running.audio.master.muted = value;
}

export function setColliders(value: boolean): void {
  showColliders.value = value;
  const running = game.peek();
  if (running !== null) running.debug.showColliders = value;
}

export function setNavigation(value: boolean): void {
  showNavigation.value = value;
  const running = game.peek();
  if (running !== null) running.debug.showNavigation = value;
}

/** Puts changed scripts into the running game. */
export async function reload(changed: readonly string[] = []): Promise<Built | null> {
  const running = game.peek();
  const began = performance.now();
  const built = await build().catch(() => null);
  if (built === null || running === null || game.peek() !== running) return built;
  ({ places } = built);
  forgetWarnings();
  try {
    await running.reloadScripts(built.loadScript);
    const [first] = changed;
    const what = first === undefined ? 'the scripts' : changed.length === 1 ? nameOf(first) : `${changed.length} files`;
    const took = `${Math.round(performance.now() - began)} ms`;
    byEngine(lineOfEngine(`hot reload: ${what} swapped in ${took}`, () => { if (first !== undefined && kindOf(first) === 'script') openScript.value = first; workspace.value = 'Script'; }));
    logIgnored(built);
    cause = `${what === 'the scripts' ? 'the scripts were' : `${what} was`} swapped`;
    toast('info', first === undefined ? 'Hot reload' : `Hot reload: ${what}`, `Swapped in ${took}`);
  } catch (error) {
    reportError(error);
  }
  return built;
}

/** Runs a line that was typed into the console. */
export function evaluate(code: string, selected: unknown): void {
  const running = game.peek();
  log('log', `> ${code}`);
  if (running === null) {
    const run = async (): Promise<void> => { await start(); if (game.peek() !== null) evaluate(code, null); };
    return log('warn', 'The game isn’t running. In it, "scene" and "game" are its scene and the game itself.', null, { ways: [{ label: 'Start it and run the line', run }] });
  }
  try {
    const result = runLine(code, running, selected);
    if (result !== undefined) log('log', `← ${inspect(result, 1)}`);
  } catch (error) {
    log('error', String(error));
  }
}

/** Follows the project: scripts that change are built anew, and the running game gets them when someone asks to save, not each time that they are saved by themselves. */
export function followProject(open: OpenProject): () => void {
  /** The scripts and data that have changed since the last build. */
  const changed = new Set<string>();
  // What scripts put off, such as with setTimeout, runs outside of their hooks, and its errors reach only the page.
  const showStray = (error: unknown): void => {
    const place = game.peek() === null ? null : places.ofError(error);
    if (place !== null) log('error', String(error), place);
  };
  const onError = ({ error }: ErrorEvent): void => showStray(error);
  const onRejection = ({ reason }: PromiseRejectionEvent): void => showStray(reason);
  addEventListener('error', onError);
  addEventListener('unhandledrejection', onRejection);
  const ends = [
    open.onChange((path) => {
      if (kindOf(path) !== 'script' && !path.endsWith('.json')) return;
      scriptsChanged();
      changed.add(path);
    }),
    effect(() => {
      if (open.asked.value === 0 || changed.size === 0) return;
      const paths = [...changed];
      changed.clear();
      if (game.peek() !== null && hotReload.peek()) void reload(paths);
      else if (buildOnSave.peek()) void build().catch(() => {});
    }),
    effect(() => { void open.paths.value; scriptsChanged(); }),
    () => { removeEventListener('error', onError); removeEventListener('unhandledrejection', onRejection); },
  ];
  return () => ends.forEach((end) => end());
}

beforeClose.push(() => { stop(); logs.value = []; network.value = []; });

