/** The list of projects, what is chosen in it, and what can be done with that. */
import { batch, computed, signal } from '@preact/signals';
import { openProject, storeOf } from '../files.ts';
import { convertFiles } from '../project/convert.ts';
import { formatJson } from '../project/format.ts';
import { decode, encode, PROJECT_FILE } from '../project/project.ts';
import { type Bytes, type Category, folderStore, isMissing, openDatabase, pickFolder, type ProjectInfo } from '../project/store.ts';
import { type Action, ask, attempt, confirm, kept, messageOf, project, SolvableError, toast } from '../state.ts';
import { categoriesOf, commonName, isDeleted, isOver, KEPT_DAYS, listed, numbered, type Sort } from './list.ts';
import { pictureOf } from './pictures.ts';

/** How many projects the first page shows. */
export const FEW = 8;

/** All of them, also those that are deleted. Null until they are read. */
const all = signal<readonly ProjectInfo[] | null>(null);
/** Whether projects are still there after the page is closed. */
export const lasts = signal(true);
/** What is being done right now, in words. */
export const busy = signal<string | null>(null);

export const place = signal<'home' | 'all' | 'deleted'>('home');
export const search = signal('');
export const sort = kept<Sort>('projectSort', 'opened');
export const selected = signal<ReadonlySet<string>>(new Set());
const wanted = signal<string | null>(null);

export const living = computed(() => all.value && all.value.filter((info) => !isDeleted(info)));
export const deleted = computed(() => (all.value ?? []).filter(isDeleted).sort((a, b) => b.deleted! - a.deleted!));
export const categories = computed(() => categoriesOf(living.value ?? []));
/** The category that is shown alone, '' for projects without one, or null for all. */
export const filter = computed(() => (wanted.value !== null && categories.value.length > 0 && (wanted.value === '' || categories.value.some(({ name }) => name === wanted.value)) ? wanted.value : null));
/** What fits, of which the first page shows only some. */
export const found = computed(() => {
  if (place.value === 'deleted') return deleted.value;
  const isHome = place.value === 'home';
  return listed(living.value ?? [], { text: search.value, category: filter.value, sort: isHome ? 'opened' : sort.value });
});
export const shown = computed(() => (place.value === 'home' && search.value === '' ? found.value.slice(0, FEW) : found.value));
/** Only what is seen, so that nothing happens to others. */
export const chosen = computed(() => shown.value.filter(({ id }) => selected.value.has(id)));

export const showCategory = (name: string | null): void => void (wanted.value = name);

export function go(to: typeof place.value): void {
  batch(() => {
    place.value = to;
    search.value = '';
    selected.value = new Set();
  });
}

/** Does one thing at a time, and says what. */
export async function doing(what: string, problem: string, run: () => Promise<unknown>, ...others: readonly Action[]): Promise<void> {
  if (busy.peek() !== null) return;
  busy.value = what;
  await attempt(problem, run, ...others);
  busy.value = null;
}

export async function refresh(): Promise<void> {
  const database = await openDatabase();
  const now = await database.projects();
  const over = now.filter((info) => isOver(info));
  for (const { id } of over) await database.removeProject(id);
  batch(() => {
    lasts.value = database.lasts;
    all.value = over.length === 0 ? now : now.filter((info) => !over.includes(info));
  });
}

async function change(infos: readonly ProjectInfo[], next: (info: ProjectInfo) => ProjectInfo): Promise<void> {
  await (await openDatabase()).changeProjects(infos.map(({ id }) => id), next);
  await refresh();
}

// Folders that aren't where they were

export const missing = signal<ReadonlySet<string>>(new Set());

const setMissing = (id: string, isGone: boolean): void => {
  if (missing.peek().has(id) === isGone) return;
  const next = new Set(missing.peek());
  if (isGone) next.add(id); else next.delete(id);
  missing.value = next;
};

/** Looks where the browser lets it. Other folders show it when they are opened. */
export async function findMissing(infos: readonly ProjectInfo[]): Promise<void> {
  for (const { id, folder } of infos) {
    const isGone = folder && (await isMissing(folder).catch(() => null));
    if (typeof isGone === 'boolean') setMissing(id, isGone);
  }
}

