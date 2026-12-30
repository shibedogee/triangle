/** The Script sheet: files, code, what is wrong with it, and what things mean. */
import { batch, computed, effect, type Signal, signal, untracked } from '@preact/signals';
import { type EditorState, Transaction } from '@codemirror/state';
import { useEffect, useRef, useState } from 'preact/hooks';
import { isScript } from '@triangle/scripts';
import { fileMenu } from '../panels/files.tsx';
import { pathOf, walk } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { beforeClose, openScene, openScript, project, select, view } from '../state.ts';
import { Button, Empty, Split } from '../ui/controls.tsx';
import { Icon, iconOfFile } from '../ui/icon.tsx';
import { About, startNew } from './about.tsx';
import { beside, buildNow, changeSide, colorNames, cursors, editors, fixNow, formatNow, found, isTypes, keys, type Side, side, split } from './actions.ts';
import { Below } from './below.tsx';
import { type ExposedField, buildCount, exposedOf, isBuilding } from './build.ts';
import { codeState, EditorView, showProblems } from './code.ts';
import { wanted } from './goto.ts';
import { askNow, isReady, problemsOf, typeFiles, unfollow } from './language.ts';
import type { OutlineEntry, Problem } from './protocol.ts';

/** The files that have a tab. */
const tabs = signal<readonly string[]>([]);
const states = new Map<string, { readonly state: EditorState; readonly scroll: number }>();
/** The folders that are folded in the list. */
const folded = signal<ReadonlySet<string>>(new Set(['types']));

beforeClose.push(() => batch(() => { tabs.value = []; states.clear(); found.value = null; beside.value = null; side.value = 0; folded.value = new Set(['types']); unfollow(); }));

export function ScriptSheet() {
  const open = project.value!;
  const path = openScript.value;
  useEffect(() => { if (path !== null && !tabs.peek().includes(path)) tabs.value = [...tabs.peek(), path]; }, [path]);
  const isThere = (each: string): boolean => isTypes(each) || open.paths.value.includes(each);
  const shown = tabs.value.filter(isThere);
  const close = (each: string): void => {
    const next = shown.filter((other) => other !== each);
    batch(() => {
      tabs.value = next;
      if (beside.peek() === each) { beside.value = null; side.value = 0; }
      if (path === each) openScript.value = next[Math.min(shown.indexOf(each), next.length - 1)] ?? null;
    });
  };
  const other = beside.value !== null && isThere(beside.value) ? beside.value : null;
  const outline = useOutline(path);
  const isOpen = path !== null && isThere(path);
  return (
    <div class="body">
      {view.left.value > 0 && (
        <div class="panel" style={`width: ${view.left.value}px`}>
          <div class="head"><span class="grow">Scripts</span><Button small icon="add" onClick={startNew}>New</Button></div>
          <Files path={path} />
          <div class="head" style="border-top: 1px solid var(--line)">Outline</div>
          <Outline path={path} entries={outline} />
          <Users path={path} />
        </div>
      )}
      <Split size={view.left} side="left" />
      <div class="main">
        <div class="code-tabs">
          <div role="tablist" aria-label="Open scripts">{shown.map((each) => <Tab key={each} path={each} isOpen={each === path} onClose={() => close(each)} />)}</div>
          <span class="tools">
            <Button icon="tidy" disabled={!isOpen || isTypes(path)} onClick={() => void formatNow()}>Format <span class="mono mut">Shift+Alt+F</span></Button>
            <Button disabled={isBuilding.value} onClick={() => void buildNow()}>{isBuilding.value ? 'Building…' : 'Build'} <span class="mono mut">Ctrl+B</span></Button>
            <Button icon="layers" title="Shows two scripts side by side, or two places of one" disabled={!isOpen} on={other !== null} onClick={split}>Split</Button>
          </span>
        </div>
        {!isOpen
          ? <div style="flex: 1; min-height: 0; background: var(--well)"><Nothing /></div>
          : <div class="codes">{(other === null ? [path] : side.value === 0 ? [path, other] : [other, path]).map((each, index) => <Code key={`${index} ${each}`} path={each} index={index as Side} outline={each === path ? outline : null} />)}</div>}
        <Split size={view.bottom} side="bottom" min={100} />
        {view.bottom.value > 0 && <Below path={path} />}
      </div>
      <Split size={view.right} side="right" />
      {view.right.value > 0 && <div class="panel" style={`width: ${view.right.value}px`}><About path={path} /></div>}
    </div>
  );
}

