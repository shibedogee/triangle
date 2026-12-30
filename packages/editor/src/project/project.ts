/** An open project: its files, what was changed in them, and undo. */
import { batch, computed, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { isGenerated } from '@triangle/shaders';
import { FileError, kindOf, Place, type ProjectFile, readProject } from 'triangle/files';
import { formatJson } from './format.ts';
import { readModel, type SceneModel, writeModel } from './nodes.ts';
import { canName, isNamedIn, isNameIn, Moves, withoutImports } from './references.ts';
import type { Bytes, FileStore, ProjectInfo } from './store.ts';

export const PROJECT_FILE = 'project.triangle';

export const encode = (text: string): Bytes => new TextEncoder().encode(text);
export const decode = (data: Uint8Array): string => new TextDecoder().decode(data);

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
export const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);

/** Whether a file beside a shader is what a build made from it. The engine takes it for written by hand if it is listed. */
export const isMade = (path: string, text: (path: string) => string): boolean => /\.glsl\.wgsl$/i.test(path) || (/\.wgsl\.glsl$/i.test(path) && isGenerated(text(path)));

/** A file that is open for editing. */
export class Doc<T> {
  path: string;
  readonly value: Signal<T>;
  readonly #saved: Signal<T>;
  readonly #read: (text: string) => T;
  readonly #write: (value: T) => string;
  readonly dirty: ReadonlySignal<boolean>;

