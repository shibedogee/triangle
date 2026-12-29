import { type FileKind, kindOf } from 'triangle/files';

const KINDS: ReadonlySet<FileKind> = new Set(['texture', 'sound', 'prefab', 'scene', 'font', 'bitmapFont', 'shader', 'json', 'text']);

/** Whether a file is of a kind that Incline takes by its name. */
export const isAsset = (path: string): boolean => KINDS.has(kindOf(path));
