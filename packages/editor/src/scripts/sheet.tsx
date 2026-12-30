/** The Script sheet: files, code, what is wrong with it, and what things mean. */
import { batch, computed, effect, signal, untracked } from '@preact/signals';
import type { EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { useEffect, useRef, useState } from 'preact/hooks';
import { isScript } from '@triangle/scripts';
import { shortNames } from '../brief.ts';
import { beforeSave, newScript } from '../files.ts';
import { fileMenu } from '../panels/files.tsx';
import { Console } from '../panels/dock.tsx';
import { hotReload } from '../play/play.ts';
import { pathOf, walk } from '../project/nodes.ts';
import { folderOf, nameOf } from '../project/project.ts';
import { type Action, beforeClose, addCommands, askName, attempt, editEverywhere, kept, openScene, openScript, project, select, toast, view, workspace } from '../state.ts';
import { Button, Check, Empty, Row, Split } from '../ui/controls.tsx';
import { Icon, iconOfFile } from '../ui/icon.tsx';
import { Long } from '../ui/long.tsx';
import { openMenu, type MenuEntry } from '../ui/overlays.tsx';
import { type ExposedField, buildCount, exposedOf, isBuilding, problems as buildProblems, build } from './build.ts';
import { codeName, codeState, EditorView, showNames, showProblems } from './code.ts';
import { dartPlace } from './dart-install.ts';
import { dartState, getDart, isDartNeeded, retryDart } from './dart.ts';
import { wanted } from './goto.ts';
import { askNow, isReady, problemsOf, unfollow, withDocs } from './language.ts';
import type { Fix, Found, Hover, OutlineEntry, Problem, TextEdit } from './protocol.ts';

/** The files that have a tab. */
const tabs = signal<readonly string[]>([]);
const states = new Map<string, { readonly state: EditorState; readonly scroll: number }>();
const tab = signal<'Problems' | 'Console' | 'Find'>('Problems');
const formatOnSave = kept('formatOnSave', false);
const cursor = signal(0);
const found = signal<{ readonly title: string; readonly list: readonly Found[] } | null>(null);
let current: { readonly path: string; readonly view: EditorView } | null = null;

const inScripts = (): boolean => project.value !== null && workspace.value === 'Script' && openScript.value !== null;

beforeClose.push(() => { tabs.value = []; states.clear(); found.value = null; unfollow(); });

/** One of Incline's own files, which can be read but not changed. */
const isTypes = (path: string): boolean => path.startsWith('incline/');

export function ScriptSheet() {
  const open = project.value!;
  const path = openScript.value;
  const scripts = open.paths.value.filter((each) => isScript(each) || (each.endsWith('.json') && each.startsWith('scripts/')));
  useEffect(() => { if (path !== null && !tabs.peek().includes(path)) tabs.value = [...tabs.peek(), path]; }, [path]);
  const shown = tabs.value.filter((each) => isTypes(each) || open.paths.value.includes(each));
  const close = (each: string): void => {
    const next = shown.filter((other) => other !== each);
    batch(() => {
      tabs.value = next;
      if (path === each) openScript.value = next[Math.min(shown.indexOf(each), next.length - 1)] ?? null;
    });
  };
  const folders = [...new Set(scripts.map(folderOf))];
  const users = path === null ? [] : usersOf(path);
  return (
    <div class="body">
      {view.left.value > 0 && (
        <div class="panel" style={`width: ${view.left.value}px`}>
          <div class="head"><span class="grow">Scripts</span><Button small flat icon="add" onClick={() => void attempt('Could not make the script', () => newScript())}>New</Button></div>
          <div class="scroll">
            {folders.map((folder) => (
              <div key={folder}>
                {folder !== '' && <div class="item mut"><Icon name="folder" />{folder}</div>}
                {scripts.filter((each) => folderOf(each) === folder).map((each) => {
                  return (
                    <div key={each} class={`item ${each === path ? 'selected' : ''}`} role="button" tabIndex={0} style="padding-left: 20px" onClick={() => { openScript.value = each; }} onKeyDown={(event) => { if (event.key === 'Enter') openScript.value = each; }} onContextMenu={(event) => { event.preventDefault(); fileMenu({ x: event.clientX, y: event.clientY }, each); }}>
                      <Icon name={iconOfFile(each)} /><span class="grow cut">{nameOf(each)}</span>
                      <Counts problems={problemsOf.value.get(each) ?? []} />
                    </div>
                  );
                })}
              </div>
            ))}
            {scripts.length === 0 && <div class="row mut">No scripts yet.</div>}
          </div>
          <Outline path={path} />
          {users.length > 0 && <div style="flex: none; max-height: 24%; overflow: auto; border-top: 1px solid var(--line)"><div class="head" style="border: 0">Attached to</div>{users.map(({ scene, id, name }) => <div key={`${scene} ${id}`} class="row"><a onClick={() => { openScene(scene); select([id]); }}>{name}</a><span class="mut cut">in {nameOf(scene)}</span></div>)}</div>}
        </div>
      )}
      <Split size={view.left} side="left" />
      <div class="main">
        <div class="tool" role="tablist" style="gap: 2px; padding: 0 6px">
          {shown.map((each) => (
            <span key={each} class="chip" style={`height: 26px; flex: none; ${each === path ? 'background: var(--raised); border-color: var(--strong)' : 'border-color: transparent; background: none'}`} role="tab" aria-selected={each === path} onClick={() => { openScript.value = each; }} onAuxClick={(event) => { if (event.button === 1) close(each); }}>
              <Icon name={iconOfFile(each)} />{nameOf(each)}{!isTypes(each) && open.textDoc(each).dirty.value && <span class="dot round" style="background: var(--accent); width: 6px; height: 6px" title="Not saved" />}
              <button type="button" aria-label={`Close ${nameOf(each)}`} style="border: 0; background: none; cursor: pointer; padding: 0 0 0 3px; color: var(--muted)" onClick={(event) => { event.stopPropagation(); close(each); }}><Icon name="close" size={12} /></button>
            </span>
          ))}
          <span class="grow" />
          <Button small icon="tidy" disabled={path === null || isTypes(path)} title="Shift+Alt+F" onClick={() => void formatNow()}>Format</Button>
          <Button small disabled={isBuilding.value} title="Ctrl+B" onClick={() => void buildNow()}>{isBuilding.value ? 'Building…' : 'Build'}</Button>
        </div>
        <div style="flex: 1; min-height: 0; background: var(--well)">{path === null || (!isTypes(path) && !open.paths.value.includes(path)) ? <Empty title="No script is open"><Button onClick={() => void newScript()}>New script</Button></Empty> : <Code key={path} path={path} />}</div>
        <Split size={view.bottom} side="bottom" min={100} />
        {view.bottom.value > 0 && <Below path={path} />}
      </div>
      <Split size={view.right} side="right" />
      {view.right.value > 0 && <div class="panel" style={`width: ${view.right.value}px`}><About path={path} /></div>}
    </div>
  );
}

const tagOf = (path: string): string => ({ ts: 'TS', js: 'JS', mjs: 'JS', coffee: 'CS', dart: 'DA', json: '{}' })[path.split('.').at(-1)!] ?? '';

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

function Code({ path }: { path: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let editor: EditorView | null = null;
    let isOver = false;
    const ends: (() => void)[] = [];
    const begin = (text: string): void => {
      if (isOver) return;
      const readOnly = isTypes(path);
      const doc = readOnly ? null : project.peek()!.textDoc(path);
      const known = states.get(path);
      const state = known !== undefined && known.state.doc.toString() === text ? known.state : codeState({
        path, text, readOnly, onChange: (next) => { if (doc !== null && doc.value.peek() !== next) doc.value.value = next; }, onCursor: (at) => { cursor.value = at; }, extensions: keys(path),
      });
      editor = new EditorView({ state, parent: host.current! });
      if (known !== undefined) requestAnimationFrame(() => { editor?.scrollDOM.scrollTo(0, known.scroll); });
      current = { path, view: editor };
      cursor.value = state.selection.main.head;
      if (doc !== null) {
        ends.push(effect(() => {
          showProblems(editor!, problemsOf.value.get(path) ?? [], (problem) => void fixNow(path, problem));
          if (isReady.value) void untracked(() => colorNames(editor!, path));
        }));
        // Something else has changed the file, such as a new name of a symbol.
        ends.push(effect(() => { const next = doc.value.value; untracked(() => { if (editor!.state.doc.toString() !== next) editor!.dispatch({ changes: { from: 0, to: editor!.state.doc.length, insert: next } }); }); }));
      }
      ends.push(effect(() => {
        const place = wanted.value;
        if (place?.path !== path) return;
        const { doc: lines } = editor!.state;
        const line = lines.line(Math.min(Math.max(place.line, 1), lines.lines));
        const at = Math.min(line.from + Math.max(place.column - 1, 0), line.to);
        requestAnimationFrame(() => { editor?.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) }); editor?.focus(); });
        untracked(() => { wanted.value = null; });
      }));
      if (wanted.peek() === null) editor.focus();
    };
    if (isTypes(path)) void askNow('typeFile', path).then((text) => begin(text ?? ''));
    else begin(project.peek()!.text(path) ?? '');
    return () => {
      isOver = true;
      ends.forEach((end) => end());
      if (editor === null) return;
      states.set(path, { state: editor.state, scroll: editor.scrollDOM.scrollTop });
      if (current?.view === editor) current = null;
      editor.destroy();
    };
  }, []);
  return <div ref={host} style="height: 100%" />;
}

