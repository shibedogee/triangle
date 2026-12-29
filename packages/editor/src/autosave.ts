/** Saves changes by themselves, so that a page that is closed or loaded again loses nothing. */
import { computed, effect, signal } from '@preact/signals';
import type { OpenProject } from './project/project.ts';
import { kept, messageOf, project, toast } from './state.ts';

export const autosave = kept('autosave', true);
/** A second window with the same project has files that get old, so there only Ctrl+S saves. */
const isSecond = signal(false);
/** Why the last try failed. */
export const saveProblem = signal<string | null>(null);
/** Whether changes in the open project are saved without asking. */
export const savesItself = computed(() => project.value !== null && autosave.value && !isSecond.value);

/** Milliseconds without a change before it saves, and the longest that it waits while changes go on. */
const PAUSE = 700;
const LONGEST = 5000;

export function followSaving(open: OpenProject): () => void {
  let timer = 0;
  let since: number | null = null;
  const save = async (): Promise<void> => {
    clearTimeout(timer);
    since = null;
    if (!savesItself.peek() || open.dirty.peek().length === 0) return;
    try {
      await open.save();
      saveProblem.value = null;
    } catch (error) {
      // Said once. It tries again after the next change.
      if (saveProblem.peek() === null) toast('bad', 'The changes could not be saved', messageOf(error));
      saveProblem.value = messageOf(error);
    }
  };
  const later = (): void => {
    since ??= Date.now();
    clearTimeout(timer);
    timer = window.setTimeout(() => void save(), Math.max(Math.min(PAUSE, since + LONGEST - Date.now()), 0));
  };
  const saveNow = (): void => void save();
  const saveHidden = (): void => { if (document.visibilityState === 'hidden') void save(); };
  const leaving = (event: BeforeUnloadEvent): void => {
    void save();
    // The browser finishes what it writes into its own store. Files on the disk take longer, so it asks.
    if (open.dirty.peek().length > 0 && !(savesItself.peek() && open.info.kind === 'browser' && saveProblem.peek() === null)) event.preventDefault();
  };
  const ends = [
    open.onChange(later),
    effect(() => { if (savesItself.value) later(); }),
    claim(open),
  ];
  addEventListener('beforeunload', leaving);
  addEventListener('pagehide', saveNow);
  document.addEventListener('visibilitychange', saveHidden);
  return () => {
    clearTimeout(timer);
    for (const end of ends) end();
    removeEventListener('beforeunload', leaving);
    removeEventListener('pagehide', saveNow);
    document.removeEventListener('visibilitychange', saveHidden);
    saveProblem.value = null;
  };
}

/** Holds the project for this window as long as it is open here. */
function claim(open: OpenProject): () => void {
  let release = (): void => {};
  const isOver = new Promise<void>((resolve) => { release = resolve; });
  isSecond.value = false;
  // Not every page may use locks. Then nobody can tell, and each window saves.
  void navigator.locks?.request(`triangle ${open.info.id}`, { ifAvailable: true }, (lock) => {
    if (lock !== null) return isOver;
    if (project.peek() !== open) return undefined;
    isSecond.value = true;
    toast('info', 'This project is open in another window', 'Here, changes are only saved when you press Ctrl+S, so that the two don’t overwrite each other.');
    return undefined;
  }).catch(console.warn);
  return release;
}
