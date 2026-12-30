import { decodeUtf8 } from './utf8.ts';

/** The game's files are below this address, so that the engine finds them as it does on a web server. */
export const GAME = 'game://files/';

/** What images are read into. */
export interface NativeImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

const pathOf = (url: string): string => decodeURIComponent(url.slice(GAME.length));

/** Null if the game has no such file. */
export function readGameFile(path: string): Uint8Array<ArrayBuffer> | null {
  const size = nativeFileSize(path);
  if (size < 0) return null;
  const bytes = new Uint8Array(size);
  nativeReadFile(path, bytes);
  return bytes;
}

/** Bytes with the names that a browser's `Blob` has. */
export class NativeBlob {
  readonly type: string;
  readonly #bytes: Uint8Array;

  constructor(parts: readonly (ArrayBuffer | ArrayBufferView | string | NativeBlob)[] = [], { type = '' }: { readonly type?: string } = {}) {
    this.type = type;
    const all = parts.map(toBytes);
    if (all.length === 1) this.#bytes = all[0]!;
    else {
      this.#bytes = new Uint8Array(all.reduce((sum, { length }) => sum + length, 0));
      let at = 0;
      for (const bytes of all) {
        this.#bytes.set(bytes, at);
        at += bytes.length;
      }
    }
  }

  get size(): number {
    return this.#bytes.length;
  }

  async bytes(): Promise<Uint8Array> {
    return this.#bytes.slice();
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.#bytes.slice().buffer as ArrayBuffer;
  }

  async text(): Promise<string> {
    return decodeUtf8(this.#bytes);
  }

  /** For reading only. */
  get content(): Uint8Array {
    return this.#bytes;
  }
}

function toBytes(part: ArrayBuffer | ArrayBufferView | string | NativeBlob): Uint8Array {
  if (typeof part === 'string') return new TextEncoder().encode(part);
  if (part instanceof NativeBlob) return part.content;
  return ArrayBuffer.isView(part) ? new Uint8Array(part.buffer, part.byteOffset, part.byteLength).slice() : new Uint8Array(part.slice(0));
}

/** Stands in for `fetch`, for the game's own files. A native game has no other addresses. */
export async function fetchFile(url: string): Promise<Response> {
  if (!url.startsWith(GAME)) throw new TypeError(`${url} isn’t one of the game’s files, and native games can’t load others`);
  const path = pathOf(url);
  const bytes = readGameFile(path);
  const content = bytes ?? new Uint8Array(0);
  return {
    ok: bytes !== null,
    status: bytes === null ? 404 : 200,
    url,
    headers: { get: () => null },
    text: async () => decodeUtf8(content),
    json: async () => JSON.parse(decodeUtf8(content)) as unknown,
    arrayBuffer: async () => content.buffer,
    bytes: async () => content,
    blob: async () => new NativeBlob([content]),
  } as unknown as Response;
}

interface Job {
  /** The library reads them while the job runs. */
  readonly bytes: Uint8Array;
  readonly done: () => void;
  readonly failed: (error: unknown) => void;
}

const jobs = new Map<number, Job>();
const numbers = new Float64Array(3);

/** `take` gets what is done, right after the library has told of it. */
function decode<T>(isSound: boolean, bytes: Uint8Array, take: (first: number, second: number, third: number) => T): Promise<T> {
  return new Promise((resolve, failed) => {
    const done = (): void => resolve(take(numbers[0]!, numbers[1]!, numbers[2]!));
    jobs.set(nativeDecode(isSound ? 1 : 0, bytes), { bytes, done, failed });
  });
}

export const decodeImage = (bytes: Uint8Array): Promise<NativeImage> =>
  decode(false, bytes, (width, height) => {
    const data = new Uint8Array(width * height * 4);
    nativeTakePixels(data);
    return { width, height, data };
  });

export const decodeSound = (bytes: Uint8Array): Promise<{ sound: number; length: number; channels: number }> =>
  decode(true, bytes, (sound, length, channels) => ({ sound, length, channels }));

/** Hands over what was read since the last frame. */
export function finishJobs(): void {
  for (const [number, { done, failed }] of jobs) {
    try {
      if (nativeDecoded(number, numbers) === 0) continue;
      done();
    } catch (error) {
      failed(error);
    }
    jobs.delete(number);
  }
}

/** Cuts a rectangle out of an image. */
export function cutImage({ width, data }: NativeImage, [left, top, wide, high]: readonly [number, number, number, number]): NativeImage {
  const cut = new Uint8Array(wide * high * 4);
  for (let row = 0; row < high; row++) {
    const from = ((top + row) * width + left) * 4;
    cut.set(data.subarray(from, from + wide * 4), row * wide * 4);
  }
  return { width: wide, height: high, data: cut };
}