// What can be done with the code

const keys = (path: string) => keymap.of([
  { key: 'F12', run: () => { void goToDefinition(path); return true; } }, { key: 'Shift-F12', run: () => { void findUses(path); return true; } },
  { key: 'F2', run: () => { void renameSymbol(path); return true; } }, { key: 'Mod-.', run: () => { void quickFix(path); return true; } }, { key: 'Shift-Alt-f', run: () => { void formatNow(); return true; } },
]);

const head = (): number => current?.view.state.selection.main.head ?? 0;

async function goToDefinition(path: string): Promise<void> {
  const [first] = await askNow('definition', path, head());
  if (first === undefined) return toast('info', 'There is nothing to go to', 'The cursor has to be on a name.', { label: 'Find where it is used', run: () => findUses(path) });
  batch(() => { openScript.value = first.path; wanted.value = { path: first.path, line: first.line, column: first.from - lineStart(first) + 1 }; });
}
/** Only the start of the file is known for places, so the column comes from the text of the line. */
const lineStart = ({ path, from }: Found): number => { const text = project.peek()!.text(path); return text === null ? from : text.lastIndexOf('\n', from - 1) + 1; };

async function findUses(path: string): Promise<void> {
  const list = await askNow('references', path, head());
  found.value = { title: list.length === 0 ? 'Nothing found' : `${list.length} places`, list };
  tab.value = 'Find';
}

