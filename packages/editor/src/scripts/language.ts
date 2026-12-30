/** The page's side of the language worker: keeps it up to date with the project, and asks it. */
import { effect, signal, type Signal } from '@preact/signals';
import { isOutdated } from '@triangle/dart/page';
import { isScript } from '@triangle/scripts';
import { kindOf } from 'triangle/files';
import type { OpenProject } from '../project/project.ts';
import { messageOf, project, toast } from '../state.ts';
import type { ExposedField } from './build.ts';
import { DartAnswers, join, startServer } from './dart-answers.ts';
import { dartState, dartFailed, inclineForDart, isDartNeeded, onRetry } from './dart.ts';
import { dartPlace, findDart, lacksDart } from './dart-install.ts';
import { type Named, namedIn, namesFile } from './names.ts';
import type { Answer, Asked, Found, Problem } from './protocol.ts';

let worker: Worker | null = null;
let count = 0;
const waiting = new Map<number, { readonly resolve: (value: never) => void; readonly reject: (error: Error) => void }>();

/** Whether the worker has read the types and can answer. */
export const isReady = signal(false);
/** The files with Incline's types, which can be read. */
export const typeFiles: Signal<readonly string[]> = signal([]);
export const problemsOf: Signal<ReadonlyMap<string, readonly Problem[]>> = signal(new Map());

export function askWorker<K extends keyof Asked>(what: K, ...input: Asked[K]['input']): Promise<Asked[K]['output']> {
  return new Promise((resolve, reject) => {
    const id = (count += 1);
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, what, input });
  });
}

function start(): Promise<void> {
  if (worker !== null) return started!;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'scripts' });
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    const ask = waiting.get(data.id);
    waiting.delete(data.id);
    if ('error' in data) ask?.reject(new Error(data.error));
    else ask?.resolve(data.value as never);
  };
  worker.onerror = (event) => toast('bad', 'The script editor’s helper has stopped', event.message, { label: 'Start it again', run: startAgain });
  started = (async () => {
    const response = await fetch(new URL('types.json', document.baseURI));
    if (!response.ok) throw new Error(`types.json: ${response.status}`);
    const types = (await response.json()) as Record<string, string>;
    typeFiles.value = Object.keys(types).filter((name) => name.startsWith('incline/')).sort((a, b) => Number(b.endsWith('.md')) - Number(a.endsWith('.md')) || (a < b ? -1 : 1));
    await askWorker('start', types);
    void askWorker('warm').catch(console.warn);
  })();
  return started;
}
let started: Promise<void> | null = null;

/**
 * Starts what helps with scripts, for all languages, as soon as the editor is there. Dart only if it is on this computer:
 * elsewhere it would be a large download, which waits for a project with a script in Dart.
 */
export function warmUp(): void {
  // What fails here is told by the first project.
  start().catch(() => {});
  void findDart();
  effect(() => {
    if (dartPlace.value !== 'here') return;
    startServer().catch((error: unknown) => {
      if (isDartNeeded.peek()) return dartFailed();
      console.info('Dart didn’t start:', messageOf(error));
      dartState.value = 'off';
    });
  });
}

const NAMES = 'triangle-names.d.ts';

/** The names of the project as it is now. Reads the scenes that have changed since the last time. */
function namesOf(open: OpenProject, scenes: Map<string, readonly Named[]>): string {
  const paths = open.paths.peek();
  for (const path of [...scenes.keys()]) if (!open.has(path)) scenes.delete(path);
  for (const path of paths) if (['scene', 'prefab'].includes(kindOf(path)) && !scenes.has(path)) scenes.set(path, namedIn(open.text(path) ?? ''));
  return namesFile(open.settings.value.peek(), paths, scenes);
}

