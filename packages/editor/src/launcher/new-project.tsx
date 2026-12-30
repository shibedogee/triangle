/** The form for a new project, which stands beside the list. */
import { batch, signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ScriptLanguage } from 'triangle/files';
import { createProject, fileName } from '../files.ts';
import { freeName } from '../project/nodes.ts';
import { PROJECT_FILE } from '../project/project.ts';
import { LANGUAGES } from '../project/starters.ts';
import { canOpenFolders, pickFolder } from '../project/store.ts';
import { type Template, TEMPLATES, USUAL_SIZE } from '../project/templates.ts';
import { lacksDart } from '../scripts/dart-install.ts';
import { attempt } from '../state.ts';
import { Button, Check } from '../ui/controls.tsx';
import { Icon, iconOfFile } from '../ui/icon.tsx';
import { busy, doing, living } from './actions.ts';
import { page } from './page.ts';

/** The first ones that are offered. All of them are on their own page. */
const FIRST = ['empty', 'platformer', 'topdown', 'toy'];

export const chosenTemplate = signal('platformer');
/** Where there is little room, the list comes first. */
const isOpen = signal(innerWidth >= 1100);
/** Counts up when someone asks for the form, which then takes the focus. */
const asked = signal(0);
export const showForm = (): void => batch(() => { isOpen.value = true; asked.value += 1; });

const templateOf = (id: string): Template => TEMPLATES.find((each) => each.id === id)!;

type Size = readonly [width: number, height: number];
const SIZES: readonly (readonly [Size, string])[] = [[USUAL_SIZE, '1280 × 720 (16:9)'], [[320, 180], '320 × 180 pixel art'], [[1920, 1080], '1920 × 1080']];
const isSame = (a: Size, b: Size): boolean => a[0] === b[0] && a[1] === b[1];

/** A folder that was chosen, and where in it the project goes. */
interface Place { readonly folder: FileSystemDirectoryHandle; /** Null for the usual one. */ readonly inside: string | null; /** Whether there is something else in it, so that the project gets a folder of its own. */ readonly isUsed: boolean }

async function choosePlace(): Promise<Place> {
  const folder = await pickFolder();
  const names: string[] = [];
  for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
  // One that has a project is offered to be opened.
  return { folder, inside: null, isUsed: !names.includes(PROJECT_FILE) && names.some((name) => !name.startsWith('.')) };
}

/** Makes the folders on the way. */
async function folderAt({ folder }: Place, inside: string): Promise<FileSystemDirectoryHandle> {
  let at = folder;
  for (const name of inside.split('/').filter(Boolean)) at = await at.getDirectoryHandle(name, { create: true });
  return at;
}

export const DartNote = () => <span class="dart-note"><Icon name="download" size={14} />Needs Dart, a download of 40 MB</span>;