async function renameSymbol(path: string): Promise<void> {
  const list = await askNow('references', path, head());
  const open = project.peek()!;
  const wordAt = ({ path: file, from, to }: Found): string => (open.text(file) ?? '').slice(from, to).replace(/^@/, '');
  const old = list[0] && wordAt(list[0]);
  if (old === undefined || !/^[\w$]+$/.test(old)) return toast('info', 'This can’t be renamed', 'It is a word of the language or of the engine.', { label: 'Find where it is used', run: () => findUses(path) });
  const name = await askName(`Rename ${old}`, `${list.length} places in ${new Set(list.map((each) => each.path)).size} files`, old, 'Rename', (text) => (/^[A-Za-z_$][\w$]*$/.test(text.trim()) ? null : 'This is no name for a symbol'));
  if (name === null || name === old) return;
  found.value = null;
  const files = [...new Set(list.map((each) => each.path))];
  for (const file of files) if ((await exposedOf(file).catch(() => [])).some((field) => field.name === old)) renameProp(file, old, name);
  for (const file of files) {
    const edits = list.filter((each) => each.path === file && wordAt(each) === old).map(({ from, to }) => ({ from: open.text(file)![from] === '@' ? from + 1 : from, to, text: name })).sort((x, y) => x.from - y.from);
    editFile(file, edits);
  }
}