/** Sends what has changed since the last time, and then looks through all scripts. */
export async function followScripts(open: OpenProject, signalEnd: AbortSignal): Promise<void> {
  let isSendable = (): void => {};
  sendable = new Promise((resolve) => { isSendable = resolve; });
  await start();
  if (signalEnd.aborted) return;
  await askWorker('clear');
  const sent = new Map<string, string>();
  /** What is in the scenes, until they change. */
  const scenes = new Map<string, readonly Named[]>();
  let timer = 0;
  let sceneTimer = 0;
  let isBusy = false;
  let again = false;
  let knowsDart = false;
  let wasRelaxed = false;
  sendNow = async () => {
    if (!knowsDart && open.paths.peek().some(isDart)) {
      const { files } = await inclineForDart();
      knowsDart = true;
      await askWorker('startDart', files['incline.dart']!);
    }
    const changed: Record<string, string | null> = {};
    const now = new Map<string, string>([[NAMES, namesOf(open, scenes)]]);
    for (const path of open.paths.peek()) if (isScript(path) || path.endsWith('.d.ts') || (path.endsWith('.json') && path.startsWith('scripts/'))) now.set(path, open.text(path) ?? '');
    for (const [path, text] of now) if (sent.get(path) !== text) changed[path] = text;
    for (const path of sent.keys()) if (!now.has(path)) changed[path] = null;
    const isRelaxed = open.settings.value.peek().scripting?.strict === false;
    if (Object.keys(changed).length === 0 && isRelaxed === wasRelaxed) return;
    wasRelaxed = isRelaxed;
    for (const [path, text] of Object.entries(changed)) text === null ? sent.delete(path) : sent.set(path, text);
    await askWorker('update', changed, isRelaxed);
  };
  dart = new DartAnswers(open, askWorker, () => sendNow());
  isSendable();
  /** Whether Dart has answered. */
  let hasDart = false;
  let startingDart: Promise<void> | null = null;
  const failed = (error: unknown): void => {
    if (signalEnd.aborted) return;
    console.error(error);
    toast('bad', 'The scripts could not be checked', messageOf(error).split('\n')[0], { label: 'Check again', run: soon });
  };
  const lookThrough = async (): Promise<void> => {
    if (isBusy) { again = true; return; }
    isBusy = true;
    try {
      do {
        again = false;
        await sendNow();
        const found = new Map<string, readonly Problem[]>();
        const scripts = open.paths.peek().filter(isScript);
        for (const path of scripts.filter((each) => !isDart(each))) {
          if (signalEnd.aborted || again) break;
          const problems = await askWorker('check', path);
          if (problems.length > 0) found.set(path, problems);
        }
        const others = scripts.filter(isDart);
        isReady.value = true;
        // Dart takes a while to start, and even longer if it has to be downloaded. The marks in the other languages go on meanwhile.
        if (others.length > 0 && !(hasDart && dartState.peek() === 'ready') && typeof dartState.peek() !== 'object') {
          if (!again && !signalEnd.aborted) problemsOf.value = new Map([...problemsOf.peek()].filter(([path]) => isDart(path)).concat([...found]));
          startingDart ??= askDart('check', others[0]!).then(() => {
            hasDart = dartState.peek() === 'ready';
            if (hasDart && !signalEnd.aborted) soon();
          }).catch(failed).finally(() => { startingDart = null; });
          continue;
        }
        for (const path of others) {
          if (signalEnd.aborted || again) break;
          const problems = await askDart('check', path);
          if (problems.length > 0) found.set(path, problems);
        }
        if (!again && !signalEnd.aborted) problemsOf.value = found;
      } while (again && !signalEnd.aborted);
    } catch (error) {
      failed(error);
    } finally {
      isBusy = false;
    }
  };
  const soon = (): void => { clearTimeout(timer); timer = window.setTimeout(() => void lookThrough(), 350); };
  const sceneChanged = (path: string): void => {
    scenes.delete(path);
    clearTimeout(sceneTimer);
    sceneTimer = window.setTimeout(() => { if (namesOf(open, scenes) !== sent.get(NAMES)) soon(); }, 700);
  };
  const ends = [open.onChange((path) => { if (kindOf(path) === 'script' || path.endsWith('.json')) soon(); else if (['scene', 'prefab'].includes(kindOf(path))) sceneChanged(path); }), effect(() => { void open.paths.value; void open.settings.value.value; soon(); })];
  ends.push(onRetry(soon));
  signalEnd.addEventListener('abort', () => {
    ends.forEach((end) => end());
    clearTimeout(timer);
    clearTimeout(sceneTimer);
    problemsOf.value = new Map();
    isReady.value = false;
  });
}

