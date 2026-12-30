/** Makes files smaller for an export, with a worker that ends with it. */
import type { CompressBrotli, PackTools, Pixels } from '@triangle/export';
import type { Bytes } from '../project/store.ts';
import type { Answer, Asked } from './protocol.ts';

/** How many samples a second a file has, for the formats that are encoded. Null for others. */
export function sampleRateOf(data: Bytes): number | null {
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const text = (at: number): string => String.fromCharCode(...data.subarray(at, at + 4));
  if (data.length < 44) return null;
  // The first part of a FLAC file has the rate in 20 bits.
  if (text(0) === 'fLaC') return view.getUint32(18) >>> 12;
  if (text(0) !== 'RIFF' || text(8) !== 'WAVE') return null;
  for (let at = 12; at + 16 <= data.length; at += 8 + view.getUint32(at + 4, true) + (view.getUint32(at + 4, true) & 1)) {
    if (text(at) === 'fmt ') return view.getUint32(at + 12, true);
  }
  return null;
}

/** The samples of a sound as they are in the file, with nothing in between made up for another rate. */
async function readSound(data: Bytes): Promise<AudioBuffer | null> {
  const rate = sampleRateOf(data);
  if (rate === null) return null;
  try {
    // It takes the memory of what it reads.
    return await new OfflineAudioContext(1, 1, rate).decodeAudioData(data.slice().buffer);
  } catch {
    return null;
  }
}

/** How much Chrome loses at most at the end of Ogg Vorbis, and some more. */
const AFTER_END = 1024;

/** The samples, and some that go on in the same way: a sound that breaks off would be heard before its end. */
function goingOn(samples: Float32Array): Float32Array<ArrayBuffer> {
  const more = new Float32Array(samples.length + AFTER_END);
  more.set(samples);
  const last = samples.length - 1;
  for (let index = 1; index <= AFTER_END; index++) more[last + index] = Math.max(-1, Math.min(2 * samples[last]! - (samples[last - index] ?? samples[last]!), 1));
  return more;
}

export interface Packer extends PackTools {
  readonly compressBrotli: CompressBrotli;
  end(): void;
}

export function startPacker(): Packer {
  let worker: Worker | null = null;
  let count = 0;
  const waiting = new Map<number, { readonly done: (result: Pixels | Bytes | null) => void; readonly fail: (error: Error) => void }>();
  const failAll = (error: Error): void => {
    for (const { fail } of waiting.values()) fail(error);
    waiting.clear();
  };
  const open = (): Worker => {
    if (worker !== null) return worker;
    worker = new Worker(new URL('./pack-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      const asked = waiting.get(data.id);
      waiting.delete(data.id);
      if ('error' in data) asked?.fail(new Error(data.error));
      else asked?.done(data.result);
    };
    worker.onerror = ({ message }) => failAll(new Error(message || 'The editor’s own file for packing couldn’t be loaded'));
    return worker;
  };
  const ask = <T extends Pixels | Bytes | null>(run: Asked['run'], transfer: Transferable[] = []): Promise<T> => new Promise((done, fail) => {
    count += 1;
    waiting.set(count, { done: done as (result: Pixels | Bytes | null) => void, fail });
    open().postMessage({ id: count, run } satisfies Asked, transfer);
  });
  return {
    readPicture: (data) => ask({ kind: 'read', data }),
    encodeWebp: (pixels) => ask({ kind: 'webp', pixels }),
    async encodeVorbis(data) {
      const sound = await readSound(data);
      // What more than two channels are for is different in each format.
      if (sound === null || sound.numberOfChannels > 2 || sound.length === 0) return null;
      const channels = Array.from({ length: sound.numberOfChannels }, (_, index) => goingOn(sound.getChannelData(index)));
      // It doesn't take every rate. Then the file stays.
      const file = await ask<Bytes>({ kind: 'vorbis', channels, rate: sound.sampleRate }, channels.map(({ buffer }) => buffer)).catch(() => null);
      return file && { file, seconds: sound.duration };
    },
    compressBrotli: (data, isText) => ask({ kind: 'brotli', data, isText }),
    end() {
      worker?.terminate();
      worker = null;
      failAll(new DOMException('The export was canceled', 'AbortError'));
    },
  };
}
