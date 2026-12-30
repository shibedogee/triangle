/** The changes of the open project's settings, from the first one until they are saved. */
import { batch, computed, signal } from '@preact/signals';
import { opensGame, showsFolder } from '../exporting/run.ts';
import { hotReload } from '../play/play.ts';
import { withLayers } from '../project/nodes.ts';
import { Draft, type EditorWishes, type Settings, valueAt, withValue } from '../project/draft.ts';
import { rendererOf } from '../project/graphics.ts';
import { nameOf, PROJECT_FILE } from '../project/project.ts';
import { askForFolder } from '../project/store.ts';
import { formatOnSave } from '../scripts/actions.ts';
import { buildOnSave } from '../scripts/build.ts';
import { switchGraphics } from '../shader/switching.ts';
import { ask, attempt, backToTab, dropToast, editEverywhere, mayClose, project, toast, toasts, workspace } from '../state.ts';

const WISHES = { formats: formatOnSave, builds: buildOnSave, reloads: hotReload, opensGame, showsFolder } as const;

const saved = computed((): Settings => ({
  project: project.value?.settings.value.value ?? { format: 1, name: '', startScene: '' },
  editor: Object.fromEntries(Object.entries(WISHES).map(([name, { value }]) => [name, value])) as unknown as EditorWishes,
}));

export const draft = new Draft(saved);
project.subscribe(() => draft.drop());

export const isSaving = signal(false);

/** What was changed, in words. */
export const changesInWords = computed((): string => {
  const names = draft.changed.value.map(({ label }) => label);
  return `${names.length} unsaved change${names.length === 1 ? '' : 's'}: ${names.join(', ')}`;
});

/** False if someone has thought better of it. */
export async function saveSettings(): Promise<boolean> {
  const open = project.peek();
  if (open === null || isSaving.peek()) return false;
  if (draft.changed.peek().length === 0) return true;
  isSaving.value = true;
  try {
    // Right after the click, since browsers only ask then.
    if (open.info.folder !== undefined) await askForFolder(open.info.folder);
    // It asks first where shaders that are written by hand can't come along.
    if (!(await switchGraphics(open, rendererOf(draft.now.peek().project)))) return false;
    const names = draft.layerNames();
    const next = draft.now.peek();
    let moved: string[] = [];
    batch(() => {
      // A game doesn't start with nodes on a layer that isn't there.
      moved = editEverywhere('Change the settings', (def) => withLayers(def, names), () => open.history.change(open.settings, 'Change the settings', next.project));
      for (const [name, wish] of Object.entries(WISHES)) wish.value = next.editor[name as keyof EditorWishes];
      draft.drop();
    });
    const gone = [...names].filter(([, name]) => name === undefined).map(([name]) => name);
    if (gone.length > 0 && moved.length > 0) {
      toast('info', `The nodes on ${gone.join(' and ')} are on the layer of their parents now`, `Changed in ${moved.map(nameOf).join(', ')}.`, { label: 'Undo', run: () => { open.history.undo(); } });
    }
    await open.save([PROJECT_FILE, ...moved]);
    toast('good', 'Saved the settings', 'Just now');
    return true;
  } finally {
    isSaving.value = false;
  }
}

export function cancelSettings(): void {
  draft.drop();
  backToTab();
}

/** Whoever leaves with changes is told that they don't hold yet, with a way to save them from there. */
let told: number | null = null;
let last = workspace.peek();
workspace.subscribe((now) => {
  const before = last;
  last = now;
  if (told !== null) dropToast(told);
  told = null;
  if (before !== 'Settings' || now === 'Settings' || draft.changed.peek().length === 0) return;
  toast('info', 'The settings are not saved yet', changesInWords.peek(), { label: 'Save settings', run: () => attempt('Could not save the settings', saveSettings) }, { label: 'Drop the changes', run: () => draft.drop() });
  told = toasts.peek()[0]!.id;
});

mayClose.push(async () => {
  if (draft.changed.peek().length === 0) return true;
  const answer = await ask({ title: 'Save the settings?', text: `There ${draft.changed.peek().length === 1 ? 'is' : 'are'} ${changesInWords.peek()}.`, buttons: [{ label: 'Don’t save', value: 'drop' }, { label: 'Save', value: 'save', kind: 'primary', icon: 'save' }] });
  if (answer?.button === 'drop') draft.drop();
  return answer !== null && (answer.button === 'drop' || (await saveSettings()));
});
addEventListener('beforeunload', (event) => { if (draft.changed.peek().length > 0) event.preventDefault(); });

/** For fields: what a setting is now, and a way to change it. */
export const settingAt = <T,>(path: string): T | undefined => valueAt(draft.now.value, path) as T | undefined;
export const change = (path: string, value: unknown, key: string | null = null): void => draft.set(path, value, key);
/** Several settings that go together, as one step of undo. */
export function changeAll(label: string, values: Readonly<Record<string, unknown>>, key: string | null = null): void {
  draft.change(label, Object.entries(values).reduce((all, [path, value]) => withValue(all, path, value), draft.now.peek()), key);
}
