/** The first page: the projects of this browser, and new ones. */
import { useEffect, useState } from 'preact/hooks';
import { chooseFiles, createProject, filesOfDrop, importFiles, openFolder } from './files.ts';
import { busy, deleted, doing, go, lasts, living, place, refresh, search, sort } from './launcher/actions.ts';
import { Projects } from './launcher/cards.tsx';
import type { Sort } from './launcher/list.ts';
import { freeName } from './project/nodes.ts';
import { canOpenFolders, pickFolder } from './project/store.ts';
import { TEMPLATES } from './project/templates.ts';
import { dartPlace } from './scripts/dart-install.ts';
import { runCommand } from './state.ts';
import { Button, Check } from './ui/controls.tsx';
import { Icon, Logo } from './ui/icon.tsx';

export function Launcher() {
  useEffect(() => {
    go('home');
    const again = (): void => void refresh();
    again();
    // Another window may have changed something.
    addEventListener('focus', again);
    return () => removeEventListener('focus', again);
  }, []);
  const at = place.value;
  return (
    <div class="app" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const { dataTransfer } = event; if (dataTransfer?.types.includes('Files')) void doing('Reading the files…', 'Could not open it', async () => importFiles(await filesOfDrop(dataTransfer))); }}>
      <div class="top"><span class="brand"><Logo />Triangle</span><span class="grow" /><Button small flat icon="credits" onClick={() => runCommand('help.credits')}>Credits</Button></div>
      <div class="page" key={at} style="align-items: center">
        <div class="launcher">
          {at === 'home' ? <Home /> : at === 'all' ? <All /> : <Deleted />}
        </div>
      </div>
    </div>
  );
}

const Back = () => <Button icon="back" title="Back (Esc)" onClick={() => go('home')}>Back</Button>;

function All() {
  return (
    <>
      <div class="heading"><Back /><h1 class="grow">All projects</h1>
        <input type="search" class="field" style="height: 28px; width: 220px" aria-label="Search projects" placeholder="Search projects" value={search.value} onInput={(event) => { search.value = event.currentTarget.value; }}
          onKeyDown={(event) => { if (event.key === 'Escape' && search.peek() !== '') { event.preventDefault(); search.value = ''; } }} />
        <label class="check"><Icon name="sort" /><span class="mut">Sort by</span><select class="field" style="height: 28px; width: 130px" value={sort.value} onChange={(event) => { sort.value = event.currentTarget.value as Sort; }}><option value="opened">Last edited</option><option value="name">Name</option><option value="category">Category</option></select></label></div>
      <Projects />
    </>
  );
}

const Deleted = () => (
  <>
    <div class="heading"><Back /><h1 class="grow">Recently deleted</h1></div>
    {deleted.value.length > 0 && <span class="mut">They can be restored for 30 days, and are gone after that.</span>}
    <Projects />
  </>
);

function Home() {
  return (
    <>
      <div class="heading"><h1 class="grow">Projects</h1>
        <Button icon="open-folder" onClick={() => void doing('Opening…', 'Could not open the folder', openFolder)}>Open folder…</Button>
        <Button icon="zip" onClick={() => void doing('Reading the file…', 'Could not open the file', async () => importFiles(await chooseFiles({ accept: '.zip' })))}>Open zip…</Button></div>
      {!lasts.value && <div class="note" style="margin: 0">This page can’t keep anything in the browser. Download your project before you close it{canOpenFolders() ? <>, or work in <a onClick={() => void doing('Opening…', 'Could not open the folder', openFolder)}>a folder of this computer</a></> : null}.</div>}
      {living.value?.length === 0 && <span class="mut">Nothing here yet. Start with a template below, or drop a project folder or zip onto this page.</span>}
      {living.value !== null && <Projects />}
      <NewProject />
    </>
  );
}

function NewProject() {
  const [template, setTemplate] = useState('platformer');
  /** Null until someone types one. */
  const [typed, setTyped] = useState<string | null>(null);
  const [renderer, setRenderer] = useState<'auto' | 'webgpu' | 'webgl2'>('auto');
  const [inFolder, setInFolder] = useState(false);
  const { name: title } = TEMPLATES.find(({ id }) => id === template)!;
  const suggested = freeName(title, living.value?.map(({ name }) => name) ?? []);
  const create = (): Promise<void> => doing('Making the project…', 'Could not make the project', async () => {
    const folder = inFolder ? await pickFolder() : undefined;
    await createProject(TEMPLATES.find(({ id }) => id === template)!, { name: typed?.trim() || suggested, renderer, width: 1280, height: 720 }, folder);
  });
  return (
    <>
      <h2>New project</h2>
      <div class="cards" role="radiogroup" aria-label="Template">
        {TEMPLATES.map(({ id, name, about, usesDart }) => (
          <button key={id} type="button" role="radio" aria-checked={template === id} class="card" style={`text-align: left; padding: 12px 14px; cursor: pointer; display: grid; gap: 4px; align-content: start; ${template === id ? 'border-color: var(--accent); background: var(--accent-wash)' : ''}`} onClick={() => setTemplate(id)} onDblClick={() => void create()}><b style="font-size: 14px">{name}</b><span class="mut">{about}</span>
            {usesDart && dartPlace.value === 'missing' && <span style="display: flex; gap: 5px; align-items: center; color: var(--accent)"><Icon name="download" size={14} />Needs Dart, a download of 40 MB</span>}</button>
        ))}
      </div>
      <form style="display: flex; gap: 14px; align-items: end; flex-wrap: wrap" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <label style="display: grid; gap: 5px; width: 220px"><span class="mut">Name</span><input class="field" style="height: 28px" value={typed ?? suggested} placeholder={suggested} onInput={(event) => setTyped(event.currentTarget.value)} /></label>
        <label style="display: grid; gap: 5px; width: 190px"><span class="mut">Graphics</span><select class="field" style="height: 28px" value={renderer} onChange={(event) => setRenderer(event.currentTarget.value as 'auto')}><option value="auto">WebGPU, or else WebGL2</option><option value="webgpu">WebGPU only</option><option value="webgl2">WebGL2 only</option></select></label>
        {canOpenFolders() && <Check value={inFolder} onChange={setInFolder}>In a folder on this computer</Check>}
        <Button kind="primary" icon="new-project" type="submit" style="height: 28px" disabled={busy.value !== null}>Create project</Button>
        {busy.value !== null && <span class="mut">{busy.value}</span>}
      </form>
    </>
  );
}
