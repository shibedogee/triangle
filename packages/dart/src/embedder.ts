/**
 * Runs what Dart's compiler for development makes, in the page. Its code asks a global `dartDevEmbedder` for the other
 * libraries. This one lets each build of the scripts start anew, while they share Dart's own libraries.
 */

/** Where the scripts are for the compiler. It puts this into the names of their types. */
export const FOLDER = 'triangle';

type Library = Record<PropertyKey, unknown>;
type Install = (library: Library) => void;

const LINK = Symbol('link');

class Libraries {
  readonly #above: Libraries | null;
  readonly #starts = new Map<string, (library: Library) => unknown>();
  readonly #loaded = new Map<string, Library>();
  readonly linkSymbol = LINK;
  readonly hotRestartGeneration = 0;
  readonly hotReloadGeneration = 0;
  readonly debugger = { setSourceMap: (): void => {} };

  constructor(above: Libraries | null) { this.#above = above; }

  readonly defineLibrary = (name: string, start: (library: Library) => unknown): void => void this.#starts.set(name, start);

  /** Dart's code gets something that loads the library when it is used for the first time, since libraries can need each other. */
  readonly importLibrary = (name: string, install?: Install): Library => {
    if (this.#above !== null && !this.#starts.has(name)) return this.#above.importLibrary(name, install);
    const known = this.#loaded.get(name);
    if (known !== undefined) return known;
    if (install === undefined) return this.#load(name);
    const use = (): Library => { const library = this.#load(name); install(library); return library; };
    return new Proxy({}, { get: (_, key) => use()[key], set: (_, key, value) => { use()[key] = value; return true; } });
  };

  #load(name: string): Library {
    const known = this.#loaded.get(name);
    if (known !== undefined) return known;
    const start = this.#starts.get(name);
    if (start === undefined) throw new Error(`Dart has no library ${name}`);
    const library = Object.create(null) as Library;
    start(library);
    this.#loaded.set(name, library);
    (library[LINK] as () => void)();
    return library;
  }
}

/** One piece of a program. It is given an embedder. */
export type Piece = (dartDevEmbedder: unknown) => void;

let own: Promise<Libraries> | null = null;

/** Loads Dart's own libraries from the address, once. */
export function loadLibraries(address: string): Promise<unknown> {
  own ??= (async () => {
    const libraries = new Libraries(null);
    Object.assign(globalThis, { dartDevEmbedder: libraries });
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = address;
      script.onload = () => resolve();
      script.onerror = () => { script.remove(); reject(new Error(`${address} couldn't be loaded`)); };
      document.head.append(script);
    });
    // The rest relies on these, but doesn't ask for them.
    for (const name of ['_runtime', '_interceptors', '_native_typed_data']) libraries.importLibrary(`dart:${name}`);
    return libraries;
  })().catch((error: unknown) => { own = null; throw error; });
  return own;
}

/** Makes a program ready. What it returns runs its `main`. */
export async function startProgram(pieces: readonly Piece[], main: string): Promise<() => void> {
  const shared = await own!;
  return () => {
    // Dart remembers types by their names, and what they extend. Classes of an earlier build have the same names.
    const { typeUniverse, resetFields } = shared.importLibrary('dart:_runtime') as { typeUniverse: { eC: Map<string, unknown> }; resetFields: unknown[] };
    for (const name of [...typeUniverse.eC.keys()]) if (name.includes(`${FOLDER}__`)) typeUniverse.eC.delete(name);
    // Only for starting all of Dart anew, which would keep every build in memory.
    resetFields.length = 0;
    const libraries = new Libraries(shared);
    for (const piece of pieces) piece(libraries);
    (libraries.importLibrary(main).main as () => void)();
  };
}
