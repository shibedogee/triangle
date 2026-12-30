/** The project settings. What is changed here holds once it is saved, all of it at the same time. */
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { LANGUAGES as ENDINGS, type ProjectFile, type ScriptLanguage } from 'triangle/files';
import { isNative, makeOf, systemOf } from '@triangle/export';
import { titleOf } from '../exporting/native.ts';
import { choosePreset, presets } from '../exporting/presets.ts';
import { canShowFolder } from '../exporting/run.ts';
import { usualLanguage } from '../files.ts';
import { git } from '../git.ts';
import { type EditorWishes, type Section as Name, SECTIONS } from '../project/draft.ts';
import { LANGUAGES } from '../project/starters.ts';
import { attempt, project, revealedSetting, workspace } from '../state.ts';
import { Button, Check, NumberField, Select, showBriefly, TextField } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { InputActions } from './actions.tsx';
import { Display } from './display.tsx';
import { Layers } from './layers.tsx';
import { Field, isAnyFound, search, Section } from './parts.tsx';
import { Comparison, Rendering } from './rendering.tsx';
import { cancelSettings, change, changesInWords, draft, isSaving, saveSettings } from './unsaved.ts';

const ICONS: Readonly<Record<Name, IconName>> = { General: 'general', Display: 'screen', Rendering: 'shaders', Physics: 'physics', Audio: 'audio', 'Input actions': 'gamepad', Scripting: 'script', 'Layers and tags': 'layers', 'Export defaults': 'export', 'Version control': 'restore' };

/** The section that is at the top of the page, or was chosen last. */
const current = signal<Name>('Rendering');

export function SettingsSheet() {
  const { project: file, editor } = draft.now.value;
  const page = useRef<HTMLDivElement>(null);
  /** Whether the page scrolls because a section was chosen, until then. */
  const chosenUntil = useRef(0);
  const { value: wanted } = revealedSetting;
  useEffect(() => {
    if (wanted === null) return;
    revealedSetting.value = null;
    search.value = '';
    const element = document.getElementById(`settings-${wanted}`);
    const section = element?.closest('section')?.getAttribute('aria-label') as Name | null | undefined;
    chosenUntil.current = performance.now() + 500;
    if (section != null) current.value = section;
    showBriefly(element);
  }, [wanted]);
  // It opens where it was closed.
  useEffect(() => { if (wanted === null && current.peek() !== 'Rendering') goTo(current.peek(), 'instant'); }, []);
  const goTo = (name: Name, behavior: ScrollBehavior = 'smooth'): void => {
    chosenUntil.current = performance.now() + 800;
    current.value = name;
    document.getElementById(`settings-${name}`)?.scrollIntoView({ behavior });
  };
  const scrolled = (): void => {
    if (performance.now() < chosenUntil.current) return;
    const top = page.current!.getBoundingClientRect().top + 60;
    const at = [...page.current!.querySelectorAll('section')].findLast((each) => each.getBoundingClientRect().top <= top);
    if (at != null) current.value = at.getAttribute('aria-label') as Name;
  };
  const unsaved = new Set(draft.changed.value.map(({ section }) => section));
  const isUnsaved = unsaved.size > 0;
  return (
    <>
      <div class="body project-settings">
        <div class="panel nav">
          <div class="head"><span class="grow">Project settings</span></div>
          <div style="padding: 8px 12px"><input class="field" type="search" placeholder="Search settings" aria-label="Search settings" value={search.value} onInput={(event) => { search.value = event.currentTarget.value; page.current?.scrollTo(0, 0); }} onKeyDown={(event) => { if (event.key === 'Escape' && search.peek() !== '') { search.value = ''; event.stopPropagation(); } }} /></div>
          <nav>{SECTIONS.filter(isAnyFound).map((name) => <button key={name} type="button" aria-current={current.value === name ? 'true' : undefined} onClick={() => goTo(name)}><Icon name={ICONS[name]} /><span class="grow">{name}</span>{unsaved.has(name) && <span class="mono dot-of" title="Has changes that are not saved yet">●</span>}</button>)}</nav>
          <span class="grow" />
          <div class="mut foot">Saved to project.triangle. Changes with a dot are not saved yet.</div>
        </div>
        <div class="page" ref={page} onScroll={scrolled}>
          <Rendering file={file} />
          <Display file={file} />
          <InputActions file={file} />
          <Layers file={file} />
          <Scripting file={file} editor={editor} />
          <General file={file} />
          <Physics file={file} />
          <Audio file={file} />
          <ExportDefaults editor={editor} />
          <VersionControl />
          {!SECTIONS.some(isAnyFound) && <div class="mut">No setting has “{search.value.trim()}” in its name.</div>}
        </div>
        <Comparison />
      </div>
      <div class="settings-foot">
        <span class={`grow cut ${isUnsaved ? 'unsaved' : 'mut'}`} role="status">{isUnsaved ? changesInWords.value : 'No unsaved changes'}</span>
        <Button icon="reset" disabled={!draft.canReset(current.value)} title={`${current.value}, as it is in a new project`} onClick={() => draft.reset(current.peek())}>Reset section to defaults</Button>
        <Button onClick={cancelSettings}>Cancel</Button>
        <Button kind="primary" icon="save" disabled={!isUnsaved || isSaving.value} onClick={() => void attempt('Could not save the settings', saveSettings)}>Save settings</Button>
      </div>
    </>
  );
}

