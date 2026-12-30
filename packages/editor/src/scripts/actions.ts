/** What can be done with the code of scripts: go to places, rename, fix, format and build. */
import { batch, computed, type Signal, signal } from '@preact/signals';
import { keymap } from '@codemirror/view';
import { beforeSave, changeLanguage } from '../files.ts';
import { nameOf } from '../project/project.ts';
import type { Language } from '../project/starters.ts';
import { type Action, addCommands, askName, confirm, editEverywhere, kept, openScript, project, toast, view, workspace } from '../state.ts';
import { openMenu, type MenuEntry } from '../ui/overlays.tsx';
import { build, exposedOf } from './build.ts';
import { EditorView, languageName, showNames } from './code.ts';
import { wanted } from './goto.ts';
import { askNow, problemsOf } from './language.ts';
import type { Fix, Found, Problem, TextEdit } from './protocol.ts';

/** The code is shown once, or twice side by side. `openScript` is the one that is worked in, and `beside` the other one. */
export type Side = 0 | 1;
export const side: Signal<Side> = signal(0);
export const beside: Signal<string | null> = signal(null);
export const editors: [first: Editor | null, second: Editor | null] = [null, null];
export interface Editor { readonly path: string; readonly view: EditorView }
export const cursors: readonly [Signal<number>, Signal<number>] = [signal(0), signal(0)];
export const cursor = computed(() => cursors[side.value].value);
const current = (): Editor | null => editors[side.peek()];

/** Works in the other one from now on. */
export function changeSide(): void {
  batch(() => {
    const other = beside.peek();
    beside.value = openScript.peek();
    openScript.value = other;
    side.value = side.peek() === 0 ? 1 : 0;
  });
}
export function split(): void {
  batch(() => {
    if (beside.peek() !== null) { beside.value = null; side.value = 0; return; }
    beside.value = openScript.peek();
    side.value = 1;
  });
}

export const LOWER = ['Problems', 'Console', 'Build output', 'Find in files'] as const;
export const lower: Signal<(typeof LOWER)[number]> = signal('Problems');
export const found: Signal<{ readonly title: string; readonly list: readonly Found[] } | null> = signal(null);
export const formatOnSave = kept('formatOnSave', true);

const inScripts = (): boolean => project.value !== null && workspace.value === 'Script' && openScript.value !== null;

/** One of Incline's own files, which can be read but not changed. */
export const isTypes = (path: string): boolean => path.startsWith('incline/');

/** Opens a script at a place in it. */
export const showPlace = (path: string, line: number, column = 1): void => batch(() => { openScript.value = path; wanted.value = { path, line, column }; });

export const keys = (path: string) => keymap.of([
  { key: 'F12', run: () => { void goToDefinition(path); return true; } }, { key: 'Shift-F12', run: () => { void findUses(path); return true; } },
  { key: 'F2', run: () => { void renameSymbol(path); return true; } }, { key: 'Mod-.', run: () => { void quickFix(path); return true; } }, { key: 'Shift-Alt-f', run: () => { void formatNow(); return true; } },
]);

const head = (): number => current()?.view.state.selection.main.head ?? 0;

async function goToDefinition(path: string): Promise<void> {
  const [first] = await askNow('definition', path, head());
  if (first === undefined) return toast('info', 'There is nothing to go to', 'The cursor has to be on a name.', { label: 'Find where it is used', run: () => findUses(path) });
  showPlace(first.path, first.line, first.from - lineStart(first) + 1);
}
/** Only the start of the file is known for places, so the column comes from the text of the line. */
const lineStart = ({ path, from }: Found): number => { const text = project.peek()!.text(path); return text === null ? from : text.lastIndexOf('\n', from - 1) + 1; };

