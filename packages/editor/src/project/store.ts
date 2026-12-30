/** Where projects are kept: in this browser, or in a folder on the disk where the browser can write to one. */

export type Bytes = Uint8Array<ArrayBuffer>;

/** What projects are sorted into. It is there as long as a project has it. */
export interface Category {
  readonly name: string;
  /** As in `#FFB224`. */
  readonly color: string;
}

export interface ProjectInfo {
  readonly id: string;
  readonly name: string;
  /** `folder` is one on the disk, which only some browsers can open. */
  readonly kind: 'browser' | 'folder';
  /** When it was opened or changed last, in milliseconds since 1970. */
  readonly opened: number;
  readonly renderer: string;
  /** A small picture of the first scene, as a `data:` address. The editor makes it. */
  readonly picture?: string;
  /** Someone's own picture, which is shown in place of the other. */
  readonly ownPicture?: string;
  readonly category?: Category;
  /** When it was deleted, in milliseconds since 1970. It can be restored for some time. */
  readonly deleted?: number;
  readonly folder?: FileSystemDirectoryHandle;
  /** How many files git listed as changed when the project was open last. */
  readonly uncommitted?: number;
  /** The state from before the editor has converted the project, which is kept beside it. */
  readonly isOld?: boolean;
}

/** The files of one project. */
export interface FileStore {
  readAll(): Promise<Map<string, Bytes>>;
  read(path: string): Promise<Bytes | null>;
  /** In the browser, either all of them are written or none. */
  writeAll(files: ReadonlyMap<string, Bytes>): Promise<void>;
  remove(path: string): Promise<void>;
  /** For files that other programs can change too: those that have since they were read or written here, or null for one that is gone. */
  changes?(): Promise<Map<string, Bytes | null>>;
}

/** What is never read from a folder, because it isn't part of the game. */
const SKIPPED = /(^|\/)(\.git|node_modules|dist|build|\.DS_Store)(\/|$)/;

export const isSkipped = (path: string): boolean => SKIPPED.test(path);

interface Database {
  projects(): Promise<ProjectInfo[]>;
  putProject(info: ProjectInfo): Promise<void>;
  /** Changes what is known of some projects, all of them or none. Those that aren't there any more are left out. */
  changeProjects(ids: readonly string[], change: (info: ProjectInfo) => ProjectInfo): Promise<void>;
  /** Also takes away its files. */
  removeProject(id: string): Promise<void>;
  files(id: string): FileStore;
  /** Whether projects are still there after the page is closed. */
  readonly lasts: boolean;
}

const promised = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const finished = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });

class BrowserDatabase implements Database {
  readonly lasts = true;
  readonly #db: IDBDatabase;

  constructor(db: IDBDatabase) {
    this.#db = db;
  }

  projects(): Promise<ProjectInfo[]> {
    return promised(this.#db.transaction('projects').objectStore('projects').getAll());
  }

  putProject(info: ProjectInfo): Promise<void> {
    const change = this.#db.transaction('projects', 'readwrite');
    change.objectStore('projects').put(info);
    return finished(change);
  }

  changeProjects(ids: readonly string[], change: (info: ProjectInfo) => ProjectInfo): Promise<void> {
    const transaction = this.#db.transaction('projects', 'readwrite');
    const projects = transaction.objectStore('projects');
    // Reading and writing are one step, so that another window can't change it in between.
    for (const id of ids) {
      const request: IDBRequest<ProjectInfo | undefined> = projects.get(id);
      request.onsuccess = () => { if (request.result !== undefined) projects.put(change(request.result)); };
    }
    return finished(transaction);
  }

  removeProject(id: string): Promise<void> {
    const change = this.#db.transaction(['projects', 'files'], 'readwrite');
    change.objectStore('projects').delete(id);
    change.objectStore('files').delete(IDBKeyRange.bound([id], [id, []]));
    return finished(change);
  }

  files(id: string): FileStore {
    const db = this.#db;
    const change = (run: (files: IDBObjectStore) => void): Promise<void> => {
      const transaction = db.transaction('files', 'readwrite');
      run(transaction.objectStore('files'));
      const end = finished(transaction);
      // Otherwise the browser waits for more, and a page that is closing doesn't live that long.
      transaction.commit();
      return end;
    };
    return {
      async readAll() {
        const files = db.transaction('files').objectStore('files');
        const range = IDBKeyRange.bound([id], [id, []]);
        const [keys, values] = await Promise.all([promised(files.getAllKeys(range)), promised(files.getAll(range))]);
        return new Map(keys.map((key, index) => [(key as [string, string])[1], values[index] as Bytes]));
      },
      read: async (path) => (await promised<Bytes | undefined>(db.transaction('files').objectStore('files').get([id, path]))) ?? null,
      writeAll: (all) => change((files) => { for (const [path, data] of all) files.put(data, [id, path]); }),
      remove: (path) => change((files) => files.delete([id, path])),
    };
  }
}

/** For a browser that keeps nothing, such as in some private windows. */
class MemoryDatabase implements Database {
  readonly lasts = false;
  readonly #projects = new Map<string, ProjectInfo>();
  readonly #files = new Map<string, Map<string, Bytes>>();

