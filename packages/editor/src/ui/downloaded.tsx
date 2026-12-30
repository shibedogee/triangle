import { megabytes } from '../server-download.ts';

/** How far a download is. The server unpacks what it has got at the end. */
export const Downloaded = ({ name, progress: [bytes, all] }: { name: string; progress: readonly [bytes: number, all: number] }) => (
  <label class="downloaded"><progress max={all} value={bytes} aria-label={`Download of ${name}`} /><span class="mono mut">{bytes < all ? `${megabytes(bytes)} of ${megabytes(all)} MB` : 'Unpacking…'}</span></label>
);
