/** Packs files into a zip, with what browsers and Node have built in. */

const TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc;
});

export function checksum(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ TABLE[(crc ^ byte) & 0xff]!;
  return (crc ^ 0xffffffff) >>> 0;
}

export async function deflate(data: Uint8Array<ArrayBuffer>, format: CompressionFormat): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function inflate(data: Uint8Array<ArrayBuffer>, format: CompressionFormat): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream(format))).arrayBuffer());
}

const UTF8 = 1 << 11;

/** Fields of 1, 2 or 4 bytes, one after the other. */
function record(...fields: readonly (readonly [size: 1 | 2 | 4, value: number])[]): Uint8Array {
  const bytes = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 1) bytes.setUint8(at, value);
    else if (size === 2) bytes.setUint16(at, value, true);
    else bytes.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(bytes.buffer);
}

interface ZipOptions {
  /** All files get the same one. Default now. */
  readonly date?: Date;
  /** Paths of files that Linux and Macs should be able to start. */
  readonly programs?: readonly string[];
}

/** An ordinary file, which its owner may write and everybody may read, and one that everybody may start too. */
const [FILE, PROGRAM] = [0o100644, 0o100755];
/** The system that a file's rights are for. */
const UNIX = 3 << 8;

export async function zip(files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>, { date = new Date(), programs = [] }: ZipOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  // Zips have the time of the place where they were made, in steps of two seconds.
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  // Web servers are often in another time zone. Most programs read this one first, which is in UTC.
  const utc = record([2, 0x5455], [2, 5], [1, 1], [4, Math.floor(date.getTime() / 1000)]);
  const parts: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  let at = 0;
  const add = (...bytes: readonly Uint8Array[]): void => {
    parts.push(...bytes);
    for (const { length } of bytes) at += length;
  };
  for (const [path, data] of files) {
    const name = new TextEncoder().encode(path);
    const packed = await deflate(data, 'deflate-raw');
    // Pictures and sounds are packed already and would only grow.
    const isSmaller = packed.length < data.length;
    const body = isSmaller ? packed : data;
    const shared = [
      [2, 20],
      [2, UTF8],
      [2, isSmaller ? 8 : 0],
      [2, time],
      [2, day],
      [4, checksum(data)],
      [4, body.length],
      [4, data.length],
      [2, name.length],
      [2, utc.length],
    ] as const;
    const rights = (programs.includes(path) ? PROGRAM : FILE) * 2 ** 16;
    list.push(record([4, 0x02014b50], [2, UNIX | 20], ...shared, [2, 0], [2, 0], [2, 0], [4, rights], [4, at]), name, utc);
    add(record([4, 0x04034b50], ...shared), name, utc, body);
  }
  const start = at;
  add(...list);
  const count = files.size;
  add(record([4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count], [4, at - start], [4, start], [2, 0]));

  const all = new Uint8Array(at);
  let to = 0;
  for (const part of parts) {
    all.set(part, to);
    to += part.length;
  }
  return all;
}
