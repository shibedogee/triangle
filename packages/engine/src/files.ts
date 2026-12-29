/** The files of a project without a running game, as `triangle/files`. For the editor and the export. */
export { FileError } from './runtime/files/check.ts';
export { type FileContent, type FileKind, FileNames, kindOf, readFile, type Uses } from './runtime/files/files.ts';
export { type Project, type ProjectFile, readProject } from './runtime/files/project-file.ts';
export type { NodeDef, SceneFile } from './runtime/files/scene-file.ts';
export type { AnimationDef, SheetFile, SliceDef } from './runtime/files/sheet-file.ts';
export type { LooseTile, TileChunk, TileDef, TilemapFile, TilesetFile } from './runtime/files/tile-files.ts';
