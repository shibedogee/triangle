/** The first page: the projects of this browser, and new ones. */
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { chooseFiles, createProject, deleteProject, filesOfDrop, importFiles, openFolder, openProject } from './files.ts';
import { canOpenFolders, openDatabase, pickFolder, type ProjectInfo } from './project/store.ts';
import { type Language, LANGUAGES, TEMPLATES } from './project/templates.ts';
import { attempt, runCommand } from './state.ts';
import { Button, Check } from './ui/controls.tsx';
import { openMenu } from './ui/overlays.tsx';

const projects = signal<readonly ProjectInfo[] | null>(null);
const lasts = signal(true);
const busy = signal<string | null>(null);

export const refreshProjects = async (): Promise<void> => {
  const database = await openDatabase();
  lasts.value = database.lasts;
  projects.value = await database.projects();
};

const doing = async (what: string, problem: string, run: () => Promise<unknown>): Promise<void> => {
  if (busy.peek() !== null) return;
  busy.value = what;
  await attempt(problem, run);
  busy.value = null;
};

const ago = (time: number): string => {
  const minutes = (Date.now() - time) / 60_000;
  if (minutes < 2) return 'just now';
  const words = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  return minutes < 60 ? words.format(-Math.round(minutes), 'minute') : minutes < 1440 ? words.format(-Math.round(minutes / 60), 'hour') : words.format(-Math.round(minutes / 1440), 'day');
};

export function Launcher() {
  const [template, setTemplate] = useState('platformer');
  const [name, setName] = useState('My game');
  const [language, setLanguage] = useState<Language>('ts');
  const [renderer, setRenderer] = useState<'auto' | 'webgpu' | 'webgl2'>('auto');
  const [inFolder, setInFolder] = useState(false);
  useEffect(() => void refreshProjects(), []);
  const create = (): Promise<void> => doing('Making the project…', 'Could not make the project', async () => {
    const folder = inFolder ? await pickFolder() : undefined;
    await createProject(TEMPLATES.find(({ id }) => id === template)!, { name: name.trim() || 'My game', language, renderer, width: 1280, height: 720 }, folder);
  });
  const isFixed = template === 'languages';
  return (
    <div class="app" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const { dataTransfer } = event; if (dataTransfer) void doing('Reading the files…', 'Could not open it', async () => importFiles(await filesOfDrop(dataTransfer))); }}>
      <div class="top"><span class="brand"><Logo />Triangle</span><span class="grow" /><Button small flat onClick={() => runCommand('help.credits')}>Credits</Button></div>
      <div class="page" style="align-items: center">
        <div style="width: min(1080px, 100%); display: flex; flex-direction: column; gap: 22px">
          <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap"><h1 class="grow">Projects</h1>
            <Button onClick={() => void doing('Opening…', 'Could not open the folder', openFolder)}>Open folder…</Button>
            <Button onClick={() => void doing('Reading the file…', 'Could not open the file', async () => importFiles(await chooseFiles({ accept: '.zip' })))}>Open zip…</Button></div>
          {!lasts.value && <div class="note" style="margin: 0">This page can’t keep anything in the browser. Download your project before you close it.</div>}
          {projects.value !== null && projects.value.length === 0 && <span class="mut">Nothing here yet. Start with a template below, or drop a project folder or zip onto this page.</span>}
          <div class="cards">
            {projects.value?.map((info) => (
              <div key={info.id} class="card" style="display: flex; align-items: center">
                <button type="button" style="flex: 1; min-width: 0; text-align: left; background: none; border: 0; padding: 12px 14px; cursor: pointer; display: grid; gap: 4px" onClick={() => void doing(`Opening ${info.name}…`, 'Could not open the project', () => openProject(info))}>
                  <b class="cut" style="font-size: 14px">{info.name}</b><span class="mut">{info.kind === 'folder' ? 'Folder on this computer' : 'In this browser'} · {ago(info.opened)}</span>
                </button>
                <Button flat title={`More about ${info.name}`} onClick={(event) => openMenu(event.currentTarget, [{ label: info.kind === 'folder' ? 'Take off the list…' : 'Delete…', danger: true, run: () => void attempt('Could not delete the project', async () => { if (await deleteProject(info)) await refreshProjects(); }) }])}>⋯</Button>
              </div>
            ))}
          </div>
          <h2>New project</h2>
          <div class="cards" role="radiogroup" aria-label="Template">
            {TEMPLATES.map(({ id, name: title, about }) => (
              <button key={id} type="button" role="radio" aria-checked={template === id} class="card" style={`text-align: left; padding: 12px 14px; cursor: pointer; display: grid; gap: 4px; ${template === id ? 'border-color: var(--accent); background: var(--accent-wash)' : ''}`} onClick={() => setTemplate(id)} onDblClick={() => void create()}><b style="font-size: 14px">{title}</b><span class="mut">{about}</span></button>
            ))}
          </div>
          <form style="display: flex; gap: 14px; align-items: end; flex-wrap: wrap" onSubmit={(event) => { event.preventDefault(); void create(); }}>
            <label style="display: grid; gap: 5px; width: 220px"><span class="mut">Name</span><input class="field" style="height: 28px" value={name} onInput={(event) => setName(event.currentTarget.value)} /></label>
            <label style="display: grid; gap: 5px; width: 130px"><span class="mut">Scripts in</span><select class="field" style="height: 28px" disabled={isFixed || template === 'platformer'} value={template === 'platformer' ? 'ts' : language} onChange={(event) => setLanguage(event.currentTarget.value as Language)}>{Object.entries(LANGUAGES).map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>
            <label style="display: grid; gap: 5px; width: 190px"><span class="mut">Graphics</span><select class="field" style="height: 28px" value={renderer} onChange={(event) => setRenderer(event.currentTarget.value as 'auto')}><option value="auto">WebGPU, or else WebGL2</option><option value="webgpu">WebGPU only</option><option value="webgl2">WebGL2 only</option></select></label>
            {canOpenFolders() && <Check value={inFolder} onChange={setInFolder}>In a folder on this computer</Check>}
            <Button kind="primary" type="submit" style="height: 28px" disabled={busy.value !== null}>Create project</Button>
            {busy.value !== null && <span class="mut">{busy.value}</span>}
          </form>
        </div>
      </div>
    </div>
  );
}

export const Logo = () => <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 1.5 16.5 16h-15z" fill="none" stroke="#FFB224" stroke-width="2" stroke-linejoin="round" /></svg>;