export function NewProject() {
  const { value: id } = chosenTemplate;
  const template = templateOf(id);
  /** Null until someone types one. */
  const [typed, setTyped] = useState<string | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [language, setLanguage] = useState<ScriptLanguage>('ts');
  const [renderer, setRenderer] = useState<'auto' | 'webgl2'>('auto');
  /** Null for that of the template. */
  const [size, setSize] = useState<Size | null>(null);
  const [isCustom, setCustom] = useState(false);
  const [hasGitignore, setGitignore] = useState(true);
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => { if (asked.value > 0) nameField.current?.focus(); }, [asked.value]);
  if (!isOpen.value) return null;
  const suggested = freeName(template.name, living.value?.map(({ name }) => name) ?? []);
  const name = typed?.trim() || suggested;
  const inside = place === null ? '' : (place.inside ?? (place.isUsed ? fileName(name) : ''));
  const own = template.size ?? USUAL_SIZE;
  const now = size ?? own;
  const sizes = SIZES.some(([each]) => isSame(each, own)) ? SIZES : [[own, own.join(' × ')] as const, ...SIZES];
  const known = isCustom ? -1 : sizes.findIndex(([each]) => isSame(each, now));
  const create = (): Promise<void> => doing('Making the project…', 'Could not make the project', async () => {
    const [width, height] = now;
    await createProject(template, { name, renderer, width, height, language, hasGitignore }, place === null ? undefined : await folderAt(place, inside));
  });
  const shown = FIRST.includes(id) ? FIRST : [...FIRST.slice(0, -1), id];
  return (
    <form class="panel new-project" aria-label="New project" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <h2>New project</h2>
      <label class="stacked"><span class="mut">Name</span><input ref={nameField} class="field" aria-label="Name" value={typed ?? suggested} placeholder={suggested} onInput={(event) => setTyped(event.currentTarget.value)} /></label>
      <div class="stacked"><span class="mut">Folder on this computer</span>
        <div class="pair"><input class="field mono" aria-label="Folder on this computer" placeholder="Kept in this browser" disabled={place === null} value={place === null ? '' : [place.folder.name, inside].filter(Boolean).join('/')} title={place === null ? undefined : 'Empty it to keep the project in this browser'}
          onInput={(event) => { const [first, ...rest] = event.currentTarget.value.split('/'); setPlace(first === '' && rest.length === 0 ? null : { ...place!, inside: rest.join('/') }); }} />
        <Button icon="open-folder" disabled={!canOpenFolders()} onClick={() => void attempt('Could not use the folder', async () => setPlace(await choosePlace()))}>Choose folder…</Button></div>
        <span class="mut">{canOpenFolders() ? 'The browser asks once for permission to read and write this folder.' : 'This browser can’t write to folders, so the project is kept in it. Chrome and Edge can.'}</span></div>
      <div class="stacked"><span class="mut">Start from</span>
        <div class="templates" role="radiogroup" aria-label="Start from">{shown.map((each) => <TemplateCard key={each} template={templateOf(each)} onOpen={create} />)}</div>
        {page.value !== 'templates' && <a onClick={() => { page.value = 'templates'; }}>All {TEMPLATES.length} templates</a>}</div>
      <div class="stacked"><span class="mut">Default script language</span>
        <div class="halves" role="group" aria-label="Default script language">{LANGUAGES.map(([ending, title]) => <Button key={ending} on={language === ending} icon={iconOfFile(`a.${ending}`)} onClick={() => setLanguage(ending)}>{title}</Button>)}</div>
        <span class="mut">The default for new scripts. You can mix all four. They all run as JavaScript.</span></div>
      <div class="stacked"><span class="mut">Renderer</span>
        <div class="halves" role="group" aria-label="Renderer"><Button on={renderer === 'auto'} onClick={() => setRenderer('auto')}>WebGPU, WebGL2 fallback</Button><Button on={renderer === 'webgl2'} onClick={() => setRenderer('webgl2')}>WebGL2 only</Button></div>
        <span class="mut">Can be changed later in Project settings.</span></div>
      <label class="stacked"><span class="mut">Game resolution</span>
        <select class="field" aria-label="Game resolution" value={known} onChange={(event) => { const at = Number(event.currentTarget.value); setCustom(at < 0); setSize(at < 0 ? now : sizes[at]![0]); }}>{sizes.map(([, title], index) => <option key={title} value={index}>{title}</option>)}<option value={-1}>Custom…</option></select></label>
      {isCustom && <div class="pair">{(['Width', 'Height'] as const).map((title, index) => <label key={title} class="check grow"><span class="mut">{title}</span><input type="number" class="field mono" aria-label={`${title} in pixels`} min={16} max={8192} step={1} required value={now[index]}
        onInput={(event) => { const value = event.currentTarget.valueAsNumber; if (value >= 1) setSize(index === 0 ? [value, now[1]] : [now[0], value]); }} /></label>)}</div>}
      <div><Check value={hasGitignore} onChange={setGitignore}>Add a .gitignore for build output</Check></div>
      <span class="grow" />
      {busy.value !== null && <span class="mut" role="status">{busy.value}</span>}
      <div class="pair ends"><Button onClick={() => { isOpen.value = false; }}>Cancel</Button><Button kind="primary" icon="new-project" type="submit" disabled={busy.value !== null}>Create project</Button></div>
    </form>
  );
}

export function TemplateCard({ template: { id, name, about, usesDart }, onOpen }: { template: Template; onOpen?: () => unknown }) {
  const isOn = chosenTemplate.value === id;
  return <button type="button" role="radio" aria-checked={isOn} class={`template ${isOn ? 'on' : ''}`} onClick={() => batch(() => { chosenTemplate.value = id; isOpen.value = true; })} onDblClick={() => void onOpen?.()}><b>{name}</b><span class="mut">{about}</span>{usesDart && lacksDart() && <DartNote />}</button>;
}