const SHORT: Readonly<Record<ScriptLanguage, string>> = { ts: 'TS', js: 'JS', coffee: 'Coffee', dart: 'Dart' };

function Scripting({ file, editor }: { file: ProjectFile; editor: EditorWishes }) {
  const name = 'Scripting';
  const { language = usualLanguage(), languages = ENDINGS, strict = true } = file.scripting ?? {};
  const scripts = project.value!.filesOfKind('script');
  const wish = (which: keyof EditorWishes, label: string, title: string) => <Check value={editor[which]} title={title} onChange={(value) => change(`editor.${which}`, value)}>{label}</Check>;
  return (
    <Section name={name}>
      <div class="settings-grid">
        <Field section={name} label="Default language" title="Of new scripts"><Select label="Default language" value={language} options={LANGUAGES.map(([value, label]) => ({ value, label, disabled: !languages.includes(value) }))} onChange={(value) => change('project.scripting.language', value)} /></Field>
        <Field section={name} label="On save" title="Kept in this browser instead of the project">{wish('formats', 'Format', 'Puts a script in order with Ctrl+S')}{wish('builds', 'Build', 'With Ctrl+S. Without this, scripts are built before the game plays')}{wish('reloads', 'Hot reload', 'Puts the new scripts into the running game with Ctrl+S')}</Field>
        <Field section={name} label="Languages in use" title="Those that are offered for new scripts">
          {LANGUAGES.map(([each, title]) => {
            const count = scripts.filter((path) => path.endsWith(`.${each}`)).length;
            const reason = count > 0 ? `The project has ${count === 1 ? 'a script' : `${count} scripts`} in ${title}` : each === language ? 'New scripts are in this one' : undefined;
            return <Check key={each} value={languages.includes(each) || count > 0} disabled={reason !== undefined} title={reason ?? title} onChange={(value) => { const next = ENDINGS.filter((other) => (other === each ? value : languages.includes(other))); change('project.scripting.languages', next.length === ENDINGS.length ? undefined : next); }}>{SHORT[each]}</Check>;
          })}
        </Field>
        <Field section={name} label="TypeScript checks" title="Strict also marks what can be missing, and what has no type"><Select label="TypeScript checks" value={strict ? 'strict' : 'relaxed'} options={[{ value: 'strict', label: 'Strict' }, { value: 'relaxed', label: 'Relaxed' }]} onChange={(value) => change('project.scripting.strict', value === 'strict' ? undefined : false)} /></Field>
      </div>
    </Section>
  );
}

function General({ file }: { file: ProjectFile }) {
  const name = 'General';
  const text = (path: string, fallback?: string) => (value: string): void => change(path, value.trim() || fallback);
  return (
    <Section name={name}>
      <div class="settings-grid">
        <Field section={name} label="Name"><TextField label="Name" value={file.name} onChange={text('project.name', file.name)} /></Field>
        <Field section={name} label="Version" title="Saved games remember it"><TextField mono label="Version" value={file.version ?? '1.0'} onChange={text('project.version')} /></Field>
        <Field section={name} label="Id for saved games" title="Keeps the saves of this game apart from others on the same site. Without one, they are lost when the name changes"><TextField mono label="Id" placeholder={file.name} value={file.id ?? ''} onChange={text('project.id')} /></Field>
        <Field section={name} label="Font of texts" title="A font file of the project, or a font that every browser knows"><TextField label="Font" list={[...project.value!.filesOfKind('font', 'bitmapFont'), 'sans-serif', 'serif', 'monospace']} placeholder="sans-serif" value={file.text?.font ?? ''} onChange={text('project.text.font')} /></Field>
      </div>
    </Section>
  );
}

