/** Whether Dart is on this computer, and getting it. That is a download of 40 MB, so people are asked before it. */
import { signal, type Signal } from '@preact/signals';
import type { DartPlace } from '@triangle/dart/files';

/** Where the files of Dart are. */
export const folder = (): string => new URL('dart/', document.baseURI).href;

/** Null until the server has said it. */
export const dartPlace: Signal<DartPlace | null> = signal(null);
/** Whether it has to be downloaded first. */
export const lacksDart = (place: DartPlace | null = dartPlace.value): boolean => place === 'missing' || place === 'old';
/** What is the matter with Dart then, as the end of a sentence. */
export const lackOfDart = (): string => (dartPlace.value === 'old' ? 'is out of date on this computer' : 'isn’t on this computer yet');
/** Whether someone has opened a project without it on purpose. */
export const goesWithout: Signal<boolean> = signal(false);

/** Asks the server where Dart is. Another window can have got it since the last time. */
export async function findDart(): Promise<DartPlace> {
  const { value } = dartPlace;
  if (value !== null && !lacksDart(value)) return value;
  // A server that doesn't know it still gets the chance to have the files, and what is wrong is told when they are loaded.
  const found = await fetch(`${folder()}state.json`, { cache: 'no-store' }).then(async (response) => (response.ok ? ((await response.json()) as DartPlace) : 'online')).catch(() => 'online' as const);
  dartPlace.value = found;
  return found;
}

/** What someone is asked before a download. */
export interface DartQuestion {
  readonly title: string;
  /** What uses it, as the beginning of a sentence that ends with what is the matter with Dart. */
  readonly text: string;
  /** What happens after the download, such as `create project`. */
  readonly then: string;
  /** What can be done without it, and what that means. */
  readonly without?: { readonly label: string; readonly about: string };
}

type Answer = 'there' | 'without' | null;
export const dartQuestion: Signal<(DartQuestion & { readonly answer: (answer: Answer) => void }) | null> = signal(null);

/** Makes sure that Dart is there before something uses it. If it isn't, it asks first. Null if someone would rather not. */
export async function needDart(question: DartQuestion): Promise<Answer> {
  if (!lacksDart(await findDart())) return 'there';
  return new Promise((resolve) => {
    dartQuestion.value = { ...question, text: `${question.text} ${lackOfDart()}.`, answer: (answer) => {
      dartQuestion.value = null;
      if (answer === 'without') goesWithout.value = true;
      resolve(answer);
    } };
  });
}

export const usesDart = (paths: Iterable<string>): boolean => [...paths].some((path) => path.endsWith('.dart'));

/** Lets the editor's own server download it. The server stops when `end` is aborted, or the page is closed. */
export async function downloadDart(onProgress: (bytes: number, all: number) => void, end: AbortSignal): Promise<void> {
  const silent = new Error('The editor’s own server doesn’t answer');
  const response = await fetch(`${folder()}install`, { method: 'POST', signal: end }).catch(() => { throw silent; });
  if (!response.ok || response.body === null) throw new Error(`The editor’s own server refuses the download (${response.status})`);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value = '' } = await reader.read().catch(() => { throw silent; });
    const lines = (rest + value).split('\n');
    rest = done ? '' : lines.pop()!;
    for (const line of lines) {
      if (line === '') continue;
      const said = JSON.parse(line) as readonly [number, number] | 'done' | { readonly error: string };
      if (said === 'done') return void (dartPlace.value = 'here');
      if ('error' in said) throw new Error(said.error);
      onProgress(...said);
    }
    if (done) throw silent;
  }
}
