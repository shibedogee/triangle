/** Notices when another program has changed files of a project that is in a folder of this computer. */
import { readProject } from 'triangle/files';
import { decode, nameOf, type OpenProject, PROJECT_FILE } from './project/project.ts';
import type { Bytes } from './project/store.ts';
import { lookAtGit } from './git.ts';
import { ask, changedOnDisk, chosenFile, project, reimported, toast } from './state.ts';

/** Newer browsers can tell of changes at once. In the others, coming back to the page is when they are looked for. */
interface Observer { observe(folder: FileSystemDirectoryHandle, options: { readonly recursive: boolean }): Promise<void>; disconnect(): void }
const newObserver = (run: () => void): Observer | null => {
  const { FileSystemObserver: Kind } = window as { FileSystemObserver?: new (run: () => void) => Observer };
  return Kind === undefined ? null : new Kind(run);
};

export function followDisk(open: OpenProject): () => void {
  if (open.info.folder === undefined) return () => {};
  let timer = 0;
  let isLooking = false;
  const look = async (): Promise<void> => {
    if (isLooking || project.peek() !== open) return;
    isLooking = true;
    try {
      await take(open, await open.changesOnDisk());
    } catch (error) {
      // The folder may be gone, or the browser has to be asked again, which the next save does.
      console.warn(error);
    } finally {
      isLooking = false;
    }
    void lookAtGit(open);
  };
  const soon = (): void => { clearTimeout(timer); timer = window.setTimeout(() => void look(), 300); };
  const seen = (): void => { if (document.visibilityState === 'visible') soon(); };
  const observer = newObserver(soon);
  void observer?.observe(open.info.folder, { recursive: true }).catch(console.warn);
  addEventListener('focus', soon);
  document.addEventListener('visibilitychange', seen);
  return () => {
    clearTimeout(timer);
    observer?.disconnect();
    removeEventListener('focus', soon);
    document.removeEventListener('visibilitychange', seen);
  };
}

async function take(open: OpenProject, changes: Map<string, Bytes | null>): Promise<void> {
  const settings = changes.get(PROJECT_FILE);
  if (settings !== undefined && !isReadable(settings)) {
    changes.delete(PROJECT_FILE);
    toast('warn', `${PROJECT_FILE} on the disk can’t be read`, 'The editor goes on with the settings that it has.', { label: 'Write them to the disk', run: () => open.write(PROJECT_FILE, open.text(PROJECT_FILE)!) });
  }
  // What is changed here and not saved is someone's work, so they decide.
  const unsaved = new Set(open.dirty.peek().map(({ path }) => path));
  for (const path of [...changes.keys()].filter((each) => unsaved.has(each))) {
    const isGone = changes.get(path) === null;
    const answer = await ask({
      title: `${nameOf(path)} ${isGone ? 'was deleted' : 'changed'} on disk`, text: `It has changes here that are not saved. ${isGone ? 'Keeping yours writes the file again' : 'Keeping yours replaces what is on the disk'} with the next save.`,
      buttons: [{ label: isGone ? 'Delete it here too' : 'Reload', value: 'disk' }, { label: 'Keep mine', value: 'mine', kind: 'primary' }],
    });
    if (answer?.button !== 'disk') changes.delete(path);
  }
  if (changes.size === 0 || project.peek() !== open) return;
  open.takeFromDisk(changes);
  const now = new Date();
  changedOnDisk.value = new Map([...changedOnDisk.peek(), ...[...changes].filter(([, data]) => data !== null).map(([path]) => [path, now] as const)]);
  if (changes.has(chosenFile.peek() ?? '')) reimported.value = chosenFile.peek();
  // A running game gets the new scripts, as after saving.
  open.asked.value += 1;
  const [first, ...others] = changes;
  const [path, data] = first!;
  if (others.length === 0) toast('info', `${nameOf(path)} ${data === null ? 'was deleted' : 'changed'} on disk`, data === null ? 'It is gone from the project too.' : 'Reimported automatically');
  else toast('info', `${changes.size} files changed on disk`, `Reimported automatically: ${[...changes.keys()].slice(0, 5).map(nameOf).join(', ')}${changes.size > 5 ? ` and ${changes.size - 5} more` : ''}`);
}

function isReadable(data: Bytes | null): boolean {
  try {
    readProject(JSON.parse(decode(data!)), PROJECT_FILE);
    return true;
  } catch {
    return false;
  }
}
