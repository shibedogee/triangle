/** Takes in files of other programs: they become files of the project, which games can read. */
import type { Imported } from '@triangle/importers';
import { addFiles, bytesOf, FOLDERS } from './files.ts';
import { formatJson } from './project/format.ts';
import { nameOf } from './project/project.ts';
import { attempt, chosenFile, confirm, messageOf, project, toast } from './state.ts';

const isAseprite = (path: string): boolean => /\.(aseprite|ase)$/i.test(path);
/** Whether a file has to be imported, because games can't read it. */
export const isForeign = isAseprite;

const baseOf = (name: string): string => nameOf(name).replace(/\.[^.]+$/, '').replace(/[\\:*?"<>|#%]/g, '_');

/** Writes what an importer made. */
async function take({ files, main, notes }: Imported, from: string): Promise<string> {
  await project.peek()!.writeAll(new Map([...files].map(([path, data]) => [path, data instanceof Uint8Array ? data : formatJson(data)])));
  chosenFile.value = main;
  toast(notes.length > 0 ? 'warn' : 'good', `Imported ${from}`, [`Made ${[...files.keys()].map(nameOf).join(', ')}`, ...notes].join('\n'));
  return main;
}

async function addAseprite(file: File, folder: string | undefined): Promise<string | null> {
  const open = project.peek()!;
  const path = `${folder ?? FOLDERS.texture}${baseOf(file.name)}`;
  if (open.has(`${path}.png`) && !(await confirm(`Import ${file.name} again?`, `Its picture, its parts and its animations replace those in ${path}.png and ${nameOf(path)}.sheet. Events, and animations that you made here, stay.`, 'Import'))) return null;
  // It is only needed by those who import something.
  const { importAseprite } = await import('@triangle/importers');
  try {
    return await take(await importAseprite(await bytesOf(file), { path, tiles: folder ?? FOLDERS.json!, read: (each) => open.bytes(each) }), file.name);
  } catch (error) {
    throw new Error(`${file.name}: ${messageOf(error)}`, { cause: error });
  }
}

/** Imports files of other programs, and adds the others as they are. */
export async function importForeign(files: readonly File[], folder?: string): Promise<string[]> {
  const added = await addFiles(files.filter(({ name }) => !isForeign(name)), folder);
  for (const file of files.filter(({ name }) => isAseprite(name))) {
    // One that fails doesn't stop the others.
    const path = await attempt('Could not import the file', () => addAseprite(file, folder));
    if (path != null) added.push(path);
  }
  return added;
}
