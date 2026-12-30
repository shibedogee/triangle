/**
 * The folders of a project. They are only in the paths of its files, so one is there as long as a file is in it. Each is
 * written with a slash at its end, as in `sounds/music/`, and the top is empty text.
 */
import { kindOf } from 'triangle/files';
import { shaderOf } from '../shader/by-hand.ts';
import { folderOf, nameOf, PROJECT_FILE } from './project.ts';

export interface Folder {
  readonly path: string;
  /** How many files are in it and in the folders below it. */
  readonly count: number;
}

export const isFolder = (path: string): boolean => path === '' || path.endsWith('/');
export const parentOf = (folder: string): string => folderOf(folder.slice(0, -1));
/** `music` for `sounds/music/`. */
export const folderName = (folder: string): string => nameOf(folder.slice(0, -1));
/** As it is shown and typed, without the slash. */
export const folderPath = (folder: string): string => folder.slice(0, -1);

/** What is right in a folder. `empty` are folders that nothing is in yet. */
export function insideOf(folder: string, paths: readonly string[], empty: readonly string[] = []): { readonly folders: readonly Folder[]; readonly files: readonly string[] } {
  const counts = new Map<string, number>();
  const files: string[] = [];
  for (const path of [...paths, ...empty]) {
    if (!path.startsWith(folder) || path === folder) continue;
    const end = path.indexOf('/', folder.length);
    if (end < 0) files.push(path);
    else counts.set(path.slice(0, end + 1), (counts.get(path.slice(0, end + 1)) ?? 0) + (isFolder(path) ? 0 : 1));
  }
  return { folders: [...counts].map(([path, count]) => ({ path, count })).sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true })), files };
}

/** The folder itself, or the first one above it that is still there. */
export function nearestFolder(folder: string, paths: readonly string[], empty: readonly string[] = []): string {
  let near = folder;
  while (near !== '' && ![...paths, ...empty].some((path) => path.startsWith(near))) near = parentOf(near);
  return near;
}

/** All folders on the way to one, from the top on. */
export const stepsTo = (folder: string): string[] => ['', ...[...folder.matchAll(/\//g)].map(({ index }) => folder.slice(0, index + 1))];

/** The new paths if a file or a folder is put into another folder, or null if it can't go there or is there already. */
export function movedWith(path: string, folder: string, paths: readonly string[]): Map<string, string> | null {
  if (path === PROJECT_FILE || path === '') return null;
  if (isFolder(path)) {
    if (folder.startsWith(path) || parentOf(path) === folder) return null;
    return renamedFolder(path, `${folder}${folderName(path)}/`, paths);
  }
  if (folderOf(path) === folder) return null;
  const own = ownerOf(path, paths);
  return new Map([[own, folder + nameOf(own)]]);
}

export const renamedFolder = (from: string, to: string, paths: readonly string[]): Map<string, string> =>
  new Map(paths.filter((path) => path.startsWith(from)).map((path) => [path, to + path.slice(from.length)]));

/** The file that this one belongs to, and without which nobody finds it: the image of a sheet, or the shader of what was written for it. */
function ownerOf(path: string, paths: readonly string[]): string {
  const base = path.replace(/\.[^.]+$/, '.');
  const owner = kindOf(path) === 'sheet' ? paths.find((each) => each.startsWith(base) && !each.includes('/', base.length) && kindOf(each) === 'texture' && each.replace(/\.[^.]+$/, '.') === base) : shaderOf(path);
  return owner !== undefined && paths.includes(owner) ? owner : path;
}

/** Whether folders can be called that on every computer. `music/live` is one in another. */
export const isFolderName = (name: string): boolean => name.trim() !== '' && !/^\/|\/$|\/\/|(^|\/)\s*\.|[\\:*?"<>|]/.test(name.trim());

/** The deepest folder that has all of these files. */
export function commonFolder(paths: readonly string[]): string {
  let folder = folderOf(paths[0] ?? '');
  while (!paths.every((path) => path.startsWith(folder))) folder = parentOf(folder);
  return folder;
}

/** The same moves, with a number after the names that are taken. */
export function withFreeNames(moves: ReadonlyMap<string, string>, isTaken: (path: string) => boolean): Map<string, string> {
  const free = new Map([...moves].filter(([, to]) => !isTaken(to)));
  const used = new Set(free.values());
  for (const [from, to] of moves) {
    if (free.has(from)) continue;
    const [, base, ending] = /^(.*?)(\.[^./]+)?$/.exec(to)!;
    let next = to;
    for (let number = 2; isTaken(next) || used.has(next); number++) next = `${base}_${number}${ending ?? ''}`;
    used.add(next);
    free.set(from, next);
  }
  return free;
}
