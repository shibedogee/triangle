/** The page's side of the language worker: keeps it up to date with the project, and asks it. */
import { effect, signal, type Signal } from '@preact/signals';
import { isScript } from '@triangle/scripts';
import { kindOf } from 'triangle/files';
import type { OpenProject } from '../project/project.ts';
import { messageOf, project, toast } from '../state.ts';
import type { ExposedField } from './build.ts';
import { elementsByName, type Named, namedIn } from './names.ts';
import type { Answer, Asked, Problem } from './protocol.ts';

let worker: Worker | null = null;
let count = 0;
const waiting = new Map<number, { readonly resolve: (value: never) => void; readonly reject: (error: Error) => void }>();

/** Whether the worker has read the types and can answer. */
export const isReady = signal(false);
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
  worker.onerror = (event) => toast('bad', 'The script editor’s helper has stopped', event.message);
  started = (async () => {
    const response = await fetch(new URL('types.json', document.baseURI));
    if (!response.ok) throw new Error(`types.json: ${response.status}`);
    await askWorker('start', (await response.json()) as Record<string, string>);
  })();
  return started;
}
let started: Promise<void> | null = null;

const NAMES = 'triangle-names.d.ts';

/** Names that scripts use in quotes. The types of Incline then know them, and find those that are misspelled. */
function namesOf(open: OpenProject, scenes: Map<string, readonly Named[]>): string {
  const file = open.settings.value.peek();
  const { actions = {} } = file.input ?? {};
  const kinds: Record<string, string[]> = {
    buttons: Object.keys(actions).filter((name) => actions[name]!.kind === 'button'), axes: Object.keys(actions).filter((name) => actions[name]!.kind === 'axis'),
    layers: (file.layers ?? []).map(({ name }) => name), buses: [...new Set(['Music', 'SFX', 'Master', ...Object.keys(file.audio?.buses ?? {})])],
    assets: open.paths.peek().filter((path) => ['texture', 'sound', 'prefab', 'scene', 'font', 'bitmapFont', 'shader', 'json', 'text'].includes(kindOf(path))),
  };
  const lines = Object.entries(kinds).filter(([kind, names]) => names.length > 0 && kind !== 'buses').map(([kind, names]) => `    ${kind}: ${names.map((name) => JSON.stringify(name)).join(' | ')};`);
  for (const path of [...scenes.keys()]) if (!open.has(path)) scenes.delete(path);
  for (const path of open.paths.peek()) if (['scene', 'prefab'].includes(kindOf(path)) && !scenes.has(path)) scenes.set(path, namedIn(open.text(path) ?? ''));
  const elements = [...elementsByName(scenes)].map(([name, types]) => `    ${JSON.stringify(name)}: ${types.map((type) => `import('incline').${type}`).join(' | ')};`);
  return `export {};\ndeclare module 'incline' {\n  interface ProjectNames {\n${lines.join('\n')}\n  }\n  interface ProjectElements {\n${elements.join('\n')}\n  }\n}\n`;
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
  sendNow = async () => {
    const changed: Record<string, string | null> = {};
    const now = new Map<string, string>([[NAMES, namesOf(open, scenes)]]);
    for (const path of open.paths.peek()) if (isScript(path) || path.endsWith('.d.ts') || (path.endsWith('.json') && path.startsWith('scripts/'))) now.set(path, open.text(path) ?? '');
    for (const [path, text] of now) if (sent.get(path) !== text) changed[path] = text;
    for (const path of sent.keys()) if (!now.has(path)) changed[path] = null;
    if (Object.keys(changed).length === 0) return;
    for (const [path, text] of Object.entries(changed)) text === null ? sent.delete(path) : sent.set(path, text);
    await askWorker('update', changed);
  };
  isSendable();
  const lookThrough = async (): Promise<void> => {
    if (isBusy) { again = true; return; }
    isBusy = true;
    try {
      do {
        again = false;
        await sendNow();
        const found = new Map<string, readonly Problem[]>();
        for (const path of open.paths.peek().filter(isScript)) {
          if (signalEnd.aborted || again) break;
          const problems = await askWorker('check', path);
          if (problems.length > 0) found.set(path, problems);
        }
        if (!again && !signalEnd.aborted) problemsOf.value = found;
        isReady.value = true;
      } while (again && !signalEnd.aborted);
    } catch (error) {
      console.error(error);
      toast('bad', 'The scripts could not be checked', messageOf(error).split('\n')[0]);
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
  await sendNow();
  return askWorker(what, ...input);
}

/** The languages are looked after from the first time that the script sheet is open. */
let following: { readonly open: OpenProject; readonly end: AbortController } | null = null;
export function follow(): void {
  const open = project.peek();
  if (open === null || following?.open === open) return;
  following?.end.abort();
  following = { open, end: new AbortController() };
  void followScripts(open, following.end.signal).catch((error: unknown) => {
    console.error(error);
    toast('bad', 'The script editor can’t look things up', messageOf(error));
  });
}

/** Fields of a script with what the comments above them say, where the script gives no `tooltip`. */
export async function withDocs(path: string, fields: readonly ExposedField[]): Promise<readonly ExposedField[]> {
  const open = project.peek();
  const names = fields.filter(({ options }) => options.tooltip === undefined).map(({ name }) => name);
  // The types of the browser are large. They are only read if a comment is there to be found.
  if (open === null || names.length === 0 || !open.paths.peek().some((each) => isScript(each) && /\/\*\*|#\*\*|###\*/.test(open.text(each) ?? ''))) return fields;
  follow();
  const docs = await askNow('fieldDocs', path, names);
  return fields.map((field) => (docs[field.name] === undefined ? field : { ...field, options: { ...field.options, tooltip: docs[field.name]! } }));
}

export function unfollow(): void {
  following?.end.abort();
  following = null;
}