  projects = async (): Promise<ProjectInfo[]> => [...this.#projects.values()];
  putProject = async (info: ProjectInfo): Promise<void> => void this.#projects.set(info.id, info);
  changeProjects = async (ids: readonly string[], change: (info: ProjectInfo) => ProjectInfo): Promise<void> => {
    for (const id of ids) {
      const info = this.#projects.get(id);
      if (info !== undefined) this.#projects.set(id, change(info));
    }
  };
  removeProject = async (id: string): Promise<void> => {
    this.#projects.delete(id);
    this.#files.delete(id);
  };

  files(id: string): FileStore {
    const files = this.#files.get(id) ?? new Map<string, Bytes>();
    this.#files.set(id, files);
    return {
      readAll: async () => new Map(files),
      read: async (path) => files.get(path) ?? null,
      writeAll: async (all) => { for (const [path, data] of all) files.set(path, data); },
      remove: async (path) => void files.delete(path),
    };
  }
}

async function open(): Promise<Database> {
  try {
    const request = indexedDB.open('triangle-editor', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('projects', { keyPath: 'id' });
      request.result.createObjectStore('files');
    };
    return new BrowserDatabase(await promised(request));
  } catch (error) {
    console.warn('This browser keeps no projects:', error);
    return new MemoryDatabase();
  }
}

let database: Promise<Database> | null = null;
export const openDatabase = (): Promise<Database> => (database ??= open());

// Folders on the disk

type Mode = 'read' | 'readwrite';
type Picker = (options: { mode: Mode; startIn?: FileSystemHandle; id?: string }) => Promise<FileSystemDirectoryHandle>;
const picker = (): Picker | undefined => (window as { showDirectoryPicker?: Picker }).showDirectoryPicker;

/** Firefox and Safari can't write to folders. There, a folder is copied into the browser. */
export const canOpenFolders = (): boolean => picker() !== undefined && window.isSecureContext && window === window.top;

/** The dialog begins in the folder of `beside`. */
export const pickFolder = (beside?: FileSystemHandle): Promise<FileSystemDirectoryHandle> => picker()!.call(window, { mode: 'readwrite', ...(beside && { startIn: beside }) });

type Permitted = FileSystemDirectoryHandle & {
  queryPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: Mode }) => Promise<PermissionState>;
};

/** Browsers ask again after a while whether the page may still write into a folder, or read what is in it. */
export async function askForFolder(folder: FileSystemDirectoryHandle, mode: Mode = 'readwrite'): Promise<void> {
  const answer = await (folder as Permitted).requestPermission?.({ mode });
  if (answer !== undefined && answer !== 'granted') throw new Error(`The browser may not use the folder ${folder.name}`);
}

/** Whether the browser lets the page read a folder without asking again. */
export const mayRead = async (folder: FileSystemDirectoryHandle): Promise<boolean> => (await (folder as Permitted).queryPermission?.({ mode: 'read' })) === 'granted';

/** Whether a folder was moved, renamed or deleted. Null while the browser doesn't let the page look. */
export async function isMissing(folder: FileSystemDirectoryHandle): Promise<boolean | null> {
  if (!(await mayRead(folder))) return null;
  try {
    for await (const _name of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) break;
    return false;
  } catch (error) {
    return error instanceof DOMException && error.name === 'NotFoundError' ? true : null;
  }
}

