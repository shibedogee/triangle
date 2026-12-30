/** Smaller copies of files for web servers that can send them instead, with `Content-Encoding`. */
import { deflate } from './zip.ts';

type Bytes = Uint8Array<ArrayBuffer>;

/** Browsers can't write Brotli by themselves. */
export type CompressBrotli = (data: Bytes, isText: boolean) => Promise<Bytes>;

/** What is compressed in itself, such as pictures and music. */
const COMPRESSED = /\.(png|jpe?g|webp|avif|gif|mp3|ogg|opus|m4a|aac|flac|webm|woff2?|br|gz)$/i;
const IS_TEXT = /\.(js|html|txt|map|svg|css|json|triangle|scene|prefab|sheet|wgsl|glsl|fnt)$/i;
/** Smaller files fit into one packet anyway. */
const LEAST = 1024;

/** Whether the file gets copies at all. */
export const isWorthCopies = (path: string, data: Uint8Array): boolean => data.length >= LEAST && !COMPRESSED.test(path);

/** The copies are called like the file with `.br` and `.gz` at the end, which is where web servers look for them. */
export async function addCopies(files: Map<string, Bytes>, brotli: CompressBrotli, tell: (part: number) => Promise<void>): Promise<number> {
  const wanted = [...files].filter(([path, data]) => isWorthCopies(path, data));
  const total = wanted.reduce((sum, [, { length }]) => sum + length, 0);
  let [done, count] = [0, 0];
  for (const [path, data] of wanted) {
    await tell(done / total);
    done += data.length;
    for (const [ending, small] of [['br', await brotli(data, IS_TEXT.test(path))], ['gz', await deflate(data, 'gzip')]] as const) {
      if (small.length > data.length * 0.95) continue;
      files.set(`${path}.${ending}`, small);
      count += 1;
    }
  }
  return count;
}
