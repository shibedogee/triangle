/**
 * Reads the git repository in the folder of a project: its branch, and how many files are different from the last
 * commit, as `git status` lists them. It never writes anything. It knows nothing of settings outside of the folder.
 */

export interface GitStatus {
  /** The branch, or the first letters of the commit if there is none. */
  readonly branch: string;
  /** What `git status --short` lists, a folder without a known file ending in `/`. */
  readonly changed: readonly string[];
}

type Folder = FileSystemDirectoryHandle;
type Bytes = Uint8Array<ArrayBuffer>;

const decode = (data: Uint8Array): string => new TextDecoder().decode(data);
const hexOf = (data: Uint8Array): string => Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('');

async function inflate(data: Blob | Bytes): Promise<Bytes> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A file by its path in a folder, or null if it isn't there. */
async function fileIn(folder: Folder, path: string): Promise<File | null> {
  const steps = path.split('/');
  const name = steps.pop()!;
  try {
    let at = folder;
    for (const step of steps) at = await at.getDirectoryHandle(step);
    return await (await at.getFileHandle(name)).getFile();
  } catch (error) {
    if (['NotFoundError', 'TypeMismatchError'].includes((error as Error).name)) return null;
    throw error;
  }
}
const textIn = async (folder: Folder, path: string): Promise<string | null> => (await fileIn(folder, path))?.text() ?? null;

// Objects: commits and trees

interface Pack { readonly name: string; readonly index: DataView<ArrayBuffer>; readonly offsets: readonly number[]; readonly size: number }

/** Reads commits and trees by their id, from files of their own and from packs. */
class Objects {
  readonly #git: Folder;
  /** Bytes of an id: 20 for SHA-1, 32 for SHA-256. */
  readonly #width: number;
  #packs: Promise<readonly Pack[]> | null = null;

  constructor(git: Folder, width: number) {
    this.#git = git;
    this.#width = width;
  }