/** Scenes hold values for fields by their names, which change with the script. */
function renameProp(file: string, old: string, name: string): void {
  editEverywhere(`Rename ${old}`, (def) => {
    const { script } = def;
    if (script?.file !== file || script.props === undefined || !Object.hasOwn(script.props, old)) return def;
    return { ...def, script: { file, props: Object.fromEntries(Object.entries(script.props).map(([key, value]) => [key === old ? name : key, value])) } };
  });
}

async function colorNames(editor: EditorView, path: string): Promise<void> {
  const { doc } = editor.state;
  const names = await askNow('api', path).catch(() => null);
  if (names !== null && current?.view === editor) showNames(editor, doc, names);
}

function applyEdits(edits: readonly TextEdit[]): void {
  current?.view.dispatch({ changes: edits.map(({ from, to, text }) => ({ from, to, insert: text })), userEvent: 'input.fix' });
}

function editFile(path: string, edits: readonly TextEdit[]): void {
  const open = project.peek()!;
  // What is open keeps its cursor and can undo this.
  if (current?.path === path) applyEdits(edits);
  else open.textDoc(path).value.value = edits.reduceRight((text, { from, to, text: next }) => text.slice(0, from) + next + text.slice(to), open.text(path)!);
}

/** The fix that is named beside a problem. */
async function fixNow(path: string, { from, to, code, fix }: Problem): Promise<void> {
  const found = (await askNow('fixes', path, from, to, code)).find(({ title }) => title === fix);
  if (found !== undefined) editFile(path, found.edits);
}

/** The way to the first problem of a kind in the script. */
function toProblem(path: string, isMeant: (problem: Problem) => boolean, label: string): readonly Action[] {
  const problem = (problemsOf.peek().get(path) ?? []).find(isMeant);
  return problem === undefined ? [] : [{ label, run: () => { current?.view.dispatch({ selection: { anchor: problem.from }, effects: EditorView.scrollIntoView(problem.from, { y: 'center' }) }); current?.view.focus(); } }];
}

async function quickFix(path: string, problem?: Problem, at?: Element): Promise<void> {
  const place = head();
  const near = problem !== undefined ? [problem] : (problemsOf.value.get(path) ?? []).filter(({ from, to, fixable }) => fixable && from <= place && to >= place);
  const fixes: Fix[] = [];
  for (const { from, to, code } of near) fixes.push(...(await askNow('fixes', path, from, to, code)));
  if (fixes.length === 0) return toast('info', 'No quick fix here', undefined, ...toProblem(path, ({ fixable }) => fixable, 'Go to the next one'));
  const box = current?.view.coordsAtPos(place);
  openMenu(at ?? { x: box?.left ?? 400, y: (box?.bottom ?? 300) + 4 }, fixes.map(({ title, edits }): MenuEntry => ({ label: title, run: () => applyEdits(edits) })));
}

async function formatNow(isSaving = false): Promise<void> {
  const { path } = current ?? {};
  if (path === undefined || isTypes(path)) return;
  const text = project.peek()!.text(path);
  const edits = await askNow('format', path);
  // Until the answer is there, another script may have been opened, or this one changed.
  if (project.peek()?.text(path) !== text) return;
  if (edits !== null) editFile(path, edits);
  else if (!isSaving) toast('info', 'The script can be formatted once its mistakes are fixed', undefined, ...toProblem(path, ({ severity }) => severity === 'error', 'Go to the mistake'));
}