async function findUses(path: string): Promise<void> {
  const list = await askNow('references', path, head());
  found.value = { title: list.length === 0 ? 'Nothing found' : `${list.length} places`, list };
  lower.value = 'Find in files';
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

export async function colorNames(editor: EditorView, path: string): Promise<void> {
  const { doc } = editor.state;
  const names = await askNow('api', path).catch(() => null);
  // It may have been closed in the meantime. A closed one has no parent.
  if (names !== null && editor.dom.isConnected) showNames(editor, doc, names);
}

function applyEdits(edits: readonly TextEdit[]): void {
  current()?.view.dispatch({ changes: edits.map(({ from, to, text }) => ({ from, to, insert: text })), userEvent: 'input.fix' });
  // A button beside the code has the focus after a click on it.
  current()?.view.focus();
}

function editFile(path: string, edits: readonly TextEdit[]): void {
  const open = project.peek()!;
  // What is open keeps its cursor and can undo this.
  if (current()?.path === path) applyEdits(edits);
  else open.textDoc(path).value.value = edits.reduceRight((text, { from, to, text: next }) => text.slice(0, from) + next + text.slice(to), open.text(path)!);
}

/** The fix that is named beside a problem. */
export async function fixNow(path: string, { from, to, code, fix }: Problem): Promise<void> {
  const found = (await askNow('fixes', path, from, to, code)).find(({ title }) => title === fix);
  if (found !== undefined) editFile(path, found.edits);
}

/** The way to the first problem of a kind in the script. */
function toProblem(path: string, isMeant: (problem: Problem) => boolean, label: string): readonly Action[] {
  const problem = (problemsOf.peek().get(path) ?? []).find(isMeant);
  return problem === undefined ? [] : [{ label, run: () => { current()?.view.dispatch({ selection: { anchor: problem.from }, effects: EditorView.scrollIntoView(problem.from, { y: 'center' }) }); current()?.view.focus(); } }];
}

export async function quickFix(path: string, problem?: Problem, at?: Element): Promise<void> {
  const place = head();
  const near = problem !== undefined ? [problem] : (problemsOf.value.get(path) ?? []).filter(({ from, to, fixable }) => fixable && from <= place && to >= place);
  const fixes: Fix[] = [];
  for (const { from, to, code } of near) fixes.push(...(await askNow('fixes', path, from, to, code)));
  if (fixes.length === 0) return toast('info', 'No quick fix here', undefined, ...toProblem(path, ({ fixable }) => fixable, 'Go to the next one'));
  const box = current()?.view.coordsAtPos(place);
  openMenu(at ?? { x: box?.left ?? 400, y: (box?.bottom ?? 300) + 4 }, fixes.map(({ title, edits }): MenuEntry => ({ label: title, run: () => editFile(path, edits) })));
}

export async function formatNow(isSaving = false): Promise<void> {
  const { path } = current() ?? {};
  if (path === undefined || isTypes(path)) return;
  const text = project.peek()!.text(path);
  const edits = await askNow('format', path);
  // Until the answer is there, another script may have been opened, or this one changed.
  if (project.peek()?.text(path) !== text) return;
  if (edits !== null) editFile(path, edits);
  else if (!isSaving) toast('info', 'The script can be formatted once its mistakes are fixed', undefined, ...toProblem(path, ({ severity }) => severity === 'error', 'Go to the mistake'));
}

beforeSave.push(async () => { if (formatOnSave.peek() && current() !== null && workspace.peek() === 'Script') await formatNow(true); });

export async function buildNow(): Promise<void> {
  const built = await build().catch(() => null);
  lower.value = 'Problems';
  if (built !== null) toast('good', 'The scripts are built');
}

/** Turns a script into one in JavaScript or TypeScript. */
export async function turnInto(path: string, to: Language): Promise<void> {
  if (to !== 'js' && to !== 'ts') return;
  const [from, name] = [languageName(path), languageName(`.${to}`)];
  const text = await askNow('inLanguage', path, to);
  if (text === null) return toast('info', `The script can be in ${name} once its mistakes are fixed`, undefined, ...toProblem(path, ({ severity }) => severity === 'error', 'Go to the mistake'));
  const isLess = !path.endsWith('.js');
  if (isLess && !(await confirm(`Turn ${nameOf(path)} into ${name}?`, path.endsWith('.ts') ? 'Its types are taken out, and don’t come back when it is turned into TypeScript again.' : `Its code is written anew by the compiler of ${from}, and there is no way back to ${from}.`, `Turn into ${name}`))) return;
  const made = await changeLanguage(path, to, text);
  if (isLess) editFile(made, (await askNow('format', made)) ?? []);
}

addCommands(
  { id: 'script.build', title: 'Script: Build', icon: 'commands', key: 'Ctrl+B', always: true, enabled: () => project.value !== null, run: buildNow },
  { id: 'script.format', title: 'Script: Format', icon: 'tidy', key: 'Alt+Shift+F', always: true, enabled: inScripts, run: () => formatNow() },
  { id: 'script.find', title: 'Script: Find in files', icon: 'search', key: 'Ctrl+Shift+F', always: true, enabled: () => project.value !== null, run: () => { workspace.value = 'Script'; lower.value = 'Find in files'; if (view.bottom.value === 0) view.bottom.value = 220; requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#find-in-files')?.focus()); } },
  { id: 'script.split', title: 'Script: Split', icon: 'layers', enabled: inScripts, run: split },
  { id: 'script.definition', title: 'Script: Go to definition (F12)', icon: 'go-to', enabled: inScripts, run: () => goToDefinition(openScript.peek()!) },
  { id: 'script.uses', title: 'Script: Find all uses (Shift+F12)', icon: 'search', enabled: inScripts, run: () => findUses(openScript.peek()!) },
  { id: 'script.rename', title: 'Script: Rename symbol (F2)', icon: 'rename', enabled: inScripts, run: () => renameSymbol(openScript.peek()!) },
  { id: 'script.fix', title: 'Script: Quick fix (Ctrl+.)', icon: 'fix', enabled: inScripts, run: () => quickFix(openScript.peek()!) },
);