  async read(id: string): Promise<Bytes> {
    const loose = await fileIn(this.#git, `objects/${id.slice(0, 2)}/${id.slice(2)}`);
    if (loose !== null) {
      const data = await inflate(loose);
      return data.subarray(data.indexOf(0) + 1);
    }
    for (const pack of await (this.#packs ??= this.#openPacks())) {
      const offset = this.#find(pack, id);
      if (offset !== null) return this.#unpack(pack, offset);
    }
    throw new Error(`Git has no object ${id}`);
  }

  async #openPacks(): Promise<readonly Pack[]> {
    let folder: Folder;
    try {
      folder = await (await this.#git.getDirectoryHandle('objects')).getDirectoryHandle('pack');
    } catch {
      return [];
    }
    const packs: Pack[] = [];
    for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) {
      if (!name.endsWith('.idx')) continue;
      const index = new DataView(await (await fileIn(folder, name))!.arrayBuffer());
      const packed = await fileIn(folder, name.replace(/idx$/, 'pack'));
      if (packed === null || index.getUint32(0) !== 0xff744f63) continue;
      const count = index.getUint32(8 + 255 * 4);
      const offsets = Array.from({ length: count }, (_, at) => this.#offsetOf(index, count, at)).sort((a, b) => a - b);
      packs.push({ name: `objects/pack/${name.replace(/idx$/, 'pack')}`, index, offsets, size: packed.size });
    }
    return packs;
  }

  /** The index has 256 counts, then all ids, their checksums, and where they are. Those far in have a larger number at the end. */
  #offsetOf(index: DataView, count: number, at: number): number {
    const start = 8 + 1024 + count * (this.#width + 4);
    const offset = index.getUint32(start + at * 4);
    return offset < 0x80000000 ? offset : Number(index.getBigUint64(start + count * 4 + (offset - 0x80000000) * 8));
  }

  #find({ index }: Pack, id: string): number | null {
    const first = Number.parseInt(id.slice(0, 2), 16);
    let [from, to] = [first === 0 ? 0 : index.getUint32(8 + (first - 1) * 4), index.getUint32(8 + first * 4)];
    while (from < to) {
      const middle = (from + to) >> 1;
      const each = hexOf(new Uint8Array(index.buffer, 8 + 1024 + middle * this.#width, this.#width));
      if (each === id) return this.#offsetOf(index, index.getUint32(8 + 255 * 4), middle);
      if (each < id) from = middle + 1;
      else to = middle;
    }
    return null;
  }

  async #unpack(pack: Pack, offset: number): Promise<Bytes> {
    // It ends where the next one begins, or before the checksum of the pack.
    const end = pack.offsets.find((each) => each > offset) ?? pack.size - this.#width;
    const data = new Uint8Array(await (await fileIn(this.#git, pack.name))!.slice(offset, end).arrayBuffer());
    const kind = (data[0]! >> 4) & 7;
    let at = 0;
    while (data[at++]! & 128);
    if (kind === 6) {
      // A change of an object that is so far before it.
      let back = data[at]! & 127;
      while (data[at++]! & 128) back = (back + 1) * 128 + (data[at]! & 127);
      return applyDelta(await this.#unpack(pack, offset - back), await inflate(data.subarray(at)));
    }
    if (kind === 7) return applyDelta(await this.read(hexOf(data.subarray(at, at + this.#width))), await inflate(data.subarray(at + this.#width)));
    return inflate(data.subarray(at));
  }
}

/** A delta copies parts of what it is based on, and adds new ones. */
function applyDelta(base: Bytes, delta: Bytes): Bytes {
  let at = 0;
  const size = (): number => {
    let [value, shift] = [0, 0];
    for (;;) {
      const byte = delta[at++]!;
      value += (byte & 127) * 2 ** shift;
      shift += 7;
      if (byte < 128) return value;
    }
  };
  size();
  const result = new Uint8Array(size());
  let to = 0;
  while (at < delta.length) {
    const what = delta[at++]!;
    let part = delta.subarray(at, at + what);
    if (what & 128) {
      let [from, length] = [0, 0];
      for (let bit = 0; bit < 4; bit++) if (what & (1 << bit)) from += delta[at++]! * 2 ** (8 * bit);
      for (let bit = 0; bit < 3; bit++) if (what & (16 << bit)) length += delta[at++]! * 2 ** (8 * bit);
      part = base.subarray(from, from + (length || 0x10000));
    } else at += what;
    result.set(part, to);
    to += part.length;
  }
  return result;
}

// What git knows of the files

interface Entry { readonly id: string; readonly mode: number; readonly size: number; /** In whole seconds. */ readonly changed: number; /** Where two branches don't fit together. */ readonly isTorn: boolean; /** Git was told not to look at it. */ readonly isLeft: boolean }

interface Index {
  readonly entries: ReadonlyMap<string, Entry>;
  /** The id of the folder that it would make as a commit, if nothing was added since. */
  readonly tree: string | null;
}

function readIndex(data: ArrayBuffer, width: number): Index {
  const view = new DataView(data);
  const bytes = new Uint8Array(data);
  const [version, count] = [view.getUint32(4), view.getUint32(8)];
  const entries = new Map<string, Entry>();
  let at = 12;
  let path = '';
  for (let index = 0; index < count; index++) {
    const start = at;
    const flags = view.getUint16(start + 40 + width);
    const more = flags & 0x4000 ? view.getUint16(start + 42 + width) : 0;
    at = start + 42 + width + (flags & 0x4000 ? 2 : 0);
    let kept = '';
    if (version === 4) {
      // The path says how much of the one before it falls away at the end.
      let less = bytes[at]! & 127;
      while (bytes[at++]! & 128) less = (less + 1) * 128 + (bytes[at]! & 127);
      const before = new TextEncoder().encode(path);
      kept = decode(before.subarray(0, before.length - less));
    }
    const end = bytes.indexOf(0, at);
    path = kept + decode(bytes.subarray(at, end));
    // Each is a multiple of 8 bytes long, with at least one zero.
    at = version === 4 ? end + 1 : start + ((end - start + 8) & ~7);
    entries.set(path, {
      id: hexOf(bytes.subarray(start + 40, start + 40 + width)), mode: view.getUint32(start + 24), size: view.getUint32(start + 36), changed: view.getUint32(start + 8),
      isTorn: (flags & 0x3000) !== 0, isLeft: (flags & 0x8000) !== 0 || (more & 0x4000) !== 0,
    });
  }
  let tree: string | null = null;
  while (at < data.byteLength - width) {
    const [name, length] = [decode(bytes.subarray(at, at + 4)), view.getUint32(at + 4)];
    if (name === 'TREE') {
      const line = bytes.indexOf(10, at + 8);
      const isWhole = !decode(bytes.subarray(at + 9, line)).startsWith('-');
      if (isWhole) tree = hexOf(bytes.subarray(line + 1, line + 1 + width));
    }
    at += 8 + length;
  }
  return { entries, tree };
}

/** All files of a commit's folder, with their ids. */
async function filesOf(objects: Objects, tree: string, width: number, inside = '', all = new Map<string, string>()): Promise<ReadonlyMap<string, string>> {
  const data = await objects.read(tree);
  for (let at = 0; at < data.length;) {
    const end = data.indexOf(0, at);
    const [mode, ...name] = decode(data.subarray(at, end)).split(' ') as [string, ...string[]];
    const id = hexOf(data.subarray(end + 1, end + 1 + width));
    at = end + 1 + width;
    const path = inside + name.join(' ');
    if (mode === '40000') await filesOf(objects, id, width, `${path}/`, all);
    else all.set(path, `${mode} ${id}`);
  }
  return all;
}

// What is ignored

interface Rule { readonly test: RegExp; readonly isBack: boolean; readonly isFolder: boolean }

/** `inside` is the folder that the file with the rules is in, such as `art/`. */
export function readIgnore(text: string, inside = ''): readonly Rule[] {
  const plain = (each: string): string => each.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  return text.split(/\r?\n/).flatMap((line) => {
    let rule = line.replace(/(?<!\\)\s+$/, '');
    if (rule === '' || rule.startsWith('#')) return [];
    const isBack = rule.startsWith('!');
    if (isBack) rule = rule.slice(1);
    const isFolder = rule.endsWith('/');
    if (isFolder) rule = rule.slice(0, -1);
    // Without a slash inside, it holds for each folder below too.
    const isHere = rule.includes('/');
    rule = rule.replace(/^\//, '');
    const pattern = rule.replace(/\\(.)|\*\*\/|\/\*\*$|\*+|\?|\[!?[^\]]+\]|[^*?[\\]+|./g, (part: string, escaped?: string) => {
      if (escaped !== undefined) return plain(escaped);
      if (part === '**/') return '(?:.*/)?';
      if (part === '/**') return '/.+';
      if (part.startsWith('*')) return '[^/]*';
      if (part === '?') return '[^/]';
      if (part.length > 1 && part.startsWith('[')) return part.replace(/^\[!/, '[^');
      return plain(part);
    });
    return [{ test: new RegExp(`^${plain(inside)}${isHere ? '' : '(?:.*/)?'}${pattern}$`), isBack, isFolder }];
  });
}

/** The last rule that fits decides. */
export function isIgnored(rules: readonly Rule[], path: string, isFolder: boolean): boolean {
  const last = rules.findLast((rule) => (isFolder || !rule.isFolder) && rule.test.test(path));
  return last !== undefined && !last.isBack;
}

// All of it

async function idOf(data: Bytes, algorithm: 'SHA-1' | 'SHA-256'): Promise<string> {
  const head = new TextEncoder().encode(`blob ${data.length}\0`);
  const whole = new Uint8Array(head.length + data.length);
  whole.set(head);
  whole.set(data, head.length);
  return hexOf(new Uint8Array(await crypto.subtle.digest(algorithm, whole)));
}

/** With the line ends of Unix, which git has in its commits where Windows has its own in the files. */
function withUnixEnds(data: Bytes): Bytes {
  const kept = data.filter((byte, index) => byte !== 13 || data[index + 1] !== 10);
  return kept;
}

/** Null where the folder has no repository of its own that can be read. */
export async function readGit(folder: Folder): Promise<GitStatus | null> {
  let git: Folder;
  try {
    git = await folder.getDirectoryHandle('.git');
  } catch {
    // The folder can also be a part of a repository, but nobody lets the page look above it.
    return null;
  }
  const head = (await textIn(git, 'HEAD'))?.trim();
  if (head === undefined) return null;
  const isWide = /^\s*objectformat\s*=\s*sha256\s*$/im.test((await textIn(git, 'config')) ?? '');
  const [width, algorithm] = isWide ? [32, 'SHA-256'] as const : [20, 'SHA-1'] as const;
  const name = /^ref: (.+)$/.exec(head)?.[1];
  let commit: string | null = head;
  if (name !== undefined) {
    const packed = async (): Promise<string | null> => (await textIn(git, 'packed-refs'))?.split('\n').find((line) => line.endsWith(` ${name}`))?.split(' ')[0] ?? null;
    commit = (await textIn(git, name))?.trim() ?? (await packed());
  }
  const branch = name?.replace(/^refs\/heads\//, '') ?? head.slice(0, 7);
  const file = await fileIn(git, 'index');
  const { entries, tree } = file === null ? { entries: new Map<string, Entry>(), tree: null } : readIndex(await file.arrayBuffer(), width);
  const changed = new Set<string>();

  // What was added for the next commit.
  const objects = new Objects(git, width);
  const last = commit === null ? null : /^tree (\w+)/.exec(decode(await objects.read(commit)))![1]!;
  if (last === null) for (const path of entries.keys()) changed.add(path);
  else if (last !== tree) {
    const before = await filesOf(objects, last, width);
    for (const [path, { id, mode }] of entries) if (before.get(path) !== `${mode.toString(8)} ${id}`) changed.add(path);
    for (const path of before.keys()) if (!entries.has(path)) changed.add(path);
  }

  // What is different in the folder.
  const known = new Set<string>();
  for (const path of entries.keys()) for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) known.add(path.slice(0, at + 1));
  const seen = new Set<string>();
  const visit = async (at: Folder, inside: string, rules: readonly Rule[]): Promise<void> => {
    const own = await textIn(at, '.gitignore');
    const all = own === null ? rules : [...rules, ...readIgnore(own, inside)];
    for await (const [each, handle] of (at as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      const path = inside + each;
      if (handle.kind === 'directory') {
        if (each === '.git' && inside === '') continue;
        const isKnown = known.has(`${path}/`);
        if (isKnown) await visit(handle as Folder, `${path}/`, all);
        else if (!entries.has(path) && !isIgnored(all, path, true) && (await hasFiles(handle as Folder, `${path}/`, all))) changed.add(`${path}/`);
        else seen.add(path);
        continue;
      }
      const entry = entries.get(path);
      if (entry === undefined) {
        if (!isIgnored(all, path, false)) changed.add(path);
        continue;
      }
      seen.add(path);
      if (entry.isTorn) changed.add(path);
      if (entry.isLeft || changed.has(path) || (entry.mode & 0o170000) !== 0o100000) continue;
      const now = await (handle as FileSystemFileHandle).getFile();
      if (now.size === entry.size && Math.floor(now.lastModified / 1000) === entry.changed) continue;
      const data = new Uint8Array(await now.arrayBuffer());
      if ((await idOf(data, algorithm)) !== entry.id && (await idOf(withUnixEnds(data), algorithm)) !== entry.id) changed.add(path);
    }
  };
  const hasFiles = async (at: Folder, inside: string, rules: readonly Rule[]): Promise<boolean> => {
    const own = await textIn(at, '.gitignore');
    const all = own === null ? rules : [...rules, ...readIgnore(own, inside)];
    for await (const [each, handle] of (at as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      const isFolder = handle.kind === 'directory';
      if (isIgnored(all, inside + each, isFolder)) continue;
      if (!isFolder || (await hasFiles(handle as Folder, `${inside}${each}/`, all))) return true;
    }
    return false;
  };
  await visit(folder, '', readIgnore((await textIn(git, 'info/exclude')) ?? ''));
  for (const [path, { isLeft, mode }] of entries) if (!seen.has(path) && !isLeft && (mode & 0o170000) === 0o100000) changed.add(path);
  return { branch, changed: [...changed].sort() };
}
