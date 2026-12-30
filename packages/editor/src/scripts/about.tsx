/** What is beside the code: what the name at the cursor is, what the script lets the inspector change, and a new script. */
import { useEffect, useState } from 'preact/hooks';
import { isScript } from '@triangle/scripts';
import { createScript, FOLDERS, freePath, languagesInUse, usualLanguage } from '../files.ts';
import { hotReload } from '../play/play.ts';
import { type Language, LANGUAGES, startOf } from '../project/starters.ts';
import { elementOf } from '../scene/prefabs.ts';
import { active, attempt, checkPath, project, view } from '../state.ts';
import { nameOf } from '../project/project.ts';
import { Button, Check, Row, Select } from '../ui/controls.tsx';
import { iconOfFile } from '../ui/icon.tsx';
import { cursor, formatOnSave, isTypes, turnInto } from './actions.ts';
import { buildOnSave, type ExposedField, buildCount, exposedOf } from './build.ts';
import { languageName } from './code.ts';
import { askNow, isReady, withDocs } from './language.ts';
import type { Hover } from './protocol.ts';

const NAME = 'new-script-name';

/** Goes to the form for a new script. */
export function startNew(): void {
  if (view.right.peek() === 0) view.right.value = 300;
  requestAnimationFrame(() => {
    const field = document.getElementById(NAME) as HTMLInputElement | null;
    field?.scrollIntoView({ block: 'center' });
    field?.focus();
    field?.select();
  });
}

export function About({ path }: { path: string | null }) {
  return (
    <div class="scroll">
      <div class="head">Reference</div>
      <Reference path={path} />
      <Exposed path={path} />
      {path !== null && !isTypes(path) && <File path={path} />}
      <NewScript />
    </div>
  );
}

