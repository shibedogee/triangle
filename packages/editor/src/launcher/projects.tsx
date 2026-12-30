/** The list of projects, with the form for a new one beside it. */
import { useEffect } from 'preact/hooks';
import { chooseFiles, importFiles, openFolder } from '../files.ts';
import { canOpenFolders } from '../project/store.ts';
import { Button } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { deleted, doing, go, lasts, living, place, refresh, search, sort } from './actions.ts';
import { Projects } from './cards.tsx';
import type { Sort } from './list.ts';
import { NewProject, showForm } from './new-project.tsx';

export const openAnyFolder = (): void => void doing('Opening…', 'Could not open the folder', openFolder);
export const openZip = (): void => void doing('Reading the file…', 'Could not open the file', async () => importFiles(await chooseFiles({ accept: '.zip' })));

export function ProjectsPage() {
  useEffect(() => {
    go('home');
    const again = (): void => void refresh();
    again();
    // Another window may have changed something.
    addEventListener('focus', again);
    return () => removeEventListener('focus', again);
  }, []);
  const at = place.value;
  return <><main class="page" key={at}>{at === 'home' ? <Home /> : at === 'all' ? <All /> : <Deleted />}</main><NewProject /></>;
}

const Search = () => (
  <input type="search" class="field" aria-label="Search projects" placeholder="Search projects" value={search.value} onInput={(event) => { search.value = event.currentTarget.value; }}
    onKeyDown={(event) => { if (event.key === 'Escape' && search.peek() !== '') { event.preventDefault(); search.value = ''; } }} />
);

const Back = () => <Button icon="back" title="Back (Esc)" onClick={() => go('home')}>Back</Button>;

const All = () => (
  <>
    <div class="heading"><Back /><h1 class="grow">All projects</h1><Search />
      <label class="check"><Icon name="sort" /><span class="mut">Sort by</span><select class="field" style="width: 120px" value={sort.value} onChange={(event) => { sort.value = event.currentTarget.value as Sort; }}><option value="opened">Last edited</option><option value="name">Name</option><option value="category">Category</option></select></label></div>
    <Projects />
  </>
);

const Deleted = () => (
  <>
    <div class="heading"><Back /><h1 class="grow">Recently deleted</h1></div>
    {deleted.value.length > 0 && <span class="mut">They can be restored for 30 days, and are gone after that.</span>}
    <Projects />
  </>
);

const Home = () => (
  <>
    <div class="heading"><h1 class="grow">Projects</h1><Search />
      <Button icon="open-folder" onClick={openAnyFolder}>Open folder…</Button>
      <Button kind="primary" icon="new-project" onClick={showForm}>New project</Button></div>
    {!lasts.value && <div class="note" style="margin: 0">This page can’t keep anything in the browser. Download your project before you close it{canOpenFolders() ? <>, or work in <a onClick={openAnyFolder}>a folder of this computer</a></> : null}.</div>}
    {living.value !== null && <Projects />}
  </>
);
