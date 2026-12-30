/** The cards of the projects, what they are filtered by, and what can be done with several at once. */
import { useEffect, useRef } from 'preact/hooks';
import type { ProjectInfo } from '../project/store.ts';
import { attempt } from '../state.ts';
import { Button } from '../ui/controls.tsx';
import { Logo } from '../ui/icon.tsx';
import { type MenuEntry, openMenu } from '../ui/overlays.tsx';
import {
  categories, changeCategory, chosen, deleted, doing, erase, FEW, fillPictures, filter, findMissing, found, go, living, locate, missing, openListed, place, remove, rename, restore, search, selected, showCategory, shown, useAutomaticPicture,
} from './actions.ts';
import { chooseCategory, choosePicture, colorCategory, Dot, renameCategory } from './dialogs.tsx';
import { ago, daysLeft } from './list.ts';
import { openZip } from './projects.tsx';

export function Projects() {
  const list = shown.value;
  /** The card that was ticked last, from which Shift goes on. */
  const from = useRef<string | null>(null);
  useEffect(() => { void fillPictures(); void findMissing(list); }, [list]);
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || (event.target as HTMLElement).closest('input:not([type=checkbox]), select, textarea')) return;
      const infos = chosen.peek();
      if (event.key === 'Escape' && infos.length > 0) selected.value = new Set();
      else if (event.key === 'Escape' && place.peek() !== 'home') go('home');
      else if (event.key === 'Delete' && infos.length > 0) void attempt('Could not delete', () => (place.peek() === 'deleted' ? erase(infos) : remove(infos)));
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') selectAll();
      else return;
      event.preventDefault();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const tick = (id: string, isRange: boolean): void => {
    const next = new Set(selected.peek());
    const [start, end] = [list.findIndex((info) => info.id === from.current), list.findIndex((info) => info.id === id)];
    const isOn = !next.has(id);
    const range = isRange && start >= 0 ? list.slice(Math.min(start, end), Math.max(start, end) + 1).map((info) => info.id) : [id];
    for (const each of range) if (isOn) next.add(each); else next.delete(each);
    from.current = id;
    selected.value = next;
  };
  const isHome = place.value === 'home';
  const hasMore = isHome && search.value === '' && living.value!.length > FEW;
  const isPart = filter.value !== null && found.value.length > FEW;
  return (
    <>
      {place.value !== 'deleted' && <Filters />}
      <div class={`cards ${chosen.value.length > 0 ? 'picking' : ''}`} role="list" aria-label="Projects">
        {list.map((info, index) => <Card key={info.id} info={info} isLast={isHome && index === 0} onTick={(isRange) => tick(info.id, isRange)} />)}
        {isHome && search.value === '' && <div class="drop-here" role="presentation"><b>Drop a project folder here</b><span>or a .triangle file to open it</span><Button small flat icon="zip" onClick={openZip}>Open zip…</Button></div>}
      </div>
      {list.length === 0 && (place.value === 'all' || search.value !== '') && <span class="mut">No project fits.</span>}
      {list.length === 0 && place.value === 'deleted' && <span class="mut">Nothing was deleted in the last 30 days.</span>}
      {place.value !== 'deleted' && (hasMore || deleted.value.length > 0) && (
        <div style="display: flex; gap: 10px; align-items: center">
          {hasMore && <Button icon="projects" onClick={() => { if (!isPart) showCategory(null); go('all'); }}>See all {isPart ? `${found.value.length} in ${filter.value || 'no category'}` : `${living.value!.length} projects`}…</Button>}
          {deleted.value.length > 0 && <Button flat icon="delete" onClick={() => go('deleted')}>Recently deleted ({deleted.value.length})</Button>}
        </div>
      )}
      {chosen.value.length > 0 && <ChosenBar />}
    </>
  );
}

const selectAll = (): void => void (selected.value = new Set(shown.peek().map(({ id }) => id)));

/** What it draws with, in one word. */
const API = (renderer: string): string => (renderer === 'webgl2' ? 'WebGL2' : 'WebGPU');