export async function openListed(info: ProjectInfo): Promise<void> {
  try {
    await openProject(info);
  } catch (error) {
    if (info.folder === undefined || (await isMissing(info.folder).catch(() => null)) !== true) throw error;
    setMissing(info.id, true);
    throw new SolvableError(`The folder ${info.folder.name} is not where it was`, { label: 'Locate…', run: () => locate(info) }, { label: 'Remove from list', run: () => remove([info]) });
  }
}

/** Gives a project the folder that it was moved to. */
export async function locate(info: ProjectInfo): Promise<void> {
  const folder = await pickFolder();
  if ((await (await folderStore(folder)).read(PROJECT_FILE)) === null) throw new SolvableError(`${folder.name} has no ${PROJECT_FILE}, so it is no Triangle project`, { label: 'Choose another folder…', run: () => locate(info) });
  await change([info], (now) => ({ ...now, folder }));
  setMissing(info.id, false);
  toast('good', `Found ${info.name}`, `It is in the folder ${folder.name}.`);
}

const countOf = (infos: readonly ProjectInfo[]): string => (infos.length === 1 ? infos[0]!.name : `${infos.length} projects`);

// Pictures

/** Projects whose picture could not be made. They get one when they are opened. */
const tried = new Set<string>();
let isFilling = false;

/** Makes the pictures that are missing, one after the other, of what is shown. */
export async function fillPictures(): Promise<void> {
  if (isFilling) return;
  isFilling = true;
  const database = await openDatabase();
  while (project.peek() === null && busy.peek() === null) {
    // A folder on the disk can only be read after the browser has asked.
    const info = shown.peek().find(({ id, picture, ownPicture, kind }) => picture === undefined && ownPicture === undefined && kind === 'browser' && !tried.has(id));
    if (info === undefined) break;
    tried.add(info.id);
    try {
      const files = await database.files(info.id).readAll();
      const picture = await pictureOf(new Map([...files, ...convertFiles(files).changed]));
      if (picture === null) continue;
      await database.changeProjects([info.id], (now) => ({ picture, ...now }));
      all.value = (all.peek() ?? []).map((each) => (each.id === info.id ? { picture, ...each } : each));
    } catch (error) {
      console.info(`No picture of ${info.name}:`, messageOf(error));
    }
  }
  isFilling = false;
}

export const setPicture = (info: ProjectInfo, address: string): Promise<void> => change([info], (now) => ({ ...now, ownPicture: address }));
export const useAutomaticPicture = (info: ProjectInfo): Promise<void> => change([info], ({ ownPicture: _own, ...now }) => now);

// Names

/** The project file with another name. */
export const withName = (data: Bytes, name: string): Bytes => encode(formatJson({ ...(JSON.parse(decode(data)) as object), name }));

/** Those that are open in a window hold a lock. See autosave.ts. */
async function openIds(): Promise<ReadonlySet<string>> {
  const { held = [] } = (await navigator.locks?.query().catch(() => null)) ?? {};
  return new Set(held.map(({ name = '' }) => name.replace(/^triangle /, '')));
}

async function giveNames(infos: readonly ProjectInfo[], names: readonly string[]): Promise<ProjectInfo[]> {
  const database = await openDatabase();
  const open = await openIds();
  const done: ProjectInfo[] = [];
  const failed: { readonly info: ProjectInfo; readonly name: string; readonly why: string }[] = [];
  for (const [index, info] of infos.entries()) {
    const name = names[index]!;
    try {
      // Its settings are open there, and would bring the old name back.
      if (open.has(info.id)) throw new Error('it is open in another window');
      const store = await storeOf(info);
      const data = await store.read(PROJECT_FILE);
      if (data === null) throw new Error(`it has no ${PROJECT_FILE}`);
      await store.writeAll(new Map([[PROJECT_FILE, withName(data, name)]]));
      await database.changeProjects([info.id], (now) => ({ ...now, name }));
      done.push(info);
    } catch (error) {
      failed.push({ info, name, why: `${info.name}: ${messageOf(error)}` });
    }
  }
  await refresh();
  if (failed.length > 0) toast('bad', failed.length === 1 ? 'A project could not be renamed' : `${failed.length} projects could not be renamed`, failed.map(({ why }) => why).join('\n'), {
    label: 'Try again', run: () => doing('Renaming…', 'Could not rename', () => giveNames(failed.map(({ info }) => info), failed.map(({ name }) => name))),
  });
  return done;
}

