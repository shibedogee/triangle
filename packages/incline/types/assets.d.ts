import type { AssetPath } from './names.js';
import type { Texture } from './graphics.js';

/** Raw pixels: red, green, blue and alpha, one byte each, the top row first. */
export interface PixelSource {
  /** Pixels. */
  readonly width: number;
  /** Pixels. */
  readonly height: number;
  /** Four bytes for each pixel. Alpha isn't multiplied into the colors. */
  readonly data: Uint8Array | Uint8ClampedArray;
}

/**
 * The files of the project. What a scene uses is loaded with it, so this is only for files that a
 * script picks itself.
 */
export declare const Assets: {
  /** Loads files of any kind. `onProgress` is given 0 to 1. The error names all that failed. */
  load(paths: AssetPath | readonly AssetPath[], onProgress?: (progress: number) => void): Promise<void>;
  /** Whether a file is loaded. */
  has(path: AssetPath): boolean;
  /**
   * An image that is loaded, or `camera:` and a name for what a camera draws on its texture. Throws if there
   * is none.
   */
  texture(path: AssetPath): Texture;
  /** What is in a JSON file that is loaded. All callers get the same object. */
  json<T = any>(path: AssetPath): T;
  /** What is in a text file that is loaded. */
  text(path: AssetPath): string;
  /** The bytes of a file that is loaded. */
  bytes(path: AssetPath): Uint8Array;
  /** Makes an image from pixels, for example for a generated map. */
  createTexture(source: PixelSource): Texture;
  /** Frees the memory of files. Those that the scene still uses are freed after it. */
  release(paths: AssetPath | readonly AssetPath[]): void;
};
