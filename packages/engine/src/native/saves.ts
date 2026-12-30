import type { SaveInfo, SaveRecord, SaveStore, SettingStore } from '../runtime/save.ts';
import { fromBytes, toBytes } from './clone.ts';
import { decodeUtf8, encodeUtf8 } from './utf8.ts';

const START = 'save-';
const SETTINGS = 'settings';
/** Longer names of files don't work everywhere. */
const LONGEST = 120;

/** A name for a file. Some systems don't tell `A` from `a`, so only small letters stay as they are. */
export function fileFor(slot: string): string {
  const bytes = Array.from(encodeUtf8(slot));
  const name = bytes.map((byte) => (/[a-z0-9]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `_${byte.toString(16).padStart(2, '0')}`)).join('');
  if (name.length <= LONGEST) return START + name;
  // FNV-1a, so that two long names that begin the same don't share a file.
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return `${START}${name.slice(0, LONGEST)}.${hash.toString(16).padStart(16, '0')}`;
}

function load(name: string): Uint8Array<ArrayBuffer> | null {
  const size = nativeSavedSize(name);
  if (size < 0) return null;
  const bytes = new Uint8Array(size);
  if (nativeLoad(name, bytes) === 0) throw new Error(`"${name}" can’t be read`);
  return bytes;
}

/** Keeps each saved game in a file of its own. The game's file says which folder they are in. */
export class NativeSaves implements SaveStore {
  async put({ data, ...info }: SaveRecord): Promise<void> {
    const [head, body] = [toBytes(info), toBytes(data)];
    const bytes = new Uint8Array(4 + head.length + body.length);
    new DataView(bytes.buffer).setUint32(0, head.length, true);
    bytes.set(head, 4);
    bytes.set(body, 4 + head.length);
    if (nativeSave(fileFor(info.slot), bytes) === 0) throw new Error(`"${info.slot}" can’t be saved. The disk may be full`);
  }

  #info(bytes: Uint8Array): SaveInfo {
    const length = new DataView(bytes.buffer).getUint32(0, true);
    return fromBytes(bytes.subarray(4, 4 + length)) as SaveInfo;
  }

  async get(slot: string): Promise<SaveRecord | null> {
    const bytes = load(fileFor(slot));
    if (bytes === null) return null;
    const info = this.#info(bytes);
    return { ...info, data: fromBytes(bytes.subarray(4 + new DataView(bytes.buffer).getUint32(0, true))) };
  }

  async remove(slot: string): Promise<void> {
    nativeRemove(fileFor(slot));
  }

  async list(): Promise<SaveInfo[]> {
    return nativeList()
      .split('\n')
      .filter((name) => name.startsWith(START))
      .flatMap((name) => {
        try {
          return this.#info(load(name)!);
        } catch (error) {
          console.warn(`The saved game in "${name}" is damaged`, error);
          return [];
        }
      });
  }
}

/** Keeps settings in one file, which is written at the end of a frame that has changed one. */
export class NativeSettings implements SettingStore {
  readonly #values = new Map<string, string>();
  #changed = false;

  constructor() {
    try {
      const bytes = load(SETTINGS);
      if (bytes !== null) this.#values = new Map(Object.entries(JSON.parse(decodeUtf8(bytes)) as Record<string, string>));
    } catch (error) {
      console.warn('The settings are damaged, so the game begins with its own', error);
    }
  }

  getItem(name: string): string | null {
    return this.#values.get(name) ?? null;
  }

  setItem(name: string, value: string): void {
    if (this.#values.get(name) === value) return;
    this.#values.set(name, value);
    this.#changed = true;
  }

  removeItem(name: string): void {
    if (this.#values.delete(name)) this.#changed = true;
  }

  write(): void {
    if (!this.#changed) return;
    this.#changed = false;
    if (nativeSave(SETTINGS, encodeUtf8(JSON.stringify(Object.fromEntries(this.#values)))) === 0) console.warn('The settings can’t be saved. The disk may be full');
  }
}
