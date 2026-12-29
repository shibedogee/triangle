import type { PixelSource, Texture } from '../render/types.ts';
import type { Assets } from './assets.ts';
import { current } from './running.ts';

const assets = (): Assets => current('Assets').assets;
const listOf = (paths: string | readonly string[]): readonly string[] =>
  typeof paths === 'string' ? [paths] : paths;

/**
 * The files of the project. Scripts import it as `Assets`. What a scene uses is loaded with it, so
 * this is only for files that a script picks itself.
 */
export const AssetFiles = Object.freeze({
  /** Loads files of any kind. `onProgress` is given 0 to 1. The error names all that failed. */
  load: (paths: string | readonly string[], onProgress?: (progress: number) => void): Promise<void> =>
    assets().load(listOf(paths), onProgress),
  has: (path: string): boolean => assets().has(path),
  /** An image that is loaded. Throws if it isn't. */
  texture: (path: string): Texture => assets().texture(path),
  /** What is in a JSON file that is loaded. All callers get the same object. */
  json: <T = any>(path: string): T => assets().json(path) as T,
  text: (path: string): string => assets().text(path),
  bytes: (path: string): Uint8Array => assets().bytes(path),
  /** Makes an image from pixels, for example for a generated map. */
  createTexture: (source: PixelSource): Texture => assets().createTexture(source),
  /** Frees the memory of files that nothing uses any more. */
  release: (paths: string | readonly string[]): void => assets().release(listOf(paths)),
});