function Nothing() {
  const hasSome = project.value!.paths.value.some(isScript);
  return (
    <Empty title={hasSome ? 'No script is open' : 'There are no scripts yet'}>
      <span>{hasSome ? 'Choose one on the left, or start a new one.' : 'Scripts say how nodes behave, in TypeScript, JavaScript, CoffeeScript or Dart.'}</span>
      <Button kind="primary" icon="add" onClick={startNew}>New script</Button>
    </Empty>
  );
}

function Tab({ path, isOpen, onClose }: { path: string; isOpen: boolean; onClose: () => void }) {
  const name = nameOf(path);
  const isUnsaved = !isTypes(path) && project.value!.textDoc(path).dirty.value;
  return (
    <span class={isUnsaved ? 'unsaved' : ''} role="tab" tabIndex={0} aria-selected={isOpen} title={path} onClick={() => { openScript.value = path; }} onKeyDown={(event) => { if (event.key === 'Enter') openScript.value = path; }} onAuxClick={(event) => { if (event.button === 1) onClose(); }}>
      <Icon name={iconOfFile(path)} />{name}
      {isUnsaved && <i role="img" aria-label="Unsaved changes" title="Unsaved changes" />}
      <button type="button" aria-label={`Close ${name}`} onClick={(event) => { event.stopPropagation(); onClose(); }}><Icon name="close" size={12} /></button>
    </span>
  );
}

// The files

interface Folder { readonly name: string; readonly path: string; readonly folders: Map<string, Folder>; readonly files: string[] }