let sendNow: () => Promise<void> = async () => {};
/** Whether `sendNow` belongs to the project that is open. Before that, the worker doesn't know its scripts. */
let sendable: Promise<void> = Promise.resolve();

/** Asks about a script as it is at this moment. */
export async function askNow<K extends keyof Asked>(what: K, ...input: Asked[K]['input']): Promise<Asked[K]['output']> {
  await sendable;
  const [path] = input as readonly unknown[];
  if (what === 'typeFile' && isDart(path)) return ((await inclineForDart()).files[path.slice('incline/'.length)] ?? null) as never;
  if (isDart(path) && Object.hasOwn(NOTHING, what)) return askDart(what as DartQuestion, ...(input as unknown as Asked[DartQuestion]['input'])) as never;
  await sendNow();
  const answer = await askWorker(what, ...input);
  if (what === 'references' && dartState.peek() === 'ready') {
    // Dart knows of its own scripts only.
    const [at] = await askWorker('definition', ...(input as Asked['definition']['input']));
    if (at !== undefined && !at.path.startsWith('incline/')) return join(answer as readonly Found[], await dart!.usesOf(at)) as never;
  }
  return answer;
}

const isDart = (path: unknown): path is string => typeof path === 'string' && path.endsWith('.dart');

let dart: DartAnswers | null = null;
/** What there is to say about a script in Dart as long as Dart couldn't be loaded. */
const NOTHING = { check: [], complete: { list: [], isMember: false }, details: null, api: { names: [], unread: [] }, hover: null, definition: [], references: [], signature: null, outline: [], format: null, fixes: [] } satisfies Partial<{ [K in keyof Asked]: Asked[K]['output'] }>;
type DartQuestion = keyof typeof NOTHING;

async function askDart<K extends DartQuestion>(what: K, ...input: Asked[K]['input']): Promise<Asked[K]['output']> {
  const nothing = NOTHING[what] as Asked[K]['output'];
  if (typeof dartState.peek() === 'object' || lacksDart(dartPlace.peek() ?? (await findDart()))) return nothing;
  try {
    return await (dart![what] as (...input: unknown[]) => Promise<Asked[K]['output']>)(...input);
  } catch (error) {
    if (isOutdated(error)) return nothing;
    if (typeof dartState.peek() !== 'object') throw error;
    dartFailed();
    return nothing;
  }
}

/** What scripts in Dart can use of those in other languages, for a build. */
export async function askForDart(paths: readonly string[]): Promise<Asked['describeForDart']['output']> {
  follow();
  return askNow('describeForDart', paths);
}

/** Begins with a new worker, as if the project were opened again. */
function startAgain(): void {
  worker?.terminate();
  worker = null;
  started = null;
  for (const { reject } of waiting.values()) reject(new Error('The helper was started again'));
  waiting.clear();
  following?.end.abort();
  following = null;
  follow();
}

/** The languages are looked after as long as a project is open. */
let following: { readonly open: OpenProject; readonly end: AbortController } | null = null;
export function follow(): void {
  const open = project.peek();
  if (open === null || following?.open === open) return;
  following?.end.abort();
  following = { open, end: new AbortController() };
  void followScripts(open, following.end.signal).catch((error: unknown) => {
    console.error(error);
    toast('bad', 'The script editor can’t look things up', messageOf(error), { label: 'Try again', run: startAgain });
  });
}

/** Fields of a script with what the comments above them say, where the script gives no `tooltip`. */
export async function withDocs(path: string, fields: readonly ExposedField[]): Promise<readonly ExposedField[]> {
  const open = project.peek();
  const names = fields.filter(({ options }) => options.tooltip === undefined).map(({ name }) => name);
  // Most often there is no comment to be found.
  if (open === null || names.length === 0 || !open.paths.peek().some((each) => isScript(each) && /\/\*\*|#\*\*|###\*/.test(open.text(each) ?? ''))) return fields;
  follow();
  const docs = await askNow('fieldDocs', path, names);
  return fields.map((field) => (docs[field.name] === undefined ? field : { ...field, options: { ...field.options, tooltip: docs[field.name]! } }));
}

export function unfollow(): void {
  following?.end.abort();
  following = null;
}