function Card({ info, isLast, onTick }: { info: ProjectInfo; /** The one that was open last. */ isLast: boolean; onTick: (isRange: boolean) => void }) {
  const { id, name, kind, category, opened, deleted: time, folder } = info;
  const isLost = missing.value.has(id);
  const picture = info.ownPicture ?? info.picture;
  const isGone = place.value === 'deleted';
  const isPicking = chosen.value.length > 0;
  const menu = (): readonly MenuEntry[] => (isGone ? [
    { label: 'Restore', icon: 'restore', run: () => void attempt('Could not restore', () => restore([info])) }, null,
    { label: 'Delete for good…', icon: 'delete', danger: true, run: () => void attempt('Could not delete', () => erase([info])) },
  ] : [
    { label: 'Rename…', icon: 'rename', run: () => void rename([info]) },
    { label: 'Category…', icon: 'category', run: () => chooseCategory([info]) }, null,
    { label: 'Choose a picture…', icon: 'picture', run: () => void attempt('Could not use the picture', () => choosePicture(info)) },
    ...(info.ownPicture === undefined ? [] : [{ label: 'Use the automatic picture', icon: 'reset' as const, run: () => void attempt('Could not change the picture', () => useAutomaticPicture(info)) }]), null,
    ...(kind === 'folder' ? [{ label: 'Locate the folder…', icon: 'open-folder' as const, run: () => void attempt('Could not use the folder', () => locate(info)) }] : []),
    { label: kind === 'folder' ? 'Remove from list…' : 'Delete…', icon: kind === 'folder' ? 'close' : 'delete', danger: true, run: () => void attempt('Could not delete', () => remove([info])) },
  ]);
  const press = (event: MouseEvent): void => {
    // While some are ticked, a click ticks more.
    if (isPicking || isGone || event.ctrlKey || event.metaKey || event.shiftKey) onTick(event.shiftKey);
    else void doing(`Opening ${name}…`, 'Could not open the project', () => openListed(info));
  };
  return (
    <div role="listitem" class={`card project ${isLast ? 'latest' : ''} ${selected.value.has(id) ? 'ticked' : ''}`} onContextMenu={(event) => { event.preventDefault(); openMenu({ x: event.clientX, y: event.clientY }, menu()); }}>
      <button type="button" class="face" onClick={press}>
        <span class="shot">{picture === undefined ? <Blank /> : <img src={picture} alt="" draggable={false} decoding="async" />}</span>
        <span class="title"><b class="cut">{name}</b><span class="api">{API(info.renderer)}</span></span>
        <span class="mono mut cut">{folder === undefined ? 'in this browser' : `…/${folder.name}`}</span>
        <span class="mut">{isGone ? `Deleted ${ago(time!)} · ${daysLeft(info)} day${daysLeft(info) === 1 ? '' : 's'} left` : `Opened ${ago(opened)}${info.uncommitted ? ` · ${info.uncommitted} uncommitted change${info.uncommitted === 1 ? '' : 's'}` : ''}`}</span>
        {(category || isLost) && <span class="labels">{isLost && <span class="label lost">Folder not found</span>}{category && <span class="label"><Dot color={category.color} /><span class="cut">{category.name}</span></span>}</span>}
      </button>
      {isLost && !isGone && <div class="ways"><Button small icon="open-folder" onClick={() => void attempt('Could not use the folder', () => locate(info))}>Locate</Button><Button small onClick={() => void attempt('Could not remove it', () => remove([info]))}>Remove from list</Button></div>}
      <input type="checkbox" class="tick" aria-label={`Select ${name}`} checked={selected.value.has(id)} onClick={(event) => onTick(event.shiftKey)} />
      <Button flat icon="more" class="button flat more" title={`More about ${name}`} onClick={(event) => openMenu(event.currentTarget, menu())} />
    </div>
  );
}

/** What a project without a picture shows. */
const Blank = () => <Logo size={34} />;

/** One for each category, with its color. */
function Filters() {
  const all = categories.value;
  if (all.length === 0) return null;
  const now = filter.value;
  const total = living.value!.length;
  const without = total - all.reduce((sum, { count }) => sum + count, 0);
  const chip = (name: string | null, label: string, count: number, color?: string) => (
    <button key={name ?? '\n'} type="button" class={`chip filter ${now === name ? 'on' : ''}`} aria-pressed={now === name} onClick={() => showCategory(now === name ? null : name)}>{color && <Dot color={color} />}{label}<span class="mut">{count}</span></button>
  );
  return (
    <div role="group" aria-label="Categories" style="display: flex; flex-wrap: wrap; gap: 6px; align-items: center">
      {chip(null, 'All', total)}
      {all.map((category) => {
        const menu: readonly MenuEntry[] = [
          { label: 'Rename the category…', icon: 'rename', run: () => void attempt('Could not rename the category', () => renameCategory(category)) },
          { label: 'Change the color…', color: category.color, run: () => colorCategory(category) }, null,
          { label: 'Take it off all projects', icon: 'close', danger: true, run: () => void attempt('Could not change the category', () => changeCategory(category.name, null)) },
        ];
        return (
          <span key={category.name} style="display: inline-flex" onContextMenu={(event) => { event.preventDefault(); openMenu({ x: event.clientX, y: event.clientY }, menu); }}>
            {chip(category.name, category.name, category.count, category.color)}
            {now === category.name && <Button flat small icon="more" title={`Change the category ${category.name}`} onClick={(event) => openMenu(event.currentTarget, menu)} />}
          </span>
        );
      })}
      {without > 0 && chip('', 'No category', without)}
    </div>
  );
}

function ChosenBar() {
  const infos = chosen.value;
  const run = (problem: string, what: () => unknown) => (): void => void attempt(problem, async () => { await what(); });
  return (
    <div class="for-all" role="toolbar" aria-label="Selected projects">
      <b>{infos.length} selected</b>
      {infos.length < shown.value.length && <Button flat icon="select-all" onClick={selectAll}>Select all {shown.value.length}</Button>}
      {place.value === 'deleted' ? <>
        <Button icon="restore" onClick={run('Could not restore', () => restore(infos))}>Restore</Button>
        <Button kind="danger" icon="delete" onClick={run('Could not delete', () => erase(infos))}>Delete for good…</Button>
      </> : <>
        <Button icon="rename" onClick={run('Could not rename', () => rename(infos))}>Rename…</Button>
        <Button icon="category" onClick={() => chooseCategory(infos)}>Category…</Button>
        <Button kind="danger" icon="delete" onClick={run('Could not delete', () => remove(infos))}>Delete…</Button>
      </>}
      <Button flat icon="close" title="Select none (Esc)" onClick={() => { selected.value = new Set(); }} />
    </div>
  );
}