beforeSave.push(async () => { if (formatOnSave.peek() && current !== null && workspace.peek() === 'Script') await formatNow(true); });

async function buildNow(): Promise<void> {
  const built = await build().catch(() => null);
  tab.value = 'Problems';
  if (built !== null) toast('good', 'The scripts are built');
}

addCommands(
  { id: 'script.build', title: 'Script: Build', key: 'Ctrl+B', always: true, enabled: () => project.value !== null, run: buildNow },
  { id: 'script.format', title: 'Script: Format', key: 'Alt+Shift+F', always: true, enabled: inScripts, run: () => formatNow() },
  { id: 'script.find', title: 'Script: Find in files', key: 'Ctrl+Shift+F', always: true, enabled: () => project.value !== null, run: () => { workspace.value = 'Script'; tab.value = 'Find'; if (view.bottom.value === 0) view.bottom.value = 220; requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#find-in-files')?.focus()); } },
  { id: 'script.definition', title: 'Script: Go to definition (F12)', enabled: inScripts, run: () => goToDefinition(openScript.peek()!) },
  { id: 'script.uses', title: 'Script: Find all uses (Shift+F12)', enabled: inScripts, run: () => findUses(openScript.peek()!) },
  { id: 'script.rename', title: 'Script: Rename symbol (F2)', enabled: inScripts, run: () => renameSymbol(openScript.peek()!) },
  { id: 'script.fix', title: 'Script: Quick fix (Ctrl+.)', enabled: inScripts, run: () => quickFix(openScript.peek()!) },
);

// Around the code

function Outline({ path }: { path: string | null }) {
  const [entries, setEntries] = useState<readonly OutlineEntry[]>([]);
  void problemsOf.value;
  useEffect(() => {
    if (path === null || !isReady.value || !isScript(path)) return setEntries([]);
    let isOver = false;
    void askNow('outline', path).then((list) => { if (!isOver) setEntries(list); }).catch(console.warn);
    return () => { isOver = true; };
  }, [path, problemsOf.value, isReady.value]);
  if (entries.length === 0) return null;
  const color = (kind: string): string => ({ class: '#4CC9F0', method: '#FFD580', function: '#FFD580', property: '#FFB224' })[kind] ?? '#9AA1B2';
  return (
    <div style="flex: none; max-height: 40%; overflow: auto; border-top: 1px solid var(--line)"><div class="head" style="border: 0">Outline</div>
      {entries.map(({ name, kind, depth, line }, index) => <div key={index} class="item mono" role="button" style={`padding-left: ${12 + depth * 14}px`} onClick={() => { wanted.value = { path: path!, line, column: 1 }; }}><span style={`color: ${color(kind)}`}>{kind[0]}</span><span class="grow cut">{name}</span><span class="mut">{line}</span></div>)}
    </div>
  );
}

const query = signal('');
const matches = computed((): readonly Found[] => {
  const words = query.value;
  if (words.length < 2) return [];
  const open = project.value!;
  const list: Found[] = [];
  for (const path of open.paths.value.filter((each) => isScript(each) || /\.(wgsl|glsl)$/.test(each))) {
    const text = open.textDoc(path).value.value;
    let line = 1;
    let start = 0;
    for (const each of text.split('\n')) {
      const at = each.toLowerCase().indexOf(words.toLowerCase());
      if (at >= 0) list.push({ path, line, from: start + at, to: start + at + words.length, text: each.trim() });
      start += each.length + 1;
      line += 1;
      if (list.length >= 500) return list;
    }
  }
  return list;
});

/** Dart takes longer to be there than the other languages, and may have to be downloaded. */
function DartState() {
  const state = dartState.value;
  if (!isDartNeeded.value) return null;
  if (dartPlace.value === 'missing') return <><span style="color: var(--bad-text)">Dart isn’t on this computer yet</span><Button small icon="download" onClick={() => void attempt('Could not download Dart', getDart)}>Download…</Button></>;
  if (state === 'loading') return <span>Starting Dart…</span>;
  if (typeof state !== 'object') return null;
  return <><span style="color: var(--bad-text)" title={state.error}>Dart couldn’t be loaded</span><Button small icon="restart" onClick={() => void retryDart()}>Try again</Button></>;
}

const STRENGTHS: readonly Problem['severity'][] = ['error', 'warning', 'info'];

/** How many errors there are, and how many warnings. */
function Counts({ problems }: { problems: readonly Problem[] }) {
  const [errors, warnings] = STRENGTHS.map((each) => problems.filter(({ severity }) => severity === each).length) as [number, number];
  return (
    <>
      {errors > 0 && <span style="color: var(--bad-text)" title={errors === 1 ? '1 error' : `${errors} errors`}>{errors}</span>}
      {warnings > 0 && <span style="color: var(--accent)" title={warnings === 1 ? '1 warning' : `${warnings} warnings`}>{warnings}</span>}
    </>
  );
}

function Below({ path }: { path: string | null }) {
  const all = [...problemsOf.value].flatMap(([file, list]) => list.map((each) => ({ ...each, path: file })));
  const list = tab.value === 'Find' ? (query.value.length >= 2 ? matches.value : (found.value?.list ?? [])) : [];
  const open = project.value!;
  const lineOf = (file: string, at: number): { line: number; column: number } => { const before = (open.text(file) ?? '').slice(0, at); return { line: before.split('\n').length, column: at - before.lastIndexOf('\n') }; };
  return (
    <div class="panel" style={`height: ${view.bottom.value}px; flex: none`}>
      <div class="head" style="gap: 4px; padding: 0 8px">
        {([['Problems', 'warning', <>Problems <Counts problems={all} /></>], ['Console', 'console', 'Console'], ['Find', 'search', 'Find in files']] as const).map(([name, icon, label]) => <Button key={name} small flat icon={icon} on={tab.value === name} onClick={() => { tab.value = name; }}>{label}</Button>)}
        <span class="grow" />{!isReady.value ? <span>Reading the types…</span> : <DartState />}
      </div>
      {tab.value === 'Console' && <Console />}
      {tab.value === 'Problems' && (
        <div class="scroll console">
          {buildProblems.value.map((each, index) => <div key={`build ${index}`} class="line error"><span>build</span><span class="grow"><Long text={each.message} /></span>{each.path !== '' && <a onClick={() => { batch(() => { openScript.value = each.path; wanted.value = each; }); }}>{each.path}:{each.line}:{each.column}</a>}</div>)}
          {all.toSorted((a, b) => STRENGTHS.indexOf(a.severity) - STRENGTHS.indexOf(b.severity)).map((each, index) => {
            const place = lineOf(each.path, each.from);
            return <div key={index} class={`line ${each.severity === 'error' ? 'error' : each.severity === 'warning' ? 'warn' : ''}`}><span class="mut">{each.severity === 'info' ? 'hint' : each.severity}</span><span class="grow"><Long text={each.message} /></span>{each.code !== 0 && <span class="mut">{codeName(each.code)}</span>}<a onClick={() => batch(() => { openScript.value = each.path; wanted.value = { path: each.path, ...place }; })}>{nameOf(each.path)}:{place.line}:{place.column}</a>{each.fix !== undefined
              ? <Button small flat icon="fix" onClick={() => void fixNow(each.path, each)}>{shortNames(each.fix)}</Button>
              : each.fixable && each.path === path && <Button small flat icon="fix" onClick={(event) => void quickFix(each.path, each, event.currentTarget)}>Fix…</Button>}</div>;
          })}
          {all.length + buildProblems.value.length === 0 && isReady.value && <div class="line mut">No problems found.</div>}
        </div>
      )}
      {tab.value === 'Find' && (
        <>
          <div class="row" style="flex: none; padding: 5px 10px"><input id="find-in-files" class="field" type="search" placeholder="Find in scripts and shaders" aria-label="Find in files" value={query.value} onInput={(event) => { query.value = event.currentTarget.value; }} />{query.value.length < 2 && found.value !== null && <span class="mut">{found.value.title}</span>}</div>
          <div class="scroll console">{list.map((each, index) => <div key={index} class="line"><a onClick={() => batch(() => { openScript.value = each.path; wanted.value = { path: each.path, ...lineOf(each.path, each.from) }; })}>{each.path}:{each.line}</a><span class="grow"><Long text={each.text} /></span></div>)}</div>
        </>
      )}
    </div>
  );
}

function About({ path }: { path: string | null }) {
  const [help, setHelp] = useState<Hover | null>(null);
  const [fields, setFields] = useState<readonly ExposedField[]>([]);
  const at = cursor.value;
  useEffect(() => {
    if (path === null || !isReady.value || !isScript(path)) return;
    const timer = setTimeout(() => void askNow('hover', path, at).then((next) => { if (next !== null) setHelp(next); }).catch(() => {}), 250);
    return () => clearTimeout(timer);
  }, [path, at, isReady.value]);
  useEffect(() => {
    if (path === null || !isScript(path)) return setFields([]);
    let isOver = false;
    exposedOf(path).then((list) => withDocs(path, list)).then((list) => { if (!isOver) setFields(list); }, () => { if (!isOver) setFields([]); });
    return () => { isOver = true; };
  }, [path, buildCount.value]);
  const language = path === null ? '' : ({ TS: 'TypeScript', JS: 'JavaScript', CS: 'CoffeeScript', DA: 'Dart', '{}': 'JSON' })[tagOf(path)];
  return (
    <>
      <div class="head">Reference</div>
      <div class="scroll">
        <div style="padding: 10px 12px; display: grid; gap: 8px">
          {help === null ? <span class="mut">Put the cursor on a name to see what it is. Ctrl+Space lists what fits.</span> : <><span class="mono" style="white-space: pre-wrap; overflow-wrap: anywhere">{help.signature}</span>{help.docs !== '' && <span class="mut" style="white-space: pre-wrap">{help.docs}</span>}</>}
          <span><a onClick={() => { openScript.value = 'incline/names.md'; }}>All names of the engine</a></span>
        </div>
        <div class="section"><span class="grow">Exposed to the inspector</span><span class="mono mut small">@expose</span></div>
        {fields.map(({ name, options, first }) => <div key={name} class="row mono" title={options.tooltip}><span class="label">{name}</span><span class="grow cut">{first === undefined ? '' : JSON.stringify(first)} {options.unit ?? ''}</span></div>)}
        {fields.length === 0 && <div class="row mut">None in this file.</div>}
        <div class="section">This file</div>
        <Row label="Language"><span>{language}</span></Row>
        <Row label="On Ctrl+S"><Check value={formatOnSave.value} onChange={(value) => { formatOnSave.value = value; }}>Format</Check><Check value={hotReload.value} onChange={(value) => { hotReload.value = value; }} title="Puts the new scripts into the running game">Reload the game</Check></Row>
        <div class="section">New script</div>
        <div class="row" style="flex-wrap: wrap; padding-top: 4px; padding-bottom: 4px">{([['ts', 'TypeScript'], ['js', 'JavaScript'], ['coffee', 'CoffeeScript'], ['dart', 'Dart']] as const).map(([ending, title]) => <Button key={ending} small icon={iconOfFile(`.${ending}`)} onClick={() => void attempt('Could not make the script', () => newScript(false, ending))}>{title}</Button>)}</div>
        <div class="row mut">A script can import one in another language.</div>
        <div class="section">Keys</div>
        {[['Go to definition', 'F12'], ['Find all uses', 'Shift+F12'], ['Rename symbol', 'F2'], ['Quick fix', 'Ctrl+.'], ['Find in files', 'Ctrl+Shift+F'], ['Comment out', 'Ctrl+/']].map(([label, key]) => <div key={key} class="row"><span class="grow mut">{label}</span><span class="mono mut">{key}</span></div>)}
      </div>
    </>
  );
}
