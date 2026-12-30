/** Where an export goes to: a file or a folder that someone has picked, or the browser's downloads. */
import { signal } from '@preact/signals';
import { download } from '../files.ts';
import type { Bytes } from '../project/store.ts';
import { askForFolder, canOpenFolders, pickFolder } from '../project/store.ts';
import { beforeClose } from '../state.ts';
import type { Make } from '@triangle/export';

type PickFile = (options: { readonly id?: string; readonly suggestedName: string; readonly startIn?: string; readonly types: readonly object[] }) => Promise<FileSystemFileHandle>;
const filePicker = (): PickFile | undefined => (window as { showSaveFilePicker?: PickFile }).showSaveFilePicker;

/** Firefox and Safari put every file into their downloads. */
export const canBrowse = (make: Make): boolean => canOpenFolders() && (make === 'folder' || filePicker() !== undefined);

/** Browsers only let the page write where someone has pointed to, and forget that with the page. By preset. */
interface Picked { readonly preset: string; readonly make: Make; readonly name: string; readonly handle: FileSystemFileHandle | FileSystemDirectoryHandle }
const all = signal<readonly Picked[]>([]);
beforeClose.push(() => { all.value = []; });

/** What was picked for this preset, if it still has the same name. For a folder, that is the one around the game. */
export const pickedFor = (preset: string, make: Make, name: string): Picked | null =>
  all.value.find((each) => each.preset === preset && each.make === make && (make === 'folder' || each.name === name)) ?? null;

const TYPES: Readonly<Record<Exclude<Make, 'folder'>, object>> = {
  html: { description: 'Web page', accept: { 'text/html': ['.html'] } },
  zip: { description: 'Zip', accept: { 'application/zip': ['.zip'] } },
  program: { description: 'Program', accept: { 'application/octet-stream': ['.exe'] } },
};

/** Lets someone choose, and gives the name of the file or the folder. */
export async function browse(preset: string, make: Make, name: string): Promise<string> {
  const handle = make === 'folder' ? await pickFolder() : await filePicker()!.call(window, { id: 'triangle-export', suggestedName: name, startIn: 'downloads', types: make === 'program' && !name.endsWith('.exe') ? [] : [TYPES[make]] });
  all.value = [...all.peek().filter((each) => each.preset !== preset || each.make !== make), { preset, make, name: handle.name, handle }];
  return handle.name;
}

async function writeFile(handle: FileSystemFileHandle, data: Bytes): Promise<void> {
  const writer = await handle.createWritable();
  await writer.write(data);
  await writer.close();
}

/** Asks for what the browser wants to know, which only works right after a click. */
export async function prepare(preset: string, make: Make, name: string): Promise<void> {
  if (make === 'folder' && pickedFor(preset, make, name) === null) await browse(preset, make, name);
  const picked = pickedFor(preset, make, name);
  if (picked !== null) await askForFolder(picked.handle as FileSystemDirectoryHandle);
}

/** Writes all files into a folder of their own, also over an earlier export, which has all of `marks`. */
export async function writeFolder(preset: string, name: string, files: ReadonlyMap<string, Bytes>, marks: readonly string[]): Promise<string> {
  const around = pickedFor(preset, 'folder', name)!.handle as FileSystemDirectoryHandle;
  const folder = await around.getDirectoryHandle(name, { create: true });
  const names: string[] = [];
  for await (const each of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(each);
  if (names.length > 0 && !marks.every((each) => names.includes(each))) throw new Error(`The folder ${name} in ${around.name} has files in it that are no earlier export. Choose another name under “File”, or another folder with “Browse…”`);
  for (const [path, data] of files) {
    const parts = path.split('/');
    let at = folder;
    for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part, { create: true });
    await writeFile(await at.getFileHandle(parts.at(-1)!, { create: true }), data);
    // Web servers would go on sending the copies of an earlier export, and browsers would go on using its map.
    const others = /\.(br|gz|map)$/.test(path) ? [] : ['br', 'gz', 'map'];
    for (const ending of others) if (!files.has(`${path}.${ending}`)) await at.removeEntry(`${parts.at(-1)!}.${ending}`).catch(() => {});
  }
  return `${around.name}/${name}`;
}

/** Null if the file has gone to the browser's downloads. */
export async function writeOne(preset: string, make: Exclude<Make, 'folder'>, name: string, data: Bytes): Promise<string | null> {
  const picked = pickedFor(preset, make, name);
  if (picked === null) {
    download(name, data, { html: 'text/html', zip: 'application/zip', program: 'application/octet-stream' }[make]);
    return null;
  }
  await writeFile(picked.handle as FileSystemFileHandle, data);
  return picked.name;
}
