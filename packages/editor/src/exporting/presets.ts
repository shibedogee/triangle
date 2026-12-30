/** The ways to export a game. A project keeps them in its file once one of them was changed. */
import { computed } from '@preact/signals';
import { FIRST_PRESETS } from '@triangle/export';
import type { ExportPreset, ProjectFile } from 'triangle/files';
import { CHOICES, rendererOf } from '../project/graphics.ts';
import { fileName } from '../files.ts';
import { askName, kept, project, toast } from '../state.ts';

export type { ExportPreset } from 'triangle/files';
export type Make = NonNullable<ExportPreset['make']>;

/** By the id of the project. */
const chosen = kept<Readonly<Record<string, string>>>('export.preset', {});

const presetsOf = (file: ProjectFile): readonly ExportPreset[] => (file.export?.presets?.length ? file.export.presets : FIRST_PRESETS);
export const presets = computed(() => (project.value === null ? [] : presetsOf(project.value.settings.value.value)));
/** The one that is chosen, and the first if that isn't there any more. */
export const preset = computed((): ExportPreset => presets.value.find(({ name }) => name === chosen.value[project.value?.info.id ?? '']) ?? presets.value[0] ?? FIRST_PRESETS[0]!);

export const choosePreset = (name: string): void => { chosen.value = { ...chosen.peek(), [project.peek()!.info.id]: name }; };

function write(label: string, next: readonly ExportPreset[], key: string | null = null): void {
  const { settings, history } = project.peek()!;
  const file = settings.value.peek();
  history.change(settings, label, { ...file, export: { ...file.export, presets: next } }, key);
}

/** Changes the chosen preset. `undefined` goes back to what is usual. */
export function setPreset<K extends keyof ExportPreset>(name: K, value: ExportPreset[K] | undefined): void {
  const { [name]: _, ...rest } = preset.peek();
  const next = (value === undefined ? rest : { ...rest, [name]: value }) as ExportPreset;
  write(`Change ${name} of ${next.name}`, presets.peek().map((each) => (each === preset.peek() ? next : each)));
}

const isFree = (name: string, own?: string): string | null =>
  name.trim() === '' ? 'It needs a name' : name.trim() !== own && presets.peek().some((each) => each.name === name.trim()) ? 'There is one with this name' : null;

const freeName = (base: string): string => {
  const taken = new Set(presets.peek().map(({ name }) => name));
  for (let count = 1; ; count++) {
    const name = count === 1 ? base : `${base} ${count}`;
    if (!taken.has(name)) return name;
  }
};

/** Adds one like that which is chosen. */
export async function addPreset(from: ExportPreset = preset.peek()): Promise<void> {
  const name = await askName('New preset', `It begins with the settings of ${from.name}`, freeName('Preset'), 'Add', isFree);
  if (name === null) return;
  write('Add preset', [...presets.peek(), { ...from, name: name.trim() }]);
  choosePreset(name.trim());
}

export async function renamePreset({ name: from }: ExportPreset): Promise<void> {
  const name = await askName(`Rename ${from}`, 'Name', from, 'Rename', (text) => isFree(text, from));
  if (name === null || name.trim() === from) return;
  const isChosen = preset.peek().name === from;
  write('Rename preset', presets.peek().map((each) => (each.name === from ? { ...each, name: name.trim() } : each)));
  if (isChosen) choosePreset(name.trim());
}

export function removePreset({ name }: ExportPreset): void {
  const { history } = project.peek()!;
  write('Remove preset', presets.peek().filter((each) => each.name !== name));
  const now = history.version.peek();
  toast('good', `Removed the preset ${name}`, undefined, { label: 'Undo', run: () => { if (history.version.peek() === now) history.undo(); } });
}

export const MAKES: Readonly<Record<Make, string>> = {
  html: 'Standalone HTML, opens in any browser',
  zip: 'Zip, for web servers and hosting online',
  folder: 'Folder on this computer, for a web server',
};
const SHORT: Readonly<Record<Make, string>> = { html: 'standalone HTML', zip: 'zip', folder: 'folder' };

export const sizeOf = (file: ProjectFile): string => `${file.display?.width ?? 1280} × ${file.display?.height ?? 720}`;

/** What is special about a preset, in a few words. */
export function describe(each: ExportPreset, file: ProjectFile): string {
  const { make = 'html', minify = true, atlases = true, webp = true, audio = 'vorbis' } = each;
  const special = [
    ...(each.renderer === undefined || each.renderer === 'auto' ? [] : [CHOICES[each.renderer]]),
    ...(each.sourceMaps ? ['source maps'] : []),
    ...(!minify && !atlases && !webp && audio === 'keep' ? ['no compression'] : []),
    ...(each.canvas === 'fixed' ? [`fixed ${sizeOf(file)}`] : []),
  ];
  const renderer = rendererOf(file);
  if (special.length === 0) special.push(renderer === 'auto' || each.renderer === 'auto' ? 'automatic renderer' : CHOICES[renderer]);
  if (special.length === 1 || make !== 'html') special.push(SHORT[make]);
  const text = special.join(' · ');
  return text[0]!.toUpperCase() + text.slice(1);
}

/** Without an ending. */
export const nameFor = (each: ExportPreset, file: ProjectFile): string => each.file ?? fileName(file.name);
export const ENDINGS: Readonly<Record<Make, string>> = { html: '.html', zip: '.zip', folder: '' };
