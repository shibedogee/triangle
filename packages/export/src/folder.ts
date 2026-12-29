/** Files on the disk, for Node. */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { FileSource } from './project.ts';

/** Reads a folder. `skip` says which folders inside it are not even looked at. */
export function openFolder(folder: string, skip: (name: string) => boolean = () => false): FileSource {
  const list = async (inside: string): Promise<string[]> => {
    const entries = await readdir(inside, { withFileTypes: true });
    const paths = entries.map((entry) => {
      const path = join(inside, entry.name);
      if (entry.isDirectory()) return skip(entry.name) ? [] : list(path);
      return [relative(folder, path).split(sep).join('/')];
    });
    return (await Promise.all(paths)).flat().sort();
  };
  return {
    list: () => list(folder),
    read: async (path) => {
      try {
        return new Uint8Array(await readFile(join(folder, path)));
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') return null;
        throw error;
      }
    },
  };
}
