import type { ExportPreset } from 'triangle/files';
import type { CompressBrotli } from './copies.ts';
import type { ExportOptions } from './index.ts';
import type { NativeExportOptions } from './native-export.ts';
import type { PackTools } from './pack.ts';

/** What each project begins with, until it has presets of its own. */
export const FIRST_PRESETS: readonly ExportPreset[] = [
  { name: 'Release' },
  { name: 'Debug', minify: false, sourceMaps: true, atlases: false, webp: false, audio: 'keep', compression: 'none' },
  { name: 'Kiosk', renderer: 'webgl2', canvas: 'fixed' },
  { name: 'Windows', target: 'windows-x64' },
  { name: 'Linux', target: 'linux-x64' },
];

/** What a file is called after a project, without an ending. */
export const fileNameOf = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'project';

export type Make = NonNullable<ExportPreset['make']>;
const MAKES = { web: ['html', 'zip', 'folder'], native: ['zip', 'program', 'folder'] } as const;

/** Whether it makes a program instead of a page. */
export const isNative = ({ target = 'web' }: ExportPreset): boolean => target !== 'web';
/** What it can make, beginning with what is usual. */
export const makesOf = (preset: ExportPreset): readonly Make[] => MAKES[isNative(preset) ? 'native' : 'web'];
export const makeOf = (preset: ExportPreset): Make => {
  const makes = makesOf(preset);
  return makes.find((each) => each === preset.make) ?? makes[0]!;
};
/** The system that a target is for, such as `windows`, or `web`. */
export const systemOf = (target = 'web'): string => target.split('-')[0]!.toLowerCase();

/** What a program may be called on every system. */
export function programNameOf(title: string, ending: string): string {
  // Windows' own programs have names that people read, and those for a terminal have none with spaces.
  if (ending === '') return fileNameOf(title);
  const name = title.replaceAll(/[\\/:*?"<>|\0-\x1f]+/g, ' ').replaceAll(/ +/g, ' ').replace(/^[ .]+|[ .]+$/g, '');
  return `${name === '' || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? 'Game' : name}${ending}`;
}

/** The name of the file or the folder that a preset makes, by the name of the project. `suffix` comes before its ending. */
export function outputNameOf(preset: ExportPreset, project: string, suffix = ''): string {
  const [make, system] = [makeOf(preset), systemOf(preset.target)];
  const ending = { html: '.html', zip: '.zip', folder: '', program: system === 'windows' ? '.exe' : '' }[make];
  if (preset.file !== undefined) return `${preset.file}${suffix}${ending}`;
  if (make === 'program') return programNameOf(`${project}${suffix}`, ending);
  return `${fileNameOf(project)}${system === 'web' ? '' : `-${system}`}${suffix}${ending}`;
}

/** What not every place can do that exports games. What is missing is left out of the export. */
interface Tools {
  readonly pack?: PackTools;
  readonly brotli?: CompressBrotli;
}

/** What web pages and native games have in common. */
function commonOf(preset: ExportPreset): Pick<ExportOptions, 'title' | 'icon' | 'startScene' | 'pauseWhenHidden' | 'fullscreen' | 'debug' | 'minify' | 'onlyUsedFiles'> {
  const { title, icon, startScene, pauseWhenHidden } = preset;
  return {
    ...(title !== undefined && { title }),
    ...(icon !== undefined && { icon }),
    ...(startScene !== undefined && { startScene }),
    ...(pauseWhenHidden !== undefined && { pauseWhenHidden }),
    fullscreen: preset.fullscreen ?? true,
    // Whoever looks for mistakes wants both.
    debug: preset.sourceMaps ?? false,
    minify: preset.minify ?? true,
    onlyUsedFiles: preset.onlyUsed ?? false,
  };
}

/** The settings of a preset for `exportGame`. */
export function optionsOf(preset: ExportPreset, { pack, brotli }: Tools): Partial<ExportOptions> {
  const { renderer, noSupport, canvas, loadingImage, atlases = true, webp = true, audio = 'vorbis', compression = 'copies' } = preset;
  const isPage = makeOf(preset) === 'html';
  return {
    ...commonOf(preset),
    shape: isPage ? 'html' : 'folder',
    ...(renderer !== undefined && { renderer }),
    ...(noSupport !== undefined && { noSupport }),
    ...(canvas !== undefined && { canvas }),
    ...(loadingImage !== undefined && { loadingImage }),
    sourceMap: preset.sourceMaps ?? false,
    ...(pack !== undefined && { pack: { tools: pack, atlases, webp, vorbis: audio === 'vorbis' } }),
    ...(brotli !== undefined && !isPage && compression === 'copies' && { copies: brotli }),
  };
}

/** The settings of a preset for `exportNative`. */
export function nativeOptionsOf(preset: ExportPreset, { pack }: Pick<Tools, 'pack'> = {}): Partial<NativeExportOptions> & Pick<NativeExportOptions, 'target'> {
  const { target = '', startsFullscreen = false, atlases = true, audio = 'vorbis' } = preset;
  return { ...commonOf(preset), target, startsFullscreen, ...(pack !== undefined && { pack: { tools: pack, atlases, webp: false, vorbis: audio === 'vorbis' } }) };
}
