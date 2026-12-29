/** What importing a file gives. */
export interface Imported {
  /** By path in the project. Objects are to be written as JSON. */
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer> | object>;
  /** The one to show afterwards. */
  readonly main: string;
  /** What a person should know, such as what was left out. */
  readonly notes: readonly string[];
}

/** Gives a file that the project has already, so that what was done to it can be kept. */
export type ReadFile = (path: string) => Uint8Array | null;

export function readObject<T extends object>(read: ReadFile, path: string): T | null {
  const data = read(path);
  if (data === null) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(data));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as T) : null;
  } catch {
    // Something else has this name, and is replaced.
    return null;
  }
}

/** Gives each name only once, by adding numbers. */
export class Names {
  readonly #taken = new Set<string>();

  free(name: string): string {
    let free = name;
    for (let number = 2; this.#taken.has(free); number++) free = `${name}_${number}`;
    this.#taken.add(free);
    return free;
  }
}

/** A name that can be a part of a path on every computer. */
export const safeName = (name: string): string => name.replace(/[\\/:*?"<>|#%\s]+/g, '_').replace(/^\.+/, '') || 'file';
