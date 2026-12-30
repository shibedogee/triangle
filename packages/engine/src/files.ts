/** The files of a project without a running game, as `triangle/files`. For the editor and the export. */
export { LoadError, NameError, type Unknown } from './errors.ts';
export { FileError, Place } from './runtime/files/check.ts';
export { alwaysShown, type AspectRules, CROP_LIMIT, fitPicture, type FittedPicture, MOST_CROP, type PictureSize, pictureOn } from './runtime/aspect.ts';
export { asDrawOrder, DRAW_ORDERS } from './runtime/draw-order.ts';
export { type CameraTextureDef, isLiveTexture, liveTextureName, MOST_LIVE_PIXELS } from './runtime/live-texture.ts';
export { type FileContent, type FileKind, FileNames, kindOf, readFile, type Uses } from './runtime/files/files.ts';
export { type AxisActionDef, type ButtonActionDef, type ExportPreset, LANGUAGES, type InputAction, type LayerDef, type PackedFile, type Project, type ProjectFile, leadsTo, readProject, type ScriptLanguage } from './runtime/files/project-file.ts';
export type { BodyJointDef } from './runtime/files/body-file.ts';
export type { NodeDef, NodeType, SceneFile } from './runtime/files/scene-file.ts';
export type { AnimationDef, SheetFile, SliceDef } from './runtime/files/sheet-file.ts';
export { hasSetting, isUiType, UI_SETTINGS, UI_TYPES, type UiSettings, type UiType } from './runtime/ui/settings.ts';
export type { LooseTile, TileChunk, TileDef, TilemapFile, TilesetFile } from './runtime/files/tile-files.ts';
export { type RendererPreference, SPRITES_PER_BATCH } from './render/types.ts';
export { type Tempo, TempoMap } from './audio/tempo.ts';
