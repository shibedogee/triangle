/** Files and folders that are dropped onto the list of projects. */
import { chooseFiles, filesOfDrop, importFiles, openIn } from '../files.ts';
import { askForFolder, canOpenFolders, pickFolder } from '../project/store.ts';
import { ask } from '../state.ts';
import { doing } from './actions.ts';

type WithHandle = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };

/** Has to be called right in the event, because what was dropped is gone afterwards. */
export function openDropped(data: DataTransfer): void {
  const items = [...data.items] as WithHandle[];
  const handle = canOpenFolders() && items.length === 1 ? items[0]!.getAsFileSystemHandle?.().catch(() => null) : undefined;
  const files = filesOfDrop(data);
  void doing('Reading the files…', 'Could not open it', async () => {
    const dropped = await handle;
    if (dropped?.kind === 'directory') return openFolderOrCopy(dropped as FileSystemDirectoryHandle, await files);
    const all = await files;
    if (all.length === 1 && all[0]!.name.endsWith('.triangle')) return openFolderOf(all[0]!, dropped ?? null);
    await importFiles(all);
  });
}

/** Browsers only let a page write into a folder after a click. */
async function openFolderOrCopy(folder: FileSystemDirectoryHandle, files: readonly File[]): Promise<void> {
  const answer = await ask({
    title: `Open ${folder.name}?`, text: 'In its folder, the editor changes the files on this computer. A copy is kept in this browser, and the folder stays as it is.',
    buttons: [{ label: 'Open a copy', value: 'copy' }, { label: 'Open the folder', value: 'folder', kind: 'primary', icon: 'open-folder' }],
  });
  if (answer?.button === 'copy') await importFiles(files);
  if (answer?.button !== 'folder') return;
  await askForFolder(folder);
  await openIn(folder);
}

/** A page doesn't get to know the folder of a file, only a dialog of the browser can lead there. */
async function openFolderOf(file: File, handle: FileSystemHandle | null): Promise<void> {
  const answer = await ask({
    title: `Choose the folder of ${file.name}`, text: `The scenes, scripts and images of the project are beside ${file.name}. The browser needs the folder that they are in${canOpenFolders() ? ', and opens the dialog there' : ''}.`,
    buttons: [{ label: 'Choose folder…', value: 'yes', kind: 'primary', icon: 'open-folder' }],
  });
  if (answer === null) return;
  if (canOpenFolders()) return openIn(await pickFolder(handle ?? undefined));
  const files = await chooseFiles({ folder: true });
  if (files.length > 0) await importFiles(files);
}
