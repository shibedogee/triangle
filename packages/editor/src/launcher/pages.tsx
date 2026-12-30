/** The pages "Templates", "Learn" and "Editor preferences". */
import { autosave } from '../autosave.ts';
import { hotReload } from '../play/play.ts';
import { TEMPLATES } from '../project/templates.ts';
import { formatOnSave } from '../scripts/actions.ts';
import { buildOnSave } from '../scripts/build.ts';
import { commands } from '../state.ts';
import { Check, Line } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { NewProject, TemplateCard } from './new-project.tsx';

export const TemplatesPage = () => (
  <>
    <main class="page"><div class="heading"><h1>Templates</h1></div>
      <div class="templates all" role="radiogroup" aria-label="Templates">{TEMPLATES.map((template) => <TemplateCard key={template.id} template={template} />)}</div></main>
    <NewProject />
  </>
);

const DOCS = 'https://github.com/shibedogee/triangle/blob/main/';
const GUIDES: readonly (readonly [title: string, about: string, path: string, IconName])[] = [
  ['Script guide', 'All that scripts can do, in four languages', 'packages/incline/README.md', 'script'],
  ['All names', 'Each name that scripts can use, on one page', 'packages/incline/names.md', 'search'],
  ['How a project is made', 'Its files, a small game, and common mistakes', 'AGENTS.md', 'projects'],
];

export const LearnPage = () => (
  <main class="page"><div class="heading"><h1>Learn</h1></div>
    <div class="templates all">{GUIDES.map(([title, about, path, icon]) => <a key={path} class="template" href={DOCS + path} target="_blank" rel="noreferrer"><b><Icon name={icon} />{title}</b><span class="mut">{about}</span></a>)}</div>
    <h2>Shortcuts</h2><span class="mut">On a Mac, Cmd works like Ctrl.</span>
    <div style="columns: 3 260px; column-gap: 40px">{[...commands.values()].filter(({ key }) => key !== undefined).map(({ id, title, key }) => <div key={id} class="row" style="padding: 0; break-inside: avoid"><span class="grow">{title}</span><span class="chip mono" style="cursor: default">{key}</span></div>)}</div>
    <h2>In the picture of the scene</h2>
    <span>Turn the wheel to zoom, drag with the middle or right button or with Space to look around. Shift+click selects more. Alt+drag makes a copy. Ctrl turns snapping around while dragging. When painting tiles, Shift fills a rectangle, Alt takes the tile under the mouse, and the right button rubs out.</span>
  </main>
);

export const PreferencesPage = () => (
  <main class="page"><div class="heading"><h1>Editor preferences</h1></div>
    <span class="mut">They are kept in this browser, for all projects.</span>
    <Line label="Autosave" about="Ctrl+S still saves at once."><Check value={autosave.value} onChange={(value) => { autosave.value = value; }}>Save changes by themselves</Check></Line>
    <Line label="On Ctrl+S">
      <Check value={formatOnSave.value} onChange={(value) => { formatOnSave.value = value; }}>Format</Check>
      <Check value={buildOnSave.value} onChange={(value) => { buildOnSave.value = value; }}>Build</Check>
      <Check value={hotReload.value} title="Puts scripts into the running game" onChange={(value) => { hotReload.value = value; }}>Hot reload</Check></Line>
  </main>
);