/** The signature with its types and the names of functions in their colors. */
function Colored({ text }: { text: string }) {
  const parts = text.replace(/^\((?:method|property|alias|getter|setter)\) /, '').split(/([$\w]+)/);
  return <div class="mono">{parts.map((part, index) => {
    if (index % 2 === 0) return part;
    const [before, after] = [parts.slice(0, index).join(''), parts[index + 1] ?? ''];
    if (/^\s*[(<]/.test(after) && !/[:|]\s*$/.test(before)) return <span key={index} style="color: #ffd580">{part}</span>;
    return /^(?:[A-Z].*|string|number|boolean|void|any|unknown|null|undefined|never|object|double|int|bool|num)$/.test(part) ? <span key={index} style="color: var(--select)">{part}</span> : part;
  })}</div>;
}

/** How many settings of a call are told at first. */
const FEW = 4;
/** Without the ends of the lines that a comment has only for its width. */
const inOne = (docs: string): string => docs.replace(/(?<!\n)\n(?![\n@*-])/g, ' ');

function Reference({ path }: { path: string | null }) {
  const [help, setHelp] = useState<Hover | null>(null);
  const [isWhole, setWhole] = useState(false);
  const at = cursor.value;
  useEffect(() => {
    if (path === null || !isReady.value || !isScript(path)) return;
    const timer = setTimeout(() => void askNow('hover', path, at).then((next) => { if (next !== null && next.signature !== 'any') { setHelp(next); setWhole(false); } }).catch(() => {}), 250);
    return () => clearTimeout(timer);
  }, [path, at, isReady.value]);
  const parts = help?.parts ?? [];
  const shown = isWhole || parts.length <= FEW + 1 ? parts : parts.slice(0, FEW);
  return (
    <div class="reference">
      {help === null ? <span class="mut">Put the cursor on a name to see what it is. Ctrl+Space lists what fits.</span> : <><Colored text={help.signature} />{help.docs !== '' && <div>{inOne(help.docs)}</div>}{shown.map(({ name, docs }) => <div key={name} class="mut"><span class="mono" style="color: var(--text)">{name}</span> {inOne(docs)}</div>)}{shown.length < parts.length && <button type="button" class="more" style="justify-self: start" onClick={() => setWhole(true)}>Show all {parts.length}</button>}</>}
    </div>
  );
}

const typeOf = ({ options: { type, choices }, first }: ExposedField): string => type ?? (choices !== undefined ? 'choice' : Array.isArray(first) ? 'point' : first === null || first === undefined ? 'any' : typeof first);

function Exposed({ path }: { path: string | null }) {
  const [fields, setFields] = useState<readonly ExposedField[]>([]);
  useEffect(() => {
    if (path === null || !isScript(path)) return setFields([]);
    let isOver = false;
    exposedOf(path).then((list) => withDocs(path, list)).then((list) => { if (!isOver) setFields(list); }, () => { if (!isOver) setFields([]); });
    return () => { isOver = true; };
  }, [path, buildCount.value]);
  return (
    <>
      <div class="section"><span class="grow">Exposed to Inspector</span><span class="mono mut" style="font-weight: 400">@expose</span></div>
      {fields.map((field) => <div key={field.name} class="row mono" title={field.options.tooltip}><span class="label">{field.name}</span><span class="grow cut" style="color: var(--select)">{typeOf(field)}</span><span class="cut" style="max-width: 50%">{field.first === undefined || field.first === null ? '–' : typeof field.first === 'string' ? field.first : JSON.stringify(field.first)}{field.options.unit === undefined ? '' : ` ${field.options.unit}`}</span></div>)}
      {fields.length === 0 && <div class="row mut">Nothing in this file.</div>}
    </>
  );
}

function File({ path }: { path: string }) {
  const own = path.split('.').at(-1)!;
  // The other languages can't be made out of a script by a program.
  const others: readonly string[] = { ts: ['js'], js: ['ts'], coffee: ['js', 'ts'] }[own] ?? [];
  return (
    <>
      <div class="section">This file</div>
      <Row label="Language">
        {isScript(path)
          ? <Select label="Language" value={own === 'mjs' ? 'js' : own} title="A script can be turned into JavaScript and TypeScript" options={LANGUAGES.map(([value, label]) => ({ value, label, disabled: value !== own && !others.includes(value) }))} onChange={(to) => void attempt('Could not change the language', () => turnInto(path, to as Language))} />
          : <span>{languageName(path)}</span>}
      </Row>
      <Row label="Builds on"><span>Save, in the browser</span></Row>
      <Row label="On save"><Check value={formatOnSave.value} onChange={(value) => { formatOnSave.value = value; }} title="With Ctrl+S">Format</Check><Check value={buildOnSave.value} onChange={(value) => { buildOnSave.value = value; }} title="With Ctrl+S. Without this, they are built before the game plays">Build</Check></Row>
      <Row label="Hot reload"><Check value={hotReload.value} onChange={(value) => { hotReload.value = value; }} title="Puts the new scripts into the running game with Ctrl+S">While playing</Check></Row>
    </>
  );
}

const ENDING = /\.(ts|js|coffee|dart)$/;

function NewScript() {
  const [typed, setTyped] = useState('');
  const [chosen, setLanguage] = useState<Language | null>(null);
  const [isEmpty, setEmpty] = useState(false);
  const [attach, setAttach] = useState<boolean | null>(null);
  const node = active.value;
  const type = (node && elementOf(node)) ?? undefined;
  // A node that has a script would lose it.
  const isAttached = node !== null && (attach ?? node.def.script === undefined);
  const suggested = (isAttached ? node.def.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') : '') || 'script';
  const name = typed.trim() || suggested;
  const language = (ENDING.exec(name)?.[1] as Language | undefined) ?? chosen ?? usualLanguage();
  // Another script can get this name in the meantime.
  void project.value!.paths.value;
  const path = freePath(FOLDERS.script!, name.replace(ENDING, '').replace(/^scripts\//, ''), language);
  const problem = checkPath(path);
  const create = (): Promise<unknown> => attempt('Could not make the script', async () => {
    if (await createScript(path, isAttached ? node : null, isAttached ? type : undefined, isEmpty)) { setTyped(''); setAttach(null); }
  });
  return (
    <>
      <div class="section">New script</div>
      <Row label="Name"><input id={NAME} class={`field mono ${problem === null ? '' : 'bad'}`} aria-label="New script name" title={problem ?? undefined} value={typed} placeholder={suggested} onInput={(event) => setTyped(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === 'Enter' && problem === null) void create(); }} /></Row>
      <div class="languages">{LANGUAGES.filter(([ending]) => ending === language || languagesInUse().includes(ending)).map(([ending, title]) => <Button key={ending} icon={iconOfFile(`.${ending}`)} on={ending === language} onClick={() => { setLanguage(ending); setTyped(typed.replace(ENDING, '')); }}>{title}</Button>)}</div>
      <Row label="Start from"><Select label="Template" value={isEmpty ? 'empty' : 'node'} options={[{ value: 'node', label: startOf(isAttached ? type : undefined) }, { value: 'empty', label: 'Empty file' }]} onChange={(value) => setEmpty(value === 'empty')} /></Row>
      <Row label="Attach to"><Check value={isAttached} disabled={node === null} onChange={setAttach} title={node?.def.script === undefined ? undefined : `In place of ${nameOf(node.def.script.file)}`}>Selected node ({node === null ? 'none' : node.def.name})</Check></Row>
      <div style="padding: 6px 12px 12px"><Button icon="add" on disabled={problem !== null} style="width: 100%" onClick={() => void create()}><span class="cut">Create {path}</span></Button></div>
      <div class="row mut" style="padding-bottom: 10px">Each language gets its own completion, errors and formatting. All four run as JavaScript, and can extend each other.</div>
    </>
  );
}