export async function rename(infos: readonly ProjectInfo[]): Promise<void> {
  const { length } = infos;
  const check = (text: string): string | null => (text.trim() === '' ? 'It needs a name' : null);
  const answer = await ask({
    title: `Rename ${countOf(infos)}`,
    input: {
      label: length === 1 ? 'Name' : 'Name, with # for the number', value: length === 1 ? infos[0]!.name : commonName(infos.map(({ name }) => name)), check,
      ...(length > 1 && { about: (text: string) => { const names = numbered(text, length); return names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} … ${names.at(-1)}`; } }),
    },
    buttons: [{ label: 'Rename', value: 'yes', kind: 'primary' }],
  });
  if (answer === null) return;
  await doing('Renaming…', 'Could not rename', async () => {
    const done = await giveNames(infos, numbered(answer.value, length));
    if (length === 1 || done.length === 0) return;
    toast('good', `Renamed ${countOf(done)}`, undefined, { label: 'Undo', run: () => void doing('Renaming…', 'Could not rename', () => giveNames(done, done.map(({ name }) => name))) });
  });
}

// Categories

export const categorize = (infos: readonly ProjectInfo[], category: Category | null): Promise<void> => change(infos, ({ category: _old, ...now }) => ({ ...now, ...(category && { category }) }));

/** Changes a category in all projects that have it, or takes it away. */
export async function changeCategory(name: string, category: Category | null): Promise<void> {
  // Deleted projects can come back, and then have it too.
  await categorize((all.peek() ?? []).filter((info) => info.category?.name === name), category);
  if (wanted.peek() === name) wanted.value = category?.name ?? null;
}

// Deleting

export async function remove(infos: readonly ProjectInfo[]): Promise<void> {
  const folders = infos.filter(({ kind }) => kind === 'folder').length;
  const { length } = infos;
  const isFolder = folders === length;
  const files = folders === 0 ? '' : isFolder ? ` The files stay in ${length === 1 ? 'the folder' : 'their folders'}.` : ` The files of ${folders === 1 ? 'the one that is in a folder' : `the ${folders} that are in folders`} on this computer stay there.`;
  if (!(await confirm(
    isFolder ? `Take ${countOf(infos)} off the list?` : `Delete ${countOf(infos)}?`, `You can restore ${length === 1 ? 'it' : 'them'} for ${KEPT_DAYS} days, under “Recently deleted”.${files}`,
    isFolder ? 'Take off' : length === 1 ? 'Delete project' : `Delete ${length} projects`, !isFolder,
  ))) return;
  const time = Date.now();
  await change(infos, (now) => ({ ...now, deleted: time }));
  selected.value = new Set();
  toast('good', isFolder ? `Took ${countOf(infos)} off the list` : `Deleted ${countOf(infos)}`, undefined, { label: 'Undo', run: () => void attempt('Could not restore', () => restore(infos)) });
}

export const restore = (infos: readonly ProjectInfo[]): Promise<void> => change(infos, ({ deleted: _deleted, ...now }) => now);

export async function erase(infos: readonly ProjectInfo[]): Promise<void> {
  const isFolder = infos.every(({ kind }) => kind === 'folder');
  const text = isFolder ? 'Their files stay in their folders, which you can open again.' : 'All files that are kept in this browser are gone afterwards. This can’t be undone.';
  if (!(await confirm(`Delete ${countOf(infos)} for good?`, text, 'Delete for good', true))) return;
  const database = await openDatabase();
  for (const { id } of infos) await database.removeProject(id);
  await refresh();
}