function Files({ path }: { path: string | null }) {
  const top: Folder = { name: '', path: '', folders: new Map(), files: [] };
  const put = (file: string, as: string): void => {
    let folder = top;
    for (const name of as.split('/').slice(0, -1)) {
      if (!folder.folders.has(name)) folder.folders.set(name, { name, path: folder.path === '' ? name : `${folder.path}/${name}`, folders: new Map(), files: [] });
      folder = folder.folders.get(name)!;
    }
    folder.files.push(file);
  };
  for (const each of project.value!.paths.value) if (isScript(each) || (each.endsWith('.json') && each.startsWith('scripts/'))) put(each, each);
  const hasSome = top.folders.size + top.files.length > 0;
  for (const each of typeFiles.value) put(each, each.replace(/^incline\//, 'types/'));
  const show = (folder: Folder, depth: number): preact.JSX.Element[] => [
    ...[...folder.folders.values()].map((each) => {
      const isFolded = folded.value.has(each.path);
      const turn = (): void => { const next = new Set(folded.peek()); if (!next.delete(each.path)) next.add(each.path); folded.value = next; };
      return (
        <div key={each.path}>
          <div class="item file" role="button" tabIndex={0} aria-expanded={!isFolded} style={`padding-left: ${12 + depth * 14}px`} onClick={turn} onKeyDown={(event) => { if (event.key === 'Enter') turn(); }}><Icon name={isFolded ? 'folder' : 'open-folder'} /><span class="grow cut">{each.name}</span></div>
          {!isFolded && show(each, depth + 1)}
        </div>
      );
    }),
    ...folder.files.map((each) => (
      <div key={each} class={`item file ${each === path ? 'open' : ''}`} role="button" tabIndex={0} aria-current={each === path || undefined} style={`padding-left: ${12 + depth * 14}px`} onClick={() => { openScript.value = each; }} onKeyDown={(event) => { if (event.key === 'Enter') openScript.value = each; }} onContextMenu={(event) => { event.preventDefault(); if (!isTypes(each)) fileMenu({ x: event.clientX, y: event.clientY }, each); }}>
        <Icon name={iconOfFile(each)} /><span class="grow cut">{nameOf(each)}</span>{' '}
        {isTypes(each) ? <span class="mark mut">read only</span> : <Mark problems={problemsOf.value.get(each) ?? []} />}
      </div>
    )),
  ];
  return <div class="scripts" role="group" aria-label="Files of scripts">{!hasSome && <div class="row mut">No scripts yet.</div>}{show(top, 0)}</div>;
}

/** The worst that is wrong with a script. */
function Mark({ problems }: { problems: readonly Problem[] }) {
  const count = (severity: Problem['severity']): number => problems.filter((each) => each.severity === severity).length;
  const [errors, warnings] = [count('error'), count('warning')];
  if (errors > 0) return <span class="mark" style="color: var(--bad-text)">{errors === 1 ? '1 error' : `${errors} errors`}</span>;
  return warnings === 0 ? null : <span class="mark" style="color: var(--accent)">{warnings === 1 ? '1 warning' : `${warnings} warnings`}</span>;
}

/** The nodes of all scenes that have this script. */
function usersOf(path: string): { scene: string; id: string; name: string }[] {
  const open = project.value!;
  return open.filesOfKind('scene', 'prefab').flatMap((scene) => {
    try {
      const { nodes } = open.scene(scene).value.value;
      return [...walk(nodes)].filter(({ node }) => node.def.script?.file === path).map(({ node }) => ({ scene, id: node.id, name: pathOf(nodes, node.id) }));
    } catch { return []; }
  });
}

function Users({ path }: { path: string | null }) {
  const users = path === null || isTypes(path) ? [] : usersOf(path);
  return (
    <div class="users">
      <div class="head" style="border-top: 1px solid var(--line)">Attached to</div>
      {users.map(({ scene, id, name }) => <div key={`${scene} ${id}`} class="row" style="height: 34px"><Icon name="node-script" /><a class="cut" onClick={() => { openScene(scene); select([id]); }}>{name}</a><span class="mut cut">in {nameOf(scene)}</span></div>)}
      {users.length === 0 && <div class="row mut" style="height: 34px">No node yet.</div>}
    </div>
  );
}

// The outline

function useOutline(path: string | null): readonly OutlineEntry[] {
  const [entries, setEntries] = useState<readonly OutlineEntry[]>([]);
  useEffect(() => {
    if (path === null || !isReady.value || !isScript(path)) return setEntries([]);
    let isOver = false;
    void askNow('outline', path).then((list) => { if (!isOver) setEntries(list); }).catch(console.warn);
    return () => { isOver = true; };
  }, [path, problemsOf.value, isReady.value]);
  return entries;
}

const titleOf = ({ name, takes }: OutlineEntry): string => (takes === undefined ? name : `${name}(${takes.join(', ')})`);

function Outline({ path, entries }: { path: string | null; entries: readonly OutlineEntry[] }) {
  const [fields, setFields] = useState<readonly ExposedField[]>([]);
  useEffect(() => {
    let isOver = false;
    if (path === null || !isScript(path)) return setFields([]);
    void exposedOf(path).catch(() => []).then((list) => { if (!isOver) setFields(list); });
    return () => { isOver = true; };
  }, [path, buildCount.value]);
  const look = ({ kind, name }: OutlineEntry): readonly [letter: string, color: string] =>
    (kind === 'class' ? ['C', 'var(--select)'] : ['method', 'function', 'constructor'].includes(kind) ? ['m', '#ffd580'] : [kind[0]!, fields.some((each) => each.name === name) ? 'var(--accent)' : 'var(--muted)']);
  return (
    <div class="scroll" style="padding: 6px 0">
      {entries.map((entry, index) => {
        const [letter, color] = look(entry);
        return <div key={index} class="item file mono" role="button" tabIndex={0} style={`padding-left: ${12 + entry.depth * 14}px`} onClick={() => { wanted.value = { path: path!, line: entry.line, column: 1 }; }}><span style={`width: 14px; color: ${color}`}>{letter}</span><span class="grow cut">{titleOf(entry)}</span>{' '}<span class="mut" style="font-size: 10px">{entry.line}</span></div>;
      })}
    </div>
  );
}

/** Where the cursor is: the file, and what of it is around that place. */
function Crumbs({ path, entries, at }: { path: string; entries: readonly OutlineEntry[]; at: Signal<number> }) {
  const last = entries.findLastIndex(({ from }) => from <= at.value);
  const around = last < 0 ? [] : [entries[last]!];
  for (let index = last; index >= 0; index -= 1) if (entries[index]!.depth < around[0]!.depth) around.unshift(entries[index]!);
  return <div class="crumbs">{[...path.replace(/^incline\//, 'types/').split('/'), ...around.map(({ name }) => name)].join(' › ')}</div>;
}

// The code

/** Puts the text of the file into a field that shows another one, and changes only what is different. */
function takeOver(editor: EditorView, text: string, isOwn: boolean): void {
  const old = editor.state.doc.toString();
  if (old === text) return;
  let from = 0;
  while (from < old.length && from < text.length && old[from] === text[from]) from += 1;
  let end = 0;
  while (end < old.length - from && end < text.length - from && old.at(-1 - end) === text.at(-1 - end)) end += 1;
  editor.dispatch({ changes: { from, to: old.length - end, insert: text.slice(from, text.length - end) }, ...(isOwn && { annotations: Transaction.addToHistory.of(false) }) });
}

function Code({ path, index, outline }: { path: string; index: Side; outline: readonly OutlineEntry[] | null }) {
  const host = useRef<HTMLDivElement>(null);
  const own = useOutline(outline === null ? path : null);
  useEffect(() => {
    let editor: EditorView | null = null;
    let isOver = false;
    const ends: (() => void)[] = [];
    const place = `${index} ${path}`;
    const isActive = computed(() => side.value === index);
    const begin = (text: string): void => {
      if (isOver) return;
      const readOnly = isTypes(path);
      const doc = readOnly ? null : project.peek()!.textDoc(path);
      const known = states.get(place);
      const state = known !== undefined && known.state.doc.toString() === text ? known.state : codeState({
        path, text, readOnly, onChange: (next) => { if (doc !== null && doc.value.peek() !== next) doc.value.value = next; }, onCursor: (at) => { cursors[index].value = at; }, extensions: [keys(path), EditorView.domEventHandlers({ focus: () => { if (!isActive.peek() && beside.peek() !== null) changeSide(); } })],
      });
      editor = new EditorView({ state, parent: host.current! });
      if (known !== undefined) requestAnimationFrame(() => { editor?.scrollDOM.scrollTo(0, known.scroll); });
      editors[index] = { path, view: editor };
      cursors[index].value = state.selection.main.head;
      if (doc !== null) {
        ends.push(effect(() => {
          showProblems(editor!, problemsOf.value.get(path) ?? [], (problem) => void fixNow(path, problem));
          if (isReady.value) void untracked(() => colorNames(editor!, path));
        }));
        // Something else has changed the file, such as a new name of a symbol, or the field beside this one.
        ends.push(effect(() => { const next = doc.value.value; untracked(() => takeOver(editor!, next, beside.peek() === openScript.peek())); }));
      }
      ends.push(effect(() => {
        const to = wanted.value;
        if (to?.path !== path || !isActive.value) return;
        const { doc: lines } = editor!.state;
        const line = lines.line(Math.min(Math.max(to.line, 1), lines.lines));
        const at = Math.min(line.from + Math.max(to.column - 1, 0), line.to);
        requestAnimationFrame(() => { editor?.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) }); editor?.focus(); });
        untracked(() => { wanted.value = null; });
      }));
      if (wanted.peek() === null && isActive.peek()) editor.focus();
    };
    if (isTypes(path)) void askNow('typeFile', path).then((text) => begin(text ?? ''));
    else begin(project.peek()!.text(path) ?? '');
    return () => {
      isOver = true;
      ends.forEach((end) => end());
      if (editor === null) return;
      states.set(place, { state: editor.state, scroll: editor.scrollDOM.scrollTop });
      if (editors[index]?.view === editor) editors[index] = null;
      editor.destroy();
    };
  }, []);
  return <div class="code"><Crumbs path={path} entries={outline ?? own} at={cursors[index]} /><div ref={host} /></div>;
}
