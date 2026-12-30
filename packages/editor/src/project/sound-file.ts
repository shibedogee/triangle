/** What the first bytes of a sound file say, so that a list of sounds needn't read all of them. */

export interface SoundFacts {
  /** Null if only reading all of the file would tell. */
  readonly seconds: number | null;
  /** Samples per second. */
  readonly rate: number;
  readonly channels: number;
}

const nameAt = (bytes: Uint8Array, at: number, length = 4): string => String.fromCharCode(...bytes.subarray(at, at + length));

function wav(view: DataView, bytes: Uint8Array): SoundFacts | null {
  let format: { readonly rate: number; readonly channels: number; readonly perSecond: number } | null = null;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const [name, size] = [nameAt(bytes, at), view.getUint32(at + 4, true)];
    if (name === 'fmt ' && at + 24 <= bytes.length) format = { channels: view.getUint16(at + 10, true), rate: view.getUint32(at + 12, true), perSecond: view.getUint32(at + 16, true) };
    // A program that writes while it records may never put in the size.
    if (name === 'data') return format && { seconds: Math.min(size, bytes.length - at - 8) / format.perSecond, rate: format.rate, channels: format.channels };
    at += 8 + size + (size % 2);
  }
  return null;
}

/** Ogg Vorbis and Opus. The last page says how many samples there are. */
function ogg(view: DataView, bytes: Uint8Array): SoundFacts | null {
  const first = 27 + bytes[26]!;
  const isOpus = nameAt(bytes, first, 8) === 'OpusHead';
  if (!isOpus && nameAt(bytes, first + 1, 6) !== 'vorbis') return null;
  const [channels, rate, skipped] = isOpus ? [bytes[first + 9]!, 48_000, view.getUint16(first + 10, true)] : [bytes[first + 11]!, view.getUint32(first + 12, true), 0];
  for (let at = bytes.length - 27; at > first; at--) {
    if (bytes[at] === 79 && nameAt(bytes, at) === 'OggS') return { seconds: (Number(view.getBigInt64(at + 6, true)) - skipped) / rate, rate, channels };
  }
  return null;
}

function flac(view: DataView, bytes: Uint8Array): SoundFacts {
  // 20 bits, 3, 5 and 36, one after the other.
  const bits = view.getUint32(18);
  const rate = bits >>> 12;
  const samples = (bytes[21]! & 15) * 2 ** 32 + view.getUint32(22);
  return { seconds: samples === 0 ? null : samples / rate, rate, channels: ((bits >>> 9) & 7) + 1 };
}

const MP3_RATES = [44_100, 48_000, 32_000] as const;

function mp3(bytes: Uint8Array): SoundFacts | null {
  // Titles and pictures come first.
  const from = nameAt(bytes, 0, 3) === 'ID3' ? 10 + bytes.subarray(6, 10).reduce((sum, each) => sum * 128 + each, 0) : 0;
  for (let at = from; at + 4 < Math.min(bytes.length, from + 8192); at++) {
    if (bytes[at] !== 0xff || (bytes[at + 1]! & 0xe0) !== 0xe0) continue;
    const [version, rate] = [(bytes[at + 1]! >> 3) & 3, MP3_RATES[(bytes[at + 2]! >> 2) & 3]];
    if (version === 1 || rate === undefined) continue;
    return { seconds: null, rate: version === 3 ? rate : version === 2 ? rate / 2 : rate / 4, channels: bytes[at + 3]! >> 6 === 3 ? 1 : 2 };
  }
  return null;
}

/** Null if it isn't a kind of file that this knows. */
export function readSoundFacts(bytes: Uint8Array): SoundFacts | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const name = nameAt(bytes, 0);
  const facts = name === 'RIFF' ? wav(view, bytes) : name === 'OggS' ? ogg(view, bytes) : name === 'fLaC' ? flac(view, bytes) : mp3(bytes);
  return facts !== null && facts.rate > 0 && (facts.seconds === null || facts.seconds >= 0) ? facts : null;
}

/** As a list has it: 0.38, or 2:14 from ten seconds on. */
export const asLength = (seconds: number): string => (seconds < 9.995 ? seconds.toFixed(2) : `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`);
