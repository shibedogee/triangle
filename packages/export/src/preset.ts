import type { ExportPreset } from 'triangle/files';
import type { CompressBrotli } from './copies.ts';
import type { ExportOptions } from './index.ts';
import type { PackTools } from './pack.ts';

/** What each project begins with, until it has presets of its own. */
export const FIRST_PRESETS: readonly ExportPreset[] = [
  { name: 'Release' },
  { name: 'Debug', minify: false, sourceMaps: true, atlases: false, webp: false, audio: 'keep', compression: 'none' },
  { name: 'Kiosk', renderer: 'webgl2', canvas: 'fixed' },
];

/** What a file is called after a project, without an ending. */
export const fileNameOf = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'project';

/** What not every place can do that exports games. What is missing is left out of the export. */
interface Tools {
  readonly pack?: PackTools;
  readonly brotli?: CompressBrotli;
}

/** The settings of a preset for `exportGame`. */
export function optionsOf(preset: ExportPreset, { pack, brotli }: Tools): Partial<ExportOptions> {
  const { make = 'html', title, icon, startScene, renderer, noSupport, canvas, loadingImage, pauseWhenHidden, minify = true } = preset;
  const { atlases = true, webp = true, audio = 'vorbis', compression = 'copies' } = preset;
  return {
    shape: make === 'html' ? 'html' : 'folder',
    ...(title !== undefined && { title }),
    ...(icon !== undefined && { icon }),
    ...(startScene !== undefined && { startScene }),
    ...(renderer !== undefined && { renderer }),
    ...(noSupport !== undefined && { noSupport }),
    ...(canvas !== undefined && { canvas }),
    ...(loadingImage !== undefined && { loadingImage }),
    ...(pauseWhenHidden !== undefined && { pauseWhenHidden }),
    fullscreen: preset.fullscreen ?? true,
    // Whoever looks for mistakes wants both.
    debug: preset.sourceMaps ?? false,
    sourceMap: preset.sourceMaps ?? false,
    minify,
    onlyUsedFiles: preset.onlyUsed ?? false,
    ...(pack !== undefined && { pack: { tools: pack, atlases, webp, vorbis: audio === 'vorbis' } }),
    ...(brotli !== undefined && make !== 'html' && compression === 'copies' && { copies: brotli }),
  };
}