export async function folderStore(folder: FileSystemDirectoryHandle): Promise<FileStore> {
  await askForFolder(folder);
  /** What tells that a file is another one than before. */
  const stamps = new Map<string, string>();
  const stampOf = ({ lastModified, size }: File): string => `${lastModified} ${size}`;
  const folderOf = async (path: string, create: boolean): Promise<[FileSystemDirectoryHandle, string]> => {
    const parts = path.split('/');
    const name = parts.pop()!;
    let at = folder;
    for (const part of parts) at = await at.getDirectoryHandle(part, { create });
    return [at, name];
  };
  const visit = async (at: FileSystemDirectoryHandle, before: string, each: (path: string, file: File) => Promise<void> | void): Promise<void> => {
    for await (const [name, entry] of (at as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      const path = before + name;
      if (isSkipped(path)) continue;
      if (entry.kind === 'directory') await visit(entry as FileSystemDirectoryHandle, `${path}/`, each);
      else await each(path, await (entry as FileSystemFileHandle).getFile());
    }
  };
  return {
    async readAll() {
      const found = new Map<string, Bytes>();
      await visit(folder, '', async (path, file) => {
        stamps.set(path, stampOf(file));
        found.set(path, new Uint8Array(await file.arrayBuffer()));
      });
      return found;
    },
    async read(path) {
      try {
        const [at, name] = await folderOf(path, false);
        return new Uint8Array(await (await (await at.getFileHandle(name)).getFile()).arrayBuffer());
      } catch (error) {
        if ((error as Error).name === 'NotFoundError') return null;
        throw error;
      }
    },
    async writeAll(files) {
      for (const [path, data] of files) {
        const [at, name] = await folderOf(path, true);
        const handle = await at.getFileHandle(name, { create: true });
        const file = await handle.createWritable();
        await file.write(data);
        await file.close();
        stamps.set(path, stampOf(await handle.getFile()));
      }
    },
    async remove(path) {
      const [at, name] = await folderOf(path, false);
      await at.removeEntry(name);
      stamps.delete(path);
    },
    async changes() {
      const found = new Map<string, Bytes | null>();
      const gone = new Set(stamps.keys());
      await visit(folder, '', async (path, file) => {
        gone.delete(path);
        if (stamps.get(path) === stampOf(file)) return;
        found.set(path, new Uint8Array(await file.arrayBuffer()));
        stamps.set(path, stampOf(file));
      });
      for (const path of gone) {
        found.set(path, null);
        stamps.delete(path);
      }
      return found;
    },
  };
}

// Folders that aren't projects

/** The way to a folder of this computer. Browsers that don't have one keep a copy of its files. */
export interface KeptFolder {
  readonly name: string;
  readonly handle?: FileSystemDirectoryHandle;
  readonly files?: ReadonlyMap<string, File>;
}

/** Asks for a folder to read from. */
export const pickToRead = async (id: string): Promise<KeptFolder> => {
  const handle = await picker()!.call(window, { mode: 'read', id });
  return { name: handle.name, handle };
};

/** A file of a folder, or null if it isn't there. */
export async function fileIn({ handle, files }: KeptFolder, path: string): Promise<File | null> {
  if (handle === undefined) return files?.get(path) ?? null;
  const parts = path.split('/');
  try {
    let at = handle;
    for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part);
    return await (await at.getFileHandle(parts.at(-1)!)).getFile();
  } catch (error) {
    if (['NotFoundError', 'TypeMismatchError'].includes((error as Error).name)) return null;
    throw error;
  }
}

/** Those that belong to this computer instead of a project, by what they are for. A browser that keeps nothing forgets them with the page. */
async function folders(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const request = indexedDB.open('triangle-folders', 1);
  request.onupgradeneeded = () => void request.result.createObjectStore('folders');
  return (await promised(request)).transaction('folders', mode).objectStore('folders');
}
export const keptFolder = async (use: string): Promise<KeptFolder | null> => {
  try {
    return (await promised<KeptFolder | undefined>((await folders('readonly')).get(use))) ?? null;
  } catch {
    return null;
  }
};
export const keepFolder = async (use: string, folder: KeptFolder): Promise<void> => {
  try {
    await promised((await folders('readwrite')).put(folder, use));
  } catch (error) {
    console.warn('This browser doesn’t keep the folder:', error);
  }
};
