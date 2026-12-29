import { current } from './running.ts';

/** A saved game, without what is in it. */
export interface SaveInfo {
  readonly slot: string;
  readonly savedAt: Date;
  /** The version of the game that saved it. */
  readonly version: string;
}

export interface SaveRecord extends SaveInfo {
  readonly data: unknown;
}

/** Where saved games are kept. */
export interface SaveStore {
  put(record: SaveRecord): Promise<void>;
  get(slot: string): Promise<SaveRecord | null>;
  remove(slot: string): Promise<void>;
  list(): Promise<SaveInfo[]>;
}

/** Small texts that are there at once. The browser's `localStorage` fits. */
export type SettingStore = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

type Upgrade = (data: any, fromVersion: string) => unknown;

/** What one game keeps in the player's browser. */
export class Storage {
  readonly #saves: SaveStore;
  readonly #settings: SettingStore;
  readonly #prefix: string;
  readonly #version: string;
  upgrade: Upgrade | null = null;

  constructor(game: string, version: string, saves: SaveStore, settings: SettingStore) {
    this.#prefix = `triangle/${game}/`;
    this.#version = version;
    this.#saves = saves;
    this.#settings = settings;
  }

  async write(slot: string, data: unknown): Promise<void> {
    if (typeof slot !== 'string' || slot === '') throw new TypeError('A saved game needs a name');
    let copy: unknown;
    try {
      // The game goes on while it is stored, so what it was at this moment is what counts.
      copy = structuredClone(data);
    } catch (error) {
      throw new TypeError(
        `Can't save "${slot}": ${error instanceof Error ? error.message : String(error)}. ` +
          'Nodes, functions and the like can\'t be saved. Save their names or numbers',
        { cause: error },
      );
    }
    await this.#saves.put({ slot, data: copy, savedAt: new Date(), version: this.#version });
  }

  async read(slot: string): Promise<unknown> {
    const record = await this.#saves.get(slot);
    if (record === null) return null;
    const { data, version } = record;
    return this.upgrade === null || version === this.#version ? data : this.upgrade(data, version);
  }

  remove(slot: string): Promise<void> {
    return this.#saves.remove(slot);
  }

  async list(): Promise<SaveInfo[]> {
    const saves = await this.#saves.list();
    return saves.sort((one, other) => other.savedAt.getTime() - one.savedAt.getTime());
  }

  /** Any value that JSON can hold. Undefined if there is none. */
  getSetting(name: string): unknown {
    try {
      const text = this.#settings.getItem(this.#prefix + name);
      return text === null ? undefined : JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  setSetting(name: string, value: unknown): void {
    try {
      this.#settings.setItem(this.#prefix + name, JSON.stringify(value));
    } catch (error) {
      console.warn(`The setting "${name}" can't be kept for the next visit`, error);
    }
  }

  removeSetting(name: string): void {
    this.#settings.removeItem(this.#prefix + name);
  }
}

const storage = (what: string): Storage => current(what).storage;

/** Keeps things in the player's browser: anything that `structuredClone` copies. */
export const Save = Object.freeze({
  /** Saves a game, in place of the one in that slot. Done once it is safely stored. */
  write: (slot: string, data: unknown): Promise<void> => storage('Save').write(slot, data),
  /** Reads a saved game, or null if the slot is empty. */
  read: <T = any>(slot: string): Promise<T | null> => storage('Save').read(slot) as Promise<T | null>,
  remove: (slot: string): Promise<void> => storage('Save').remove(slot),
  /** All saved games, the newest first. */
  list: (): Promise<SaveInfo[]> => storage('Save').list(),
  /** Brings games of older versions up to date when they are read. */
  get upgrade(): Upgrade | null {
    return storage('Save').upgrade;
  },
  set upgrade(upgrade: Upgrade | null) {
    storage('Save').upgrade = upgrade;
  },
});

/** The names that players' settings have. Others with this start are the engine's. */
const OWN = 'setting ';

/** Small settings, such as the volume. They are there at once, without waiting. */
export const Settings = Object.freeze({
  /** Reads a setting, or `fallback` if it was never set. */
  get<T extends string | number | boolean>(name: string, fallback: T): T {
    const value = storage('Settings').getSetting(OWN + name);
    return typeof value === typeof fallback ? (value as T) : fallback;
  },
  set(name: string, value: string | number | boolean): void {
    if (!['string', 'number', 'boolean'].includes(typeof value)) {
      throw new TypeError(`The setting "${name}" must be a text, a number, true or false. Use Save for more`);
    }
    storage('Settings').setSetting(OWN + name, value);
  },
  remove: (name: string): void => storage('Settings').removeSetting(OWN + name),
});

/** For browsers and pages that don't let the game keep anything. */
export class MemorySettings implements SettingStore {
  readonly #values = new Map<string, string>();

  getItem(name: string): string | null {
    return this.#values.get(name) ?? null;
  }

  setItem(name: string, value: string): void {
    this.#values.set(name, value);
  }

  removeItem(name: string): void {
    this.#values.delete(name);
  }
}

const STORE = 'saves';

/** Saved games in the browser's IndexedDB, in a database of their own for each game. */
export class IndexedDbSaves implements SaveStore {
  readonly #name: string;
  readonly #factory: IDBFactory;
  #database: Promise<IDBDatabase> | null = null;

  constructor(game: string, factory: IDBFactory) {
    this.#name = `triangle/${game}`;
    this.#factory = factory;
  }

  #open(): Promise<IDBDatabase> {
    this.#database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.#factory.open(this.#name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'slot' });
      request.onsuccess = () => {
        const database = request.result;
        // The browser can close it, for example when the player clears the data of the site.
        database.onclose = () => (this.#database = null);
        database.onversionchange = () => {
          database.close();
          this.#database = null;
        };
        resolve(database);
      };
      request.onerror = () => reject(request.error);
    }).catch((error: unknown) => {
      this.#database = null;
      throw new Error("This browser or page doesn't let the game save anything", { cause: error });
    });
    return this.#database;
  }

  async #run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const database = await this.#open();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode, { durability: 'strict' });
      const request = act(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Saving was interrupted'));
    });
  }

  async put(record: SaveRecord): Promise<void> {
    await this.#run('readwrite', (store) => store.put(record));
  }

  async get(slot: string): Promise<SaveRecord | null> {
    return ((await this.#run('readonly', (store) => store.get(slot))) as SaveRecord | undefined) ?? null;
  }

  async remove(slot: string): Promise<void> {
    await this.#run('readwrite', (store) => store.delete(slot));
  }

  async list(): Promise<SaveInfo[]> {
    const records = (await this.#run('readonly', (store) => store.getAll())) as SaveRecord[];
    return records.map(({ slot, savedAt, version }) => ({ slot, savedAt, version }));
  }
}

/** For tests and for tools without a browser. */
export class MemorySaves implements SaveStore {
  readonly #records = new Map<string, SaveRecord>();

  async put(record: SaveRecord): Promise<void> {
    this.#records.set(record.slot, record);
  }

  async get(slot: string): Promise<SaveRecord | null> {
    return structuredClone(this.#records.get(slot) ?? null);
  }

  async remove(slot: string): Promise<void> {
    this.#records.delete(slot);
  }

  async list(): Promise<SaveInfo[]> {
    return [...this.#records.values()].map(({ slot, savedAt, version }) => ({ slot, savedAt, version }));
  }
}