  constructor(path: string, text: string, read: (text: string) => T, write: (value: T) => string) {
    this.path = path;
    const value = read(text);
    this.value = signal(value);
    this.#saved = signal(value);
    this.#read = read;
    this.#write = write;
    this.dirty = computed(() => this.value.value !== this.#saved.value);
  }

  text(): string {
    return this.#write(this.value.peek());
  }

  /** The file was replaced by another one. */
  replace(text: string): void {
    const value = this.#read(text);
    batch(() => {
      this.value.value = value;
      this.#saved.value = value;
    });
  }

  /**
   * For what undo doesn't take back: changes what is in it and what was saved of it alike. Gives the
   * text to save, or null if that stays the same.
   */
  rewrite(change: (value: T) => T): string | null {
    const [value, saved] = [change(this.value.peek()), change(this.#saved.peek())];
    const isSame = saved === this.#saved.peek();
    batch(() => {
      this.#saved.value = saved;
      this.value.value = value;
    });
    return isSame ? null : this.#write(saved);
  }

  /** `value` is what was written. What has changed since then is still to be saved. */
  markSaved(value: T): void {
    this.#saved.value = value;
  }
}

interface Change {
  readonly label: string;
  readonly doc: Doc<unknown>;
  before: unknown;
  after: unknown;
  readonly key: string | null;
  /** The same for all that are one step. */
  readonly group: object;
  time: number;
}

/** What `undo` goes back through, for all files but scripts and shaders, whose editors have their own. */
export class History {
  readonly #done: Change[] = [];
  readonly #undone: Change[] = [];
  readonly version = signal(0);
  /** Told of the file, to show it. */
  onJump: (doc: Doc<unknown>) => void = () => {};
  #group: object | null = null;

  /** Makes one step of all that changes in `run`, in however many files. */
  together(run: () => void): void {
    this.#group = {};
    try {
      batch(run);
    } finally {
      this.#group = null;
    }
  }

  /** Changes with the same key soon after each other count as one, such as while dragging. */
  change<T>(doc: Doc<T>, label: string, next: T, key: string | null = null): void {
    const before = doc.value.peek();
    if (next === before) return;
    doc.value.value = next;
    const last = this.#done.at(-1);
    const now = Date.now();
    if (key !== null && last?.key === key && last.doc === (doc as Doc<unknown>) && now - last.time < 1500) {
      last.after = next;
      last.time = now;
    } else {
      this.#done.push({ label, doc: doc as Doc<unknown>, before, after: next, key, group: this.#group ?? {}, time: now });
      if (this.#done.length > 300) this.#done.shift();
    }
    this.#undone.length = 0;
    this.version.value += 1;
  }

  /** Ends a drag, so that the next one with the same key is a step of its own. */
  seal(): void {
    const last = this.#done.at(-1);
    if (last !== undefined) last.time = 0;
  }

  undo(): string | null {
    return this.#move(this.#done, this.#undone, 'before');
  }

  redo(): string | null {
    return this.#move(this.#undone, this.#done, 'after');
  }

  #move(from: Change[], to: Change[], which: 'before' | 'after'): string | null {
    const last = from.at(-1);
    if (last === undefined) return null;
    batch(() => {
      for (let change = last; change?.group === last.group; change = from.at(-1)!) {
        from.pop();
        to.push(change);
        change.time = 0;
        change.doc.value.value = change[which];
      }
      this.version.value += 1;
    });
    // One that has changed several files belongs to none of them.
    if (to.at(-2)?.group !== last.group) this.onJump(last.doc);
    return last.label;
  }

  get canUndo(): boolean {
    return this.version.value >= 0 && this.#done.length > 0;
  }

  get canRedo(): boolean {
    return this.version.value >= 0 && this.#undone.length > 0;
  }

  /** Changes all steps alike, so that none of them leads back to how it was before. */
  rewrite(change: (doc: Doc<unknown>, value: unknown) => unknown): void {
    for (const step of [...this.#done, ...this.#undone]) Object.assign(step, { before: change(step.doc, step.before), after: change(step.doc, step.after) });
  }

  /** After a file is gone, there is no way back to it. */
  forget(doc: Doc<unknown>): void {
    for (const list of [this.#done, this.#undone]) {
      for (let index = list.length - 1; index >= 0; index--) if (list[index]!.doc === doc) list.splice(index, 1);
    }
    this.version.value += 1;
  }
}

/** Reads JSON. An error says in which file it is. */
function parse(text: string, path: string): any {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new FileError(`${path} is not valid JSON: ${(error as Error).message}`, { place: new Place(path), cause: error });
  }
}

export class OpenProject {
  readonly info: ProjectInfo;
  readonly #store: FileStore;
  /** What is stored. Files that are open and changed are in `#docs`. */
  readonly #files: Map<string, Bytes>;
  readonly #docs = new Map<string, Doc<any>>();
  readonly #docCount = signal(0);
  /** The paths of all files, sorted. */
  readonly paths: Signal<readonly string[]>;
  readonly history = new History();
  readonly settings: Doc<ProjectFile>;
  /** Files whose content has changed, for what keeps something made from them. */
  readonly #listeners = new Set<(path: string) => void>();
  readonly #urls = new Map<string, string>();
  readonly #unwatch = new Map<string, () => void>();
  /** Goes up when files get another content from outside of what is open, so that one that couldn't be read can be tried again. */
  readonly rewritten = signal(0);
  /** Goes up when someone asks to save, which is also when a running game takes over the scripts. */
  readonly asked = signal(0);
  /** When it was saved last since it was opened, in milliseconds since 1970. */
  readonly savedAt: Signal<number | null> = signal(null);
  /** What is being written. All of it is done one after the other, so that nothing old comes last. */
  #writing: Promise<void> = Promise.resolve();
  readonly dirty: ReadonlySignal<readonly Doc<unknown>[]>;

  private constructor(info: ProjectInfo, store: FileStore, files: Map<string, Bytes>) {
    this.info = info;
    this.#store = store;
    this.#files = files;
    this.paths = signal([...files.keys()].sort(comparePaths));
    this.dirty = computed(() => {
      void this.#docCount.value;
      return [...this.#docs.values()].filter(({ dirty }) => dirty.value);
    });
    this.settings = this.json<ProjectFile>(PROJECT_FILE);
  }

  static async open(info: ProjectInfo, store: FileStore, files?: Map<string, Bytes>): Promise<OpenProject> {
    files ??= await store.readAll();
    const text = files.get(PROJECT_FILE);
    if (text === undefined) throw new Error(`${info.name} has no ${PROJECT_FILE}`);
    readProject(JSON.parse(decode(text)), PROJECT_FILE);
    return new OpenProject(info, store, files);
  }

  // Reading

  has(path: string): boolean {
    return this.#files.has(path);
  }

  /** What is in a file now, with changes that are not saved yet. */
  bytes(path: string): Bytes | null {
    const doc = this.#docs.get(path);
    if (doc?.dirty.peek()) return encode(doc.text());
    return this.#files.get(path) ?? null;
  }

  text(path: string): string | null {
    const doc = this.#docs.get(path);
    if (doc !== undefined) return doc.text();
    const data = this.#files.get(path);
    return data === undefined ? null : decode(data);
  }

  /** An address for an `<img>` or `<audio>`. It stays the same until the file changes. */
  url(path: string): string | null {
    const known = this.#urls.get(path);
    if (known !== undefined) return known;
    const data = this.bytes(path);
    if (data === null) return null;
    const type = path.endsWith('.svg') ? 'image/svg+xml' : '';
    const url = URL.createObjectURL(new Blob([data], { type }));
    this.#urls.set(path, url);
    return url;
  }

  /** For the engine, which asks for files as if they were on a server. */
  readonly fetch = async (path: string): Promise<Response> => {
    const data = this.bytes(path);
    return data === null ? new Response(null, { status: 404 }) : new Response(data);
  };

  /** The project file as the game needs it, with the list of all files that nobody made from others. */
  runnable(): ProjectFile {
    return { ...this.settings.value.peek(), files: this.paths.peek().filter((path) => path !== PROJECT_FILE && !isMade(path, (each) => this.text(each)!)) };
  }

  filesOfKind(...kinds: readonly string[]): string[] {
    return this.paths.value.filter((path) => kinds.includes(kindOf(path)) && !path.endsWith('.d.ts'));
  }

  // Open files

  #open<T>(path: string, read: (text: string) => T, write: (value: T) => string): Doc<T> {
    const known = this.#docs.get(path);
    if (known !== undefined) return known as Doc<T>;
    const doc = new Doc<T>(path, this.text(path) ?? '', read, write);
    this.#docs.set(path, doc);
    this.#docCount.value += 1;
    let first = true;
    this.#unwatch.set(path, doc.value.subscribe(() => {
      if (!first) this.#changed(doc.path);
      first = false;
    }));
    return doc;
  }

  textDoc(path: string): Doc<string> {
    return this.#open(path, (text) => text, (text) => text);
  }

  json<T extends object>(path: string): Doc<T> {
    return this.#open(path, (text) => parse(text, path) as T, formatJson);
  }

  scene(path: string): Doc<SceneModel> {
    const kind = kindOf(path) === 'prefab' ? 'prefab' : 'scene';
    return this.#open(path, (text) => readModel(parse(text, path), kind, path), (model) => formatJson(writeModel(model)));
  }

  onChange(listener: (path: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(path: string): void {
    const url = this.#urls.get(path);
    if (url !== undefined) URL.revokeObjectURL(url);
    this.#urls.delete(path);
    for (const listener of [...this.#listeners]) listener(path);
  }

  // Changing files

  async write(path: string, data: Bytes | string): Promise<void> {
    await this.writeAll(new Map([[path, data]]));
  }

  async writeAll(files: ReadonlyMap<string, Bytes | string>): Promise<void> {
    const all = new Map([...files].map(([path, data]) => [path, typeof data === 'string' ? encode(data) : data]));
    this.#take(all);
    await this.#queue(() => this.#store.writeAll(all));
  }

  /** What other programs have changed in the folder of the project since the last look, for files that aren't the same here. */
  async changesOnDisk(): Promise<Map<string, Bytes | null>> {
    let found = new Map<string, Bytes | null>();
    // After what is being written here, which is no change.
    if (this.#store.changes !== undefined) await this.#queue(async () => { found = await this.#store.changes!(); });
    return new Map([...found].filter(([path, data]) => {
      const own = this.#files.get(path);
      return data === null ? own !== undefined : own === undefined || own.length !== data.length || own.some((value, index) => value !== data[index]);
    }));
  }

  /** Goes on with files as they are on the disk now. */
  takeFromDisk(files: ReadonlyMap<string, Bytes | null>): void {
    const gone = [...files].filter(([, data]) => data === null).map(([path]) => path);
    batch(() => {
      for (const path of gone) {
        this.#close(path);
        this.#files.delete(path);
      }
      if (gone.length > 0) this.paths.value = [...this.#files.keys()].sort(comparePaths);
      for (const path of gone) this.#changed(path);
      this.#take(new Map([...files].filter((each): each is [string, Bytes] => each[1] !== null)));
    });
  }

  /** Puts what is in files now in the place of what was in them. */
  #take(all: ReadonlyMap<string, Bytes>): void {
    batch(() => {
      let isNew = false;
      for (const [path, bytes] of all) {
        isNew ||= !this.#files.has(path);
        this.#files.set(path, bytes);
        const doc = this.#docs.get(path);
        if (doc === undefined) continue;
        // What shows it goes on with what is in it now. Nothing before that can be undone.
        this.history.forget(doc);
        try {
          doc.replace(decode(bytes));
        } catch {
          this.#close(path);
        }
      }
      this.rewritten.value += 1;
      if (isNew) this.paths.value = [...this.#files.keys()].sort(comparePaths);
      // After all are there, since what listens to one can look for another.
      for (const path of all.keys()) this.#changed(path);
    });
  }

  #queue(run: () => Promise<void>): Promise<void> {
    const done = this.#writing.then(run);
    this.#writing = done.catch(() => {});
    return done;
  }

  #close(path: string): void {
    const doc = this.#docs.get(path);
    if (doc === undefined) return;
    this.#unwatch.get(path)?.();
    this.#unwatch.delete(path);
    this.#docs.delete(path);
    this.history.forget(doc);
    this.#docCount.value += 1;
  }

  async remove(path: string): Promise<void> {
    this.#close(path);
    this.#files.delete(path);
    this.paths.value = [...this.#files.keys()].sort(comparePaths);
    this.#changed(path);
    await this.#queue(() => this.#store.remove(path));
  }

  /**
   * Gives files other paths, and writes them into every file that names one of them, which are `changed`. What
   * belongs to a file goes with it. All of it is saved at once, and undo keeps the new names. `named` are the scripts
   * that find one of the files by its name alone, which is another one now.
   */
  async move(wanted: ReadonlyMap<string, string>): Promise<{ readonly changed: readonly string[]; readonly named: readonly string[] }> {
    const paths = this.paths.peek();
    const moved = this.withBelonging(wanted);
    if (moved.size === 0) return { changed: [], named: [] };
    for (const path of moved.values()) if (this.#files.has(path)) throw new Error(`There is a file ${path} already`);
    const moves = new Moves(moved, paths);
    const renamed = [...moved.keys()].filter((from) => nameOf(from) !== nameOf(moved.get(from)!));
    const named = renamed.length === 0 ? [] : paths.filter((path) => {
      if (kindOf(path) !== 'script') return false;
      const code = withoutImports(path, moves.in(path, this.text(path)!));
      return renamed.some((from) => from !== path && isNameIn(code, from, paths));
    });
    const changed: string[] = [];
    const written = new Map<string, Bytes>();
    batch(() => {
      this.history.rewrite((doc, value) => moves.in(doc.path, value));
      for (const path of moved.keys()) written.set(path, this.#files.get(path)!);
      for (const path of paths.filter(canName)) {
        const doc = this.#docs.get(path);
        const before = doc?.value.peek();
        const text = doc === undefined ? this.#rewritten(path, moves) : doc.rewrite((value) => moves.in(path, value));
        if (text !== null) written.set(path, encode(text));
        if ((text !== null || doc?.value.peek() !== before) && !moved.has(path)) changed.push(path);
      }
      for (const [path, data] of written) this.#files.set(moved.get(path) ?? path, data);
      for (const [old, path] of moved) {
        this.#files.delete(old);
        const doc = this.#docs.get(old);
        if (doc === undefined) continue;
        // It stays open, with its steps of undo.
        this.#docs.delete(old);
        this.#docs.set(path, doc);
        this.#unwatch.set(path, this.#unwatch.get(old)!);
        this.#unwatch.delete(old);
        doc.path = path;
      }
      this.paths.value = [...this.#files.keys()].sort(comparePaths);
      // After all of it is done, since what listens to one can look for another.
      for (const path of written.keys()) this.#changed(moved.get(path) ?? path);
      for (const old of moved.keys()) this.#changed(old);
    });
    await this.#queue(async () => {
      await this.#store.writeAll(new Map([...written].map(([path, data]) => [moved.get(path) ?? path, data])));
      for (const old of moved.keys()) await this.#store.remove(old);
    });
    return { changed, named };
  }

  /** The new paths of files, also of what belongs to them: the parts of an image, and what someone wrote for a shader. */
  withBelonging(wanted: ReadonlyMap<string, string>): Map<string, string> {
    const moved = new Map([...wanted].filter(([from, to]) => from !== to));
    for (const [from, to] of [...moved]) {
      const sheet = from.replace(/\.[^.]+$/, '.sheet');
      if (kindOf(from) === 'texture' && this.has(sheet)) moved.set(sheet, to.replace(/\.[^.]+$/, '.sheet'));
      for (const path of this.besideShader(from)) moved.set(path, to + path.slice(from.length));
    }
    return moved;
  }

  /** Gives one file another path, as `move` does. */
  rename(from: string, to: string): ReturnType<OpenProject['move']> {
    return this.move(new Map([[from, to]]));
  }

  /** The text of a file that isn't open after others have moved, or null if it stays the same. */
  #rewritten(path: string, moves: Moves): string | null {
    try {
      const value = parsed(path, decode(this.#files.get(path)!));
      const next = moves.in(path, value);
      return next === value ? null : typeof next === 'string' ? next : formatJson(next);
    } catch {
      // Nobody can read it, so it stays as it is.
      return null;
    }
  }

  /** The other files that name one of these. Scripts can put names together as they like, which nobody can find. */
  usersOf(...files: readonly string[]): string[] {
    const paths = this.paths.peek();
    const moves = new Moves(new Map(files.map((path) => [path, `${path}?`])), paths);
    const words = files.map((path) => nameOf(path).replace(/\.[^.]+$/, ''));
    return paths.filter((each) => {
      if (files.includes(each) || !canName(each)) return false;
      const text = this.text(each)!;
      if (!words.some((word) => text.includes(word))) return false;
      if (kindOf(each) === 'script' && files.some((path) => isNamedIn(text, path, paths))) return true;
      try {
        const value = parsed(each, text);
        // The project file lists all sounds, which is no use of them.
        const used = each === PROJECT_FILE ? { ...(value as ProjectFile), audio: {} } : value;
        return moves.in(each, used) !== used;
      } catch {
        return files.some((path) => text.includes(JSON.stringify(path)));
      }
    });
  }

  /** What someone wrote in GLSL for a shader, and what was put away of it. */
  besideShader(shader: string): string[] {
    if (kindOf(shader) !== 'shader') return [];
    return this.paths.peek().filter((path) => path.startsWith(`${shader}.`) && /^(\.glsl|(\.glsl)?(\.\d+)?\.archived)$/.test(path.slice(shader.length)));
  }

  /** Writes all changes to where the project is kept, or those in some files. */
  async save(only: readonly string[] | null = null): Promise<number> {
    let count = 0;
    await this.#queue(async () => {
      const saved = this.dirty.peek().filter(({ path }) => only === null || only.includes(path)).map((doc) => ({ doc, value: doc.value.peek(), bytes: encode(doc.text()) }));
      if (saved.length === 0) return;
      count = saved.length;
      await this.#store.writeAll(new Map(saved.map(({ doc, bytes }) => [doc.path, bytes])));
      batch(() => {
        this.savedAt.value = Date.now();
        for (const { doc, value, bytes } of saved) {
          // It may have been deleted or replaced in the meantime.
          if (this.#docs.get(doc.path) !== doc) continue;
          this.#files.set(doc.path, bytes);
          doc.markSaved(value);
        }
      });
    });
    return count;
  }

  /** The files as they are where the project is kept, without changes that aren't saved yet. */
  get stored(): ReadonlyMap<string, Bytes> {
    return this.#files;
  }

  /** Everything as it is now, such as for a zip. */
  snapshot(): Map<string, Bytes> {
    return new Map([...this.#files.keys()].map((path) => [path, this.bytes(path)!]));
  }

  close(): void {
    for (const end of this.#unwatch.values()) end();
    for (const url of this.#urls.values()) URL.revokeObjectURL(url);
    this.#listeners.clear();
  }
}

/** The files at the top come last, as in most file lists. */
function comparePaths(a: string, b: string): number {
  const [deepA, deepB] = [a.includes('/'), b.includes('/')];
  return deepA === deepB ? a.localeCompare(b, 'en', { numeric: true }) : deepA ? -1 : 1;
}

/** What is in a file that can name others. */
function parsed(path: string, text: string): unknown {
  return ['script', 'bitmapFont'].includes(kindOf(path)) ? text : (JSON.parse(text) as unknown);
}
