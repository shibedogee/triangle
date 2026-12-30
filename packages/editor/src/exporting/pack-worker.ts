/** Makes pictures, sounds and copies of files smaller, beside the editor, so that this goes on. */
import { compressBrotli, encodeVorbis, encodeWebp } from '@triangle/codecs';
import type { Answer, Asked } from './protocol.ts';
import { isSame, readPixels } from './pixels.ts';

/** From -1 to 10. */
const VORBIS_QUALITY = 5;
/** The last step takes ten times as long, for 2 %. */
const BROTLI_QUALITY = 10;

async function answer({ run }: Asked): Promise<Extract<Answer, { readonly result: unknown }>['result']> {
  switch (run.kind) {
    case 'read': return readPixels(run.data);
    case 'webp': {
      const file = await encodeWebp(run.pixels.data, run.pixels.width, run.pixels.height);
      // Looking at it once more costs little, and then nobody has to trust it.
      const read = await readPixels(file);
      return read !== null && isSame(run.pixels, read) ? file : null;
    }
    case 'vorbis': return encodeVorbis(run.channels, run.rate, VORBIS_QUALITY);
    case 'brotli': return compressBrotli(run.data, BROTLI_QUALITY, run.isText);
  }
}

addEventListener('message', ({ data }: MessageEvent<Asked>) => {
  const { id } = data;
  answer(data).then(
    (result) => {
      const buffer = result === null ? null : 'width' in result ? result.data.buffer : result.buffer;
      postMessage({ id, result } satisfies Answer, { transfer: buffer === null ? [] : [buffer as ArrayBuffer] });
    },
    (error: unknown) => postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies Answer),
  );
});
