/** Makes files smaller with encoders that are WebAssembly. Runs in browsers, their workers and Node. */

type Name = 'vorbis' | 'webp' | 'brotli';
type Bytes = Uint8Array<ArrayBuffer>;

interface Exports {
  readonly memory: WebAssembly.Memory;
  readonly malloc: (size: number) => number;
  readonly free: (address: number) => void;
  /** Gives the size of what `result` has, or 0 if it didn't work. */
  readonly encode: (...values: readonly number[]) => number;
  readonly result: () => number;
}

// Written out, so that bundlers find the files.
const ADDRESSES: Readonly<Record<Name, () => URL>> = {
  vorbis: () => new URL('../dist/vorbis.wasm', import.meta.url),
  webp: () => new URL('../dist/webp.wasm', import.meta.url),
  brotli: () => new URL('../dist/brotli.wasm', import.meta.url),
};

async function read(url: URL): Promise<BufferSource> {
  if (url.protocol === 'file:') return (await import(/* @vite-ignore */ 'node:fs/promises')).readFile(url) as Promise<Bytes>;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The editor’s own file ${url.pathname} is missing (${response.status})`);
  return response.arrayBuffer();
}

const open = new Map<Name, Promise<Exports>>();

function load(name: Name): Promise<Exports> {
  let loading = open.get(name);
  if (loading === undefined) {
    loading = (async () => {
      // They ask for nothing but memory and for ways to end the program or to print.
      const nothing = new Proxy({}, { get: () => () => 0 });
      const { instance } = await WebAssembly.instantiate(await read(ADDRESSES[name]()), { env: nothing, wasi_snapshot_preview1: nothing });
      const exports = instance.exports as unknown as Exports & { readonly _initialize?: () => void };
      exports._initialize?.();
      return exports;
    })();
    open.set(name, loading);
    loading.catch(() => open.delete(name));
  }
  return loading;
}

async function encode(name: Name, input: Uint8Array, call: (exports: Exports, at: number) => number): Promise<Bytes> {
  const exports = await load(name);
  const at = exports.malloc(Math.max(input.length, 1));
  if (at === 0) throw new RangeError('There is not enough memory');
  try {
    new Uint8Array(exports.memory.buffer).set(input, at);
    const size = call(exports, at);
    if (size === 0) throw new Error(`The encoder for ${name} can’t take this`);
    return new Uint8Array(exports.memory.buffer).slice(exports.result(), exports.result() + size);
  } finally {
    exports.free(at);
  }
}

/** An Ogg Vorbis file with these channels, each with the same number of samples. `quality` goes from -1 to 10. */
export async function encodeVorbis(channels: readonly Float32Array[], sampleRate: number, quality: number): Promise<Bytes> {
  const count = channels[0]!.length;
  const all = new Float32Array(count * channels.length);
  channels.forEach((samples, index) => all.set(samples, index * count));
  return encode('vorbis', new Uint8Array(all.buffer), (exports, at) => exports.encode(at, channels.length, count, sampleRate, quality / 10));
}

/** The largest width and height that WebP has. */
export const MOST_WEBP_PIXELS = 16_383;

/**
 * A WebP file that looks exactly the same. `pixels` are RGBA with 8 bits each, not multiplied with alpha. Only the
 * color of what is fully transparent can change. `effort` goes from 0 to 9.
 */
export const encodeWebp = (pixels: Uint8Array | Uint8ClampedArray, width: number, height: number, effort = 7): Promise<Bytes> =>
  encode('webp', new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.length), (exports, at) => exports.encode(at, width, height, effort));

/** The same bytes as web servers send them with `Content-Encoding: br`. `quality` goes from 0 to 11. */
export const compressBrotli = (data: Uint8Array, quality = 11, isText = false): Promise<Bytes> =>
  encode('brotli', data, (exports, at) => exports.encode(at, data.length, quality, Number(isText)));
