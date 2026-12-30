/** What the Export window says about a project before an export, as rows. */
import { type CheckedGame, ExportError, isNative, planAtlases, type Problem, systemOf, UnreadError } from '@triangle/export';
import { isScript } from '@triangle/scripts';
import { kindOf, type ProjectFile } from 'triangle/files';
import { apisOf } from '../project/graphics.ts';
import { nameOf } from '../project/project.ts';
import type { Trouble } from '../remedies.ts';
import { troublesOf } from '../remedies.ts';
import type { Remedy } from '../state.ts';
import { megabytes } from '../server-download.ts';
import { getRuntime, getting, openDownload, ownRuntime, runtimeName, runtimes, titleOf } from './native.ts';
import type { ExportPreset } from './presets.ts';

export interface CheckRow {
  readonly state: 'pass' | 'warn' | 'info' | 'fail';
  readonly title: string;
  readonly text?: string;
  /** Each with what helps against it. */
  readonly troubles?: readonly Trouble[];
  readonly ways?: readonly Remedy[];
}

const counted = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
const listed = (paths: readonly string[]): string => {
  const names = paths.slice(0, 3).map(nameOf);
  if (paths.length > 3) return `${names.join(', ')} and ${paths.length - 3} more`;
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
};

const LANGUAGES: Readonly<Record<string, string>> = { ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', coffee: 'CoffeeScript', dart: 'Dart' };

/** Whether the program that a native game goes into is there. */
function runtimeRow(preset: ExportPreset): CheckRow {
  const target = preset.target!;
  if (preset.runtime === 'own') {
    const program = ownRuntime.value?.runtime?.targets.find(({ id }) => id === target);
    return { state: 'pass', title: 'The runtime is on this computer', text: `${runtimeName(preset)} for ${program?.title ?? target}` };
  }
  const { place, size } = runtimes.value[target]!;
  const name = titleOf(systemOf(target));
  if (place === 'here') return { state: 'pass', title: 'The runtime is on this computer', text: `${runtimeName(preset)} for ${name}` };
  if (getting.value[target]?.progress != null) return { state: 'info', title: 'The runtime is being downloaded', text: `${runtimeName(preset)} for ${name}` };
  const about = `Triangle’s runtime for ${name} is a download of ${megabytes(size)} MB.`;
  if (place === 'none') return { state: 'info', title: 'The runtime comes from GitHub', text: about, ways: [{ label: 'Download', run: () => openDownload(target) }] };
  return { state: 'info', title: place === 'old' ? 'The runtime is out of date on this computer' : 'The runtime isn’t on this computer yet', text: about, ways: [{ label: 'Download', fixes: true, run: async () => void (await getRuntime(target)) }] };
}

const inWords = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** What a native game can't read, and what it gets instead. */
function formatRows(problems: readonly Problem[], anew: readonly string[]): readonly CheckRow[] {
  const rows: CheckRow[] = [];
  if (problems.length > 0) {
    const isFonts = problems.every(({ error }) => error instanceof UnreadError && kindOf(error.path) === 'font');
    rows.push({ state: 'fail', title: `Native games can’t read ${counted(problems.length, isFonts ? 'font' : 'file')}`, troubles: troublesOf(new ExportError(problems)) });
  }
  if (anew.length === 0) return rows;
  const kinds = (is: (path: string) => boolean): string => inWords([...new Set(anew.filter(is).map((path) => ({ webp: 'WebP', opus: 'Opus', webm: 'WebM', ogg: 'Opus' })[path.split('.').at(-1)!.toLowerCase()] ?? path.split('.').at(-1)!.toUpperCase()))]);
  const [pictures, sounds] = [kinds((path) => kindOf(path) === 'texture'), kinds((path) => kindOf(path) !== 'texture')];
  const parts = [...(pictures === '' ? [] : [`${pictures} pictures become PNG`]), ...(sounds === '' ? [] : [`${sounds} sounds ${pictures === '' ? 'become ' : ''}Ogg Vorbis`])];
  rows.push({ state: 'info', title: `${counted(anew.length, 'file')} ${anew.length === 1 ? 'is' : 'are'} written anew`, text: `${parts.join(', and ')}. The project keeps its own.` });
  return rows;
}

/** `set` changes the preset. `encodes` is how many sounds aren't compressed yet, and `anew` what a native game gets in another format. */
export function rowsOf({ warnings, unused, counts, pictures, wishes }: CheckedGame, preset: ExportPreset, file: ProjectFile, set: (change: Partial<ExportPreset>) => void, encodes: number, anew: readonly string[] = []): readonly CheckRow[] {
  const isProgram = isNative(preset);
  const about = (kind: Problem['about']): readonly Problem[] => warnings.filter((each) => each.about === kind);
  /** One row for all problems of a kind, or that there are none. */
  const row = (problems: readonly Problem[], good: string, text: string, bad: (count: number) => string): CheckRow => {
    if (problems.length === 0) return { state: 'pass', title: good, text };
    return { state: problems.some(({ kind }) => kind === 'error') ? 'fail' : 'warn', title: bad(problems.length), troubles: troublesOf(new ExportError(problems)) };
  };
  const scripts = [...counts.scripts.values()].reduce((sum, count) => sum + count, 0);
  const languages = new Set([...counts.scripts.keys()].map((ending) => LANGUAGES[ending] ?? ending)).size;
  const start = preset.startScene ?? file.startScene;
  const broken = about('scripts');
  const rows: CheckRow[] = [
    ...(isProgram ? [runtimeRow(preset)] : []),
    broken.some(({ kind }) => kind === 'error')
      ? row(broken, '', '', () => 'Not all scripts build')
      : row(broken, 'All scripts build', scripts === 0 ? 'The project has none' : `${counted(scripts, 'script')} in ${counted(languages, 'language')}, 0 errors`, (count) => counted(count, 'warning about scripts', 'warnings about scripts')),
    row(about('start'), 'Start scene exists', start, () => 'The game has no start scene'),
    row(about('files'), 'Every referenced asset is in the project', counted(counts.files, 'file'), (count) => (count === 1 ? 'A file has a problem' : `${count} files have problems`)),
  ];
  rows.push(...formatRows(about('formats'), anew));
  const clips = Object.keys(file.audio?.clips ?? {}).length;
  const silent = about('sounds');
  if (silent.length > 0) rows.push(row(silent, '', '', (count) => (count === 1 ? 'Missing audio clip' : `${count} missing audio clips`)));
  else if (clips > 0) rows.push({ state: 'pass', title: 'Every audio clip is in the project', text: counted(clips, 'clip') });
  // Safari learned it with version 18.4.
  if (!isProgram && encodes > 0 && (preset.audio ?? 'vorbis') === 'vorbis') rows.push({ state: 'info', title: 'Ogg Vorbis needs Safari 18.4 or newer', text: `Older ones play ${counted(encodes, 'clip')} without sound. All other browsers know it.`, ways: [{ label: 'Keep the original files', fixes: true, run: () => set({ audio: 'keep' }) }] });
  if (counts.shaders > 0) {
    const apis = preset.renderer === undefined || preset.renderer === 'auto' ? (preset.renderer === 'auto' ? ['webgpu', 'webgl2'] : apisOf(file)) : [preset.renderer];
    const names = isProgram ? (preset.runtime === 'own' ? 'the runtime' : 'Vulkan and OpenGL') : apis.map((api) => (api === 'webgpu' ? 'WebGPU' : 'WebGL2')).join(' and ');
    rows.push(row(about('shaders'), `Shaders work on ${names}`, counted(counts.shaders, 'shader'), (count) => (count === 1 ? 'A shader has a mistake' : `Shaders have ${count} mistakes`)));
  }
  // Scripts are never in an export if nothing uses them, since no name that is put together finds one.
  const files = unused.filter((path) => !isScript(path));
  const idle = unused.filter(isScript);
  const [them, their] = files.length === 1 ? ['it', 'its name'] : ['them', 'their names'];
  if (files.length > 0 && preset.onlyUsed !== true) {
    rows.push({ state: 'info', title: `Nothing names ${counted(files.length, 'file')}`, text: `${listed(files)} ${files.length === 1 ? 'is' : 'are'} in the export all the same, since a script may put ${their} together.`, ways: [{ label: `Leave ${them} out`, fixes: true, run: () => set({ onlyUsed: true }) }] });
  } else if (files.length > 0) {
    rows.push({ state: 'warn', title: `${counted(files.length, 'file')} left out`, text: `Nothing names ${listed(files)}. If a script puts ${their} together, the game can’t find ${them}.`, ways: [{ label: `Put ${them} back in`, fixes: true, run: () => set({ onlyUsed: undefined }) }] });
  }
  if (idle.length > 0) rows.push({ state: 'info', title: `Nothing uses ${counted(idle.length, 'script')}`, text: `${listed(idle)} ${idle.length === 1 ? 'is' : 'are'} not in the export.` });
  rows.push(row(about('input'), 'Input actions have bindings', counts.actions === 0 ? 'The project has none' : counted(counts.actions, 'action'), (count) => counted(count, 'input action without a binding', 'input actions without a binding')));

  const largest = (sizes: Iterable<{ readonly width: number; readonly height: number }>) => [...sizes].reduce<{ width: number; height: number } | null>((most, each) => (most === null || each.width * each.height > most.width * most.height ? each : most), null);
  const atlas = (preset.atlases ?? true) ? largest(planAtlases(pictures, wishes)) : null;
  const picture = largest(pictures.values());
  const [what, size] = atlas !== null && atlas.width * atlas.height >= (picture?.width ?? 0) * (picture?.height ?? 0) ? ['atlas', atlas] : ['picture', picture];
  rows.push(row(about('textures'), 'Textures fit the size limit', size === null ? 'The project has none' : `Largest ${what} ${size.width} × ${size.height}`, (count) => (count === 1 ? 'A texture is very large' : `${count} textures are very large`)));
  return rows;
}
