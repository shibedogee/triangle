/** A saved game, without what is in it. */
export interface SaveInfo {
  /** The name it was saved under. */
  readonly slot: string;
  /** When it was saved. */
  readonly savedAt: Date;
  /** The version of the game that saved it. */
  readonly version: string;
}

/**
 * Keeps things in the player's browser. Anything that `structuredClone` copies can be saved:
 * plain objects, lists, maps and dates, but no nodes. Players lose it when they clear the data of
 * the site. Each game has its own, also when several are on the same site.
 */
export declare const Save: {
  /** Saves a game, in place of the one in that slot. Done once it is safely stored. */
  write(slot: string, data: unknown): Promise<void>;
  /** Reads a saved game, or null if the slot is empty. */
  read<T = any>(slot: string): Promise<T | null>;
  /** Removes a saved game. */
  remove(slot: string): Promise<void>;
  /** All saved games, the newest first. */
  list(): Promise<SaveInfo[]>;
  /**
   * Brings games of older versions up to date when they are read. Return the new data. Set it
   * before the first `read`.
   */
  upgrade: ((data: any, fromVersion: string) => unknown) | null;
};

/** Small settings, such as the volume. They are there at once, without waiting. */
export declare const Settings: {
  /** Reads a setting, or `fallback` if it was never set. */
  get<T extends string | number | boolean>(name: string, fallback: T): T;
  /** Changes a setting and keeps it for the next visit. */
  set(name: string, value: string | number | boolean): void;
  /** Forgets a setting. */
  remove(name: string): void;
};
