/** What the editor and the worker that makes files smaller say to each other. */
import type { Pixels } from '@triangle/export';
import type { Bytes } from '../project/store.ts';

export interface Asked {
  readonly id: number;
  readonly run:
    | { readonly kind: 'read'; readonly data: Bytes }
    | { readonly kind: 'webp'; readonly pixels: Pixels }
    | { readonly kind: 'vorbis'; readonly channels: readonly Float32Array[]; readonly rate: number }
    | { readonly kind: 'brotli'; readonly data: Bytes; readonly isText: boolean };
}

export type Answer = { readonly id: number } & ({ readonly result: Pixels | Bytes | null } | { readonly error: string });
