/** Puts games, and what a runtime needs, into its program, as `TriangleInside` in packages/native/include/triangle_native.h says. */
import { packFiles } from './native.ts';
import { encode } from './texts.ts';
import { deflate } from './zip.ts';

const MARK = encode('triangle inside\0');
/** What is behind the mark, in bytes from its start. */
const PLACES = { game: 16, parts: 24 } as const;

function marksIn(program: Uint8Array): number[] {
  const marks: number[] = [];
  for (let at = program.indexOf(MARK[0]!); at >= 0; at = program.indexOf(MARK[0]!, at + 1)) if (MARK.every((byte, index) => program[at + index] === byte)) marks.push(at);
  return marks;
}

export const canHaveInside = (program: Uint8Array): boolean => marksIn(program).length > 0;

/** Puts a pack at the end of a program. */
export function putInside(program: Uint8Array, what: keyof typeof PLACES, pack: Uint8Array): Uint8Array<ArrayBuffer> {
  const marks = marksIn(program);
  if (marks.length !== 1) throw new Error(`A program needs one mark for what is inside of it, and this one has ${marks.length}`);
  // Numbers in a pack can be read where they are, if it begins at such a place too.
  const place = Math.ceil(program.length / 16) * 16;
  const whole = new Uint8Array(place + pack.length);
  whole.set(program);
  whole.set(pack, place);
  const view = new DataView(whole.buffer);
  const at = marks[0]! + PLACES[what];
  if (view.getBigUint64(at, true) !== 0n) throw new Error(what === 'game' ? 'This program has a game inside already' : 'This program has its files inside already');
  view.setBigUint64(at, BigInt(place), true);
  return whole;
}

const hexOf = (bytes: ArrayBuffer): string => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');

/** The files of a runtime, which `triangle_unpack` takes apart again. */
export async function packParts(files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>): Promise<Uint8Array<ArrayBuffer>> {
  const packed = new Map<string, Uint8Array>();
  const hashes: string[] = [];
  for (const [path, data] of files) {
    const body = await deflate(data, 'deflate');
    const whole = new Uint8Array(8 + body.length);
    new DataView(whole.buffer).setBigUint64(0, BigInt(data.length), true);
    whole.set(body, 8);
    packed.set(path, whole);
    hashes.push(`${path} ${hexOf(await crypto.subtle.digest('SHA-256', data))}`);
  }
  // This is the name of the folder that they are unpacked into, so that others with the same files share it.
  const id = hexOf(await crypto.subtle.digest('SHA-256', encode(hashes.sort().join('\n')))).slice(0, 32);
  return packFiles({ id, title: '', version: '', width: 0, height: 0 }, packed);
}