function Physics({ file }: { file: ProjectFile }) {
  const name = 'Physics';
  const [x, y] = file.world?.gravity ?? [0, 9.81];
  const pull = (next: readonly [number, number], dragging: boolean): void => change('project.world.gravity', next, dragging ? 'gravity' : null);
  return (
    <Section name={name}>
      <div class="settings-grid">
        <Field section={name} label="Gravity" title="X and Y, where Y points down"><NumberField label="Gravity X" unit="m/s²" value={x} onChange={(value, dragging) => pull([value ?? 0, y], dragging)} /><NumberField label="Gravity Y" unit="m/s²" value={y} onChange={(value, dragging) => pull([x, value ?? 9.81], dragging)} /></Field>
        <Field section={name} label="Sub-steps" title="How many small steps each step of the simulation has. More are more exact, and slower"><NumberField label="Sub-steps" whole step={1} min={1} max={16} value={file.world?.subSteps ?? 4} onChange={(value) => change('project.world.subSteps', value ?? undefined, 'subSteps')} /></Field>
      </div>
    </Section>
  );
}

function Audio({ file }: { file: ProjectFile }) {
  const name = 'Audio';
  const { volume = 1, ceiling = -1 } = (file.audio?.buses?.Master ?? {}) as { volume?: number; ceiling?: number };
  return (
    <Section name={name}>
      <div class="settings-grid">
        <Field section={name} label="Master volume" title="Of the whole game"><NumberField label="Master volume" unit="%" step={1} min={0} max={200} value={Number((volume * 100).toFixed(1))} onChange={(value, dragging) => change('project.audio.buses.Master.volume', value === null || value === 100 ? undefined : value / 100, dragging ? 'volume' : null)} /></Field>
        <Field section={name} label="Ceiling" title="The game is never louder than this. What would be is turned down for a moment, so that it doesn’t crackle"><NumberField label="Ceiling" unit="dB" step={0.5} min={-40} max={0} value={ceiling} onChange={(value, dragging) => change('project.audio.buses.Master.ceiling', value === -1 ? undefined : (value ?? undefined), dragging ? 'ceiling' : null)} /></Field>
        <Field section={name} label="Mixer"><Button icon="audio" onClick={() => { workspace.value = 'Audio'; }}>Open Audio</Button><span class="mut">has the buses and their effects</span></Field>
      </div>
    </Section>
  );
}

const KINDS = { html: 'HTML file', zip: 'Zip', folder: 'Folder', program: 'Program' } as const;

function ExportDefaults({ editor }: { editor: EditorWishes }) {
  const name = 'Export defaults';
  const isHere = canShowFolder();
  return (
    <Section name={name}>
      <div class="settings-grid">
        <Field section={name} label="Presets" title="Each says how the game is exported. The Export window has their settings"><span class="chips">{presets.value.map((each) => <Button key={each.name} small title={`Open ${each.name} in the Export window`} onClick={() => { choosePreset(each.name); workspace.value = 'Export'; }}>{each.name} <span class="mut">{isNative(each) ? `${titleOf(systemOf(each.target))} · ${KINDS[makeOf(each)].toLowerCase()}` : KINDS[makeOf(each)]}</span></Button>)}</span></Field>
        <Field section={name} label="After export" title="Kept in this browser instead of the project"><Check value={editor.opensGame} onChange={(value) => change('editor.opensGame', value)}>Open the game</Check><Check value={isHere && editor.showsFolder} disabled={!isHere} title={isHere ? 'Only where the file goes to the Downloads folder' : 'Only the Triangle that is installed on a computer can do that'} onChange={(value) => change('editor.showsFolder', value)}>Show the folder</Check></Field>
      </div>
    </Section>
  );
}

function VersionControl() {
  const name = 'Version control';
  const { folder } = project.value!.info;
  const { value: now } = git;
  const count = now?.changed.length ?? 0;
  return (
    <Section name={name}>
      <div class="settings-grid">
        <Field section={name} label="Local git" wide>
          {now !== null ? <><span class="mono">{now.branch}</span><span class="mut">· {count === 0 ? 'everything is committed' : `${count} uncommitted change${count === 1 ? '' : 's'}`}</span></>
            : <span class="mut">{folder === undefined ? 'This project is kept in the browser. Git needs one in a folder, which Chrome and Edge can open.' : 'The folder of the project has no git repository.'}</span>}
        </Field>
      </div>
      {count > 0 && <div class="changed-files mono">{now!.changed.slice(0, 12).map((path) => <span key={path}>{path}</span>)}{count > 12 && <span class="mut">and {count - 12} more</span>}</div>}
      <div class="mut">Status only. Commits are made with git itself, or a program for it.</div>
    </Section>
  );
}
