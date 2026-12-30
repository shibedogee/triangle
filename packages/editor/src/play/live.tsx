/** What stands beside the running game: its nodes and watched values on the left, and on the right one node and how the game is doing. */
import { batch, effect, signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { exposedOptions, incline } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';
import { ELEMENTS, KIND_ORDER, PARTS } from '../parts.ts';
import type { EditNode } from '../project/nodes.ts';
import { active, editDef, kept, project, scene, scenePath, toast, workspace } from '../state.ts';
import { Button, Check, ColorField, NumberField, Row, Select, show, TextField } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { inheritedDef } from '../scene/prefabs.ts';
import { round } from '../scene/stage.ts';
import { exposedOf, type ExposedField } from '../scripts/build.ts';
import { Section } from '../scene/inspector.tsx';
import { type Frame, frames, game, hotReload, inspect, scriptMemory, state, tick, walkLive } from './play.ts';
import { runLine } from './scope.ts';

type LiveNode = incline.Node2D;
const isLive = (value: unknown): value is LiveNode => value instanceof incline.SceneNode;

/** The node that is chosen in the running game. */
export const chosen = signal<LiveNode | null>(null);
const folded = signal<ReadonlySet<LiveNode>>(new Set());

/** The names of a node and of those above it, without the one at the top. */
function namesOf(node: LiveNode): readonly string[] {
  const names: string[] = [];
  for (let each: LiveNode | null = node; each !== null && each.parent !== null; each = each.parent as LiveNode | null) names.unshift(each.name);
  return names;
}
let lastNames: readonly string[] = [];

// A game that starts, or goes to another scene, has other nodes. The same one stays chosen, or at first that of the scene.
effect(() => {
  const running = game.value;
  void tick.value;
  if (running === null) { chosen.value = null; return; }
  const now = chosen.peek();
  if (now?.alive) { lastNames = namesOf(now); return; }
  if (now === null && lastNames.length === 0 && active.peek() === null) return;
  const byNames = lastNames.reduce<incline.SceneNode | undefined>((node, name) => node?.children.find((each) => each.name === name), running.scene.root);
  chosen.value = lastNames.length > 0 && byNames !== undefined ? byNames as LiveNode : now === null && active.peek() !== null ? running.scene.find(active.peek()!.def.name) as LiveNode | null : null;
  if (chosen.peek() === null) lastNames = [];
});

/** Red and green for yes and no, amber for numbers. */
const colorOf = (value: unknown): string => {
  if (typeof value === 'boolean') return value ? 'var(--good)' : 'var(--bad-text)';
  if (typeof value === 'number') return 'var(--accent)';
  return value === null || value === undefined ? 'var(--muted)' : 'var(--text)';
};
/** Two decimals are enough for what changes all the time, unless there is nothing before them. */
const short = (value: number): number => Number(value.toFixed(Math.abs(value) < 0.1 ? 4 : 2));
const written = (value: unknown): string => (typeof value === 'number' ? String(short(value)) : inspect(value, 1));

// On the left

/** By what the running node has now, which scripts can change. */
function iconOf(node: LiveNode): IconName {
  const [, type] = Object.entries(ELEMENTS).find(([name]) => node instanceof (incline as unknown as Readonly<Record<string, new () => LiveNode>>)[name]!) ?? [];
  if (type !== undefined) return type.icon;
  const part = KIND_ORDER.find((name) => node.has(name));
  const isOwn = node.constructor !== incline.Node2D;
  return part === 'camera' || (part !== undefined && !isOwn) ? PARTS[part].icon : isOwn ? 'node-script' : 'node';
}

/** What a node is doing, in a word or two. */
function noteOf(node: LiveNode): { readonly text: string; readonly isNew?: boolean } | null {
  const before = game.peek()!.childrenAtStart(node);
  if (before === null) return { text: 'spawned', isNew: true };
  const machine = Object.values(node).find((value) => value instanceof incline.StateMachine) as incline.StateMachine<string> | undefined;
  if (machine !== undefined) return { text: machine.current };
  if (!(node instanceof incline.Node2D)) return null;
  for (const name of ['animator', 'timeline'] as const) if (node.has(name) && node[name].playing && node[name].current !== null) return { text: node[name].current };
  if (node.has('camera') && node.camera.follow !== null) return { text: 'following' };
  if (node.has('agent') && node.agent.moving) return { text: 'on its way' };
  return node.children.length < before ? { text: `${node.children.length} left` } : null;
}

const MOST_ROWS = 400;

export function LiveTree() {
  void tick.value;
  const running = game.value;
  const rows: { node: LiveNode; depth: number }[] = [];
  const add = (nodes: readonly incline.SceneNode[], depth: number): void => {
    for (const node of nodes as readonly LiveNode[]) {
      if (rows.length >= MOST_ROWS) return;
      rows.push({ node, depth });
      if (!folded.value.has(node)) add(node.children, depth + 1);
    }
  };
  let count = -1;
  if (running !== null) {
    add(running.scene.root.children, 1);
    for (const _ of walkLive(running.scene.root)) count += 1;
  }
  const fold = (node: LiveNode): void => { const next = new Set(folded.value); if (!next.delete(node)) next.add(node); folded.value = next; };
  return (
    <>
      <div class="head"><span class="grow">Live scene tree</span>{running === null ? <span class="mono">{state.value === 'starting' ? 'starting…' : ''}</span> : <span class="mono nodes" style="color: var(--good)">{count === 1 ? '1 node' : `${count} nodes`}</span>}</div>
      <div class="scroll tree live-tree" role="tree" aria-label="Live scene tree">
        {running !== null && <div class="item" title={running.scene.path}><Icon name="scene" /><span class="cut grow">{running.scene.name}</span></div>}
        {rows.map(({ node, depth }, index) => {
          const isChosen = chosen.value === node;
          const note = noteOf(node);
          return (
            <div key={index} role="treeitem" aria-selected={isChosen} title={node.constructor === incline.Node2D ? undefined : node.constructor.name} class={`item ${isChosen ? 'selected' : ''} ${node.visible && node.enabled ? '' : 'off'}`} style={`padding-left: ${12 + depth * 14}px`} onClick={() => { chosen.value = node; }}>
              {node.children.length > 0 && <button type="button" class={`caret ${folded.value.has(node) ? 'folded' : ''}`} style={`left: ${depth * 14 - 2}px`} aria-label={folded.value.has(node) ? 'Unfold' : 'Fold'} onClick={(event) => { event.stopPropagation(); fold(node); }}><Icon name={folded.value.has(node) ? 'fold' : 'unfold'} /></button>}
              <Icon name={iconOf(node)} /><span class="cut grow">{node.name}</span>
              {note !== null && <span class="mono small" style={`color: var(${note.isNew ? '--good' : isChosen ? '--select' : '--muted'})`}>{note.text}</span>}
            </div>
          );
        })}
        {rows.length >= MOST_ROWS && <div class="row mut">Only the first {MOST_ROWS} are shown.</div>}
      </div>
    </>
  );
}

/** What someone wants to see all the time, by the id of the project. */
const watched = kept<Readonly<Record<string, readonly string[]>>>('play.watch', {});
/** The place in the list whose text is being changed. */
const writing = signal<number | null>(null);

function setWatch(index: number, text: string): void {
  const { id } = project.peek()!.info;
  const list = [...(watched.peek()[id] ?? [])];
  if (text.trim() === '') list.splice(index, 1);
  else list[index] = text.trim();
  batch(() => { watched.value = { ...watched.peek(), [id]: list }; writing.value = null; });
}

function read(run: () => unknown): { readonly text: string; readonly color: string; readonly about?: string } {
  try {
    const value = run();
    return { text: written(value), color: colorOf(value) };
  } catch (error) {
    return { text: error instanceof SyntaxError ? 'can’t be read' : 'not there', color: 'var(--muted)', about: String(error) };
  }
}

export function Watches() {
  void tick.value;
  const running = game.value;
  const own = watched.value[project.value!.info.id] ?? [];
  const row = (key: string, label: ComponentChildren, run: (running: NonNullable<typeof game.value>) => unknown, more: ComponentChildren = null) => {
    const value = running === null ? null : read(() => run(running));
    return <div key={key} class="row watched">{label}{value !== null && <span class="cut" style={`color: ${value.color}`} title={value.about ?? value.text}>{value.text}</span>}{more}</div>;
  };
  const field = (index: number) => <div key="field" class="row"><WatchField text={own[index] ?? ''} onDone={(text) => setWatch(index, text)} /></div>;
  return (
    <div class="watches">
      <div class="head" style="border-top: 1px solid var(--line)"><span class="grow">Watch</span><Button small icon="add" title="Shows a value of the running game all the time" onClick={() => { writing.value = own.length; }}>Add</Button></div>
      <div class="mono list">
        {own.map((text, index) => (writing.value === index ? field(index) : row(`own ${index}`,
          <button type="button" class="grow cut" title={`${text}\nClick to change it`} onClick={() => { writing.value = index; }}>{text}</button>, (now) => runLine(text, now, chosen.peek()),
          <button type="button" class="remove" aria-label={`Stop watching ${text}`} title="Remove" onClick={() => setWatch(index, '')}><Icon name="close" size={10} /></button>)))}
        {writing.value === own.length && field(own.length)}
        {[...(running?.debug.watched ?? [])].map(([label, run]) => row(`debug ${label}`, <span class="grow cut" title="From Debug.watch in a script">{label}</span>, run))}
        {own.length === 0 && writing.value === null && (running?.debug.watched.size ?? 0) === 0 && <div class="row mut" style="font-family: Inter, sans-serif">Add what you want to keep an eye on, such as Player.position.x.</div>}
      </div>
    </div>
  );
}

function WatchField({ text, onDone }: { text: string; onDone: (text: string) => void }) {
  return (
    <input class="field mono" aria-label="What to watch" placeholder="Player.position.x" defaultValue={text} spellcheck={false} ref={(input) => input?.focus()}
      onBlur={(event) => { if (writing.peek() !== null) onDone(event.currentTarget.value); }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') onDone(event.currentTarget.value);
        if (event.key === 'Escape') writing.value = null;
      }} />
  );
}

// On the right

/** The node of the open scene that a running one was made from, by the names above it. */
function sourceOf(node: LiveNode): EditNode | null {
  if (scenePath.peek() !== game.peek()?.scene.path) return null;
  let list = scene.peek()?.nodes ?? [];
  let found: EditNode | null = null;
  for (const name of namesOf(node)) {
    found = list.find(({ def }) => def.name === name) ?? null;
    if (found === null) return null;
    list = found.children;
  }
  return found;
}

/** The fields of a script with their first values, which have to be loaded. */
const firsts = new WeakMap<object, readonly ExposedField[]>();
const asked = new WeakSet<object>();

/** What a field of a script would be without the changes of the game, as scene files write it. Nothing if that isn't known. */
function authoredOf(node: LiveNode, script: NodeDef['script']): ReadonlyMap<string, unknown> {
  const kind = node.constructor;
  if (script !== undefined && !asked.has(kind)) {
    asked.add(kind);
    exposedOf(script.file).then((list) => { firsts.set(kind, list); tick.value += 1; }, () => asked.delete(kind));
  }
  return new Map((firsts.get(kind) ?? []).map(({ name, first }) => [name, script?.props?.[name] ?? first]));
}

/** As scene files write it. */
const asInFile = (value: unknown, type?: string): unknown => {
  if (type === 'color' && typeof value === 'number') return `#${value.toString(16).padStart(6, '0').toUpperCase()}`;
  return typeof value === 'object' && value !== null && 'x' in value && 'y' in value && !isLive(value) ? [value.x, value.y] : value;
};
/** Whether a value that a scene file can hold isn't the one in it any more. */
function isOther(now: unknown, before: unknown): boolean {
  if (before === undefined || (typeof now === 'object' && !Array.isArray(now))) return false;
  if (typeof now === 'number' && typeof before === 'number') return Math.abs(now - before) > 1e-6;
  return (typeof now === 'string' && typeof before === 'string' && /^#/.test(now) ? now.toUpperCase() !== before.toUpperCase() : JSON.stringify(now) !== JSON.stringify(before));
}

/** What someone has changed here. Where the game takes a node by itself isn't worth keeping. */
const edited = new Map<LiveNode, Set<'position' | 'rotation'>>();
effect(() => { void game.value; edited.clear(); });
const touch = (node: LiveNode, what?: 'position' | 'rotation'): void => {
  const known = edited.get(node) ?? new Set();
  edited.set(node, known);
  if (what !== undefined) known.add(what);
  tick.value += 1;
};

/** What the scene would have to say about a node to be as the game is now. Null if it says that already. */
function changesOf(node: LiveNode): { readonly source: EditNode; readonly change: (def: NodeDef) => NodeDef } | null {
  const source = sourceOf(node);
  if (source === null) return null;
  const { script } = { ...inheritedDef(source), ...source.def };
  const authored = authoredOf(node, script);
  const options = exposedOptions(node.constructor as typeof incline.SceneNode);
  const props = [...authored].flatMap(([name, before]) => { const now = asInFile((node as unknown as Record<string, unknown>)[name], options.get(name)?.type); return isOther(now, before) ? [[name, now] as const] : []; });
  const places = edited.get(node);
  if (props.length === 0 && (places === undefined || places.size === 0)) return null;
  return {
    source,
    change: (def) => ({
      ...def, ...(places?.has('position') && { position: [round(node.position.x), round(node.position.y)] as const }), ...(places?.has('rotation') && { rotation: round(node.rotation, 5) }),
      ...(props.length > 0 && script !== undefined && { script: { ...script, props: { ...script.props, ...Object.fromEntries(props) } } }),
    }),
  };
}

/** Of the chosen node, and of all others that someone has changed here. */
function keepChanges(): void {
  const names: string[] = [];
  for (const node of new Set([...edited.keys(), ...(chosen.peek() === null ? [] : [chosen.peek()!])])) {
    const found = node.alive ? changesOf(node) : null;
    if (found === null) continue;
    editDef(found.source.id, 'Keep changes from the game', found.change);
    names.push(node.name);
  }
  edited.clear();
  tick.value += 1;
  if (names.length > 0) toast('good', `Kept in ${names.join(', ')}`, 'What was changed is in the scene now.');
  else toast('info', 'Nothing to keep', 'All that can be kept is as in the scene.');
}

/** A value that is only shown, until someone clicks it. */
function Plain({ name, value, onChange }: { name: string; value: unknown; onChange: (value: unknown) => void }) {
  const [isOpen, setOpen] = useState(false);
  if (isLive(value)) return <button type="button" class="plain cut" title="Shows this node" onClick={() => { chosen.value = value; }}>{value.name}</button>;
  const isSimple = ['number', 'boolean', 'string'].includes(typeof value);
  if (isOpen && isSimple) {
    return (
      <input class="field mono" aria-label={name} defaultValue={String(value)} ref={(input) => input?.focus()} onBlur={() => setOpen(false)} onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') setOpen(false);
        if (event.key !== 'Enter') return;
        const { value: text } = event.currentTarget;
        const next = typeof value === 'number' ? Number(text.replace(',', '.')) : typeof value === 'boolean' ? /^(true|yes|1)$/i.test(text.trim()) : text;
        if (typeof next !== 'number' || (text.trim() !== '' && Number.isFinite(next))) onChange(next);
        setOpen(false);
      }} />
    );
  }
  const text = written(value);
  if (!isSimple) return <span class="mono cut" style={`color: ${colorOf(value)}`} title={text}>{text}</span>;
  return <button type="button" class="plain mono cut" style={`color: ${colorOf(value)}`} title={typeof value === 'boolean' ? 'Click to turn it around' : 'Click to change it'} aria-label={`${name}: ${text}`} onClick={() => { if (typeof value === 'boolean') onChange(!value); else setOpen(true); }}>{text === '' ? '“”' : text}</button>;
}

/** Of the engine's own nodes. What is left is from the script. */
const ENGINE_FIELDS = new Set(['position', 'scale', 'skew', 'offset', 'body', 'text']);

function Fields({ node, script }: { node: LiveNode; script: NodeDef['script'] }) {
  const live = node as unknown as Record<string, unknown>;
  const authored = authoredOf(node, script);
  const options = exposedOptions(node.constructor as typeof incline.SceneNode);
  const others = Object.keys(node).filter((name) => !options.has(name) && !ENGINE_FIELDS.has(name) && !name.startsWith('_') && typeof live[name] !== 'function');
  const set = (name: string, value: unknown): void => { live[name] = value; touch(node); };
  return (
    <>
      {[...options].map(([name, { type, unit, min, max, step, choices }]) => {
        const value = live[name];
        const now = asInFile(value, type);
        const before = authored.get(name);
        const changed = isOther(now, before);
        const was = changed ? <span class="mono mut was" title="In the scene">was {typeof before === 'number' ? show(before) : inspect(before)}</span> : null;
        const field = ((): ComponentChildren => {
          if (choices !== undefined) return <Select label={name} changed={changed} value={String(value)} options={choices.map(String)} onChange={(next) => set(name, choices.find((each) => String(each) === next))} />;
          if (type === 'color' && typeof now === 'string') return <ColorField label={name} changed={changed} value={now} onChange={(next) => set(name, typeof value === 'number' ? Number.parseInt(next.slice(1), 16) : next)} />;
          if (typeof value === 'number') return <NumberField label={name} changed={changed} unit={unit} min={min} max={max} step={step} value={value} onChange={(next) => { if (next !== null) set(name, next); }} />;
          if (typeof value === 'boolean') return <Check label={name} value={value} onChange={(next) => set(name, next)} />;
          if (typeof value === 'string') return <TextField label={name} changed={changed} value={value} onChange={(next) => set(name, next)} />;
          if (Array.isArray(now) && !Array.isArray(value) && now.every((each) => typeof each === 'number')) {
            const point = value as { x: number; y: number };
            return (['x', 'y'] as const).map((axis) => <NumberField key={axis} label={`${name} ${axis}`} changed={changed} value={point[axis]} onChange={(next) => { if (next !== null) { point[axis] = next; touch(node); } }} />);
          }
          return <Plain name={name} value={value} onChange={(next) => set(name, next)} />;
        })();
        return <Row key={name} label={name}>{field}{was}</Row>;
      })}
      {others.map((name) => <Row key={`own ${name}`} label={name}><Plain name={name} value={live[name]} onChange={(next) => set(name, next)} /></Row>)}
    </>
  );
}

export function LiveInspector() {
  void tick.value;
  const running = game.value;
  const node = running !== null && chosen.value?.alive === true ? chosen.value : null;
  return (
    <>
      <div class="head"><span class="grow cut">{node === null ? 'Live inspector' : `Live inspector · ${node.name}`}</span></div>
      <div class="scroll live-inspector">
        {running !== null && (node === null ? <div class="row mut" style="padding: 8px 12px">Choose a node on the left to see and change it.</div> : <Chosen key={namesOf(node).join('/')} node={node} />)}
        {running !== null && <Health />}
      </div>
    </>
  );
}

function Chosen({ node }: { node: LiveNode }) {
  const source = sourceOf(node);
  const script = source === null ? undefined : { ...inheritedDef(source), ...source.def }.script;
  const inWorld = node instanceof incline.Node2D;
  const shown = inWorld ? (['animator', 'timeline'] as const).find((name) => node.has(name) && node[name].current !== null) : undefined;
  const places = edited.get(node);
  return (
    <>
      <div class="note">Edits made while playing are thrown away on Stop. {source !== null ? <a onClick={keepChanges} title="Puts what is marked here, and what you have changed of other nodes, into the scene">Keep changes</a> : 'This node isn’t in the open scene, so they can’t be kept.'}</div>
      {inWorld && <Row label="Position"><NumberField label="Position X" unit="m" digits={2} changed={places?.has('position')} value={short(node.position.x)} onChange={(value) => { node.position.x = value ?? 0; touch(node, 'position'); }} /><NumberField label="Position Y (down)" unit="m" digits={2} changed={places?.has('position')} value={short(node.position.y)} onChange={(value) => { node.position.y = value ?? 0; touch(node, 'position'); }} /></Row>}
      {inWorld && node.has('body') && <Row label="Velocity"><NumberField label="Velocity X" unit="m/s" digits={2} value={short(node.body.velocity.x)} onChange={(value) => { node.body.velocity.x = value ?? 0; }} /><NumberField label="Velocity Y" unit="m/s" digits={2} value={short(node.body.velocity.y)} onChange={(value) => { node.body.velocity.y = value ?? 0; }} /></Row>}
      {shown !== undefined && <Row label="Animation"><span class="mono cut">{node[shown].current} · {shown === 'animator' ? `frame ${node.animator.frame}` : `${node.timeline.time.toFixed(2)} s`}{!node[shown].playing && ' · ended'}</span></Row>}
      <Fields node={node} script={script} />
      <Section name="live node" title="Node" icon="node">
        {inWorld && <Row label="Rotation"><NumberField label="Rotation" unit="°" step={1} changed={places?.has('rotation')} value={short((node.rotation * 180) / Math.PI)} onChange={(value) => { node.rotation = ((value ?? 0) * Math.PI) / 180; touch(node, 'rotation'); }} /></Row>}
        <Row label="Options"><Check value={node.visible} onChange={(value) => { node.visible = value; }}>Visible</Check><Check value={node.enabled} onChange={(value) => { node.enabled = value; }}>Enabled</Check></Row>
      </Section>
    </>
  );
}

// How the game is doing

export const TIMES: readonly (readonly [key: 'scripts' | 'physics' | 'render' | 'audio', name: string, color: string])[] = [
  ['scripts', 'Scripts', 'var(--audio)'], ['physics', 'Physics', 'var(--good)'], ['render', 'Rendering', 'var(--select)'], ['audio', 'Audio', 'var(--accent)'],
];
export const meanOf = (list: readonly Frame[], key: Exclude<keyof Frame, 'cause'>): number => list.reduce((sum, frame) => sum + frame[key], 0) / (list.length || 1);

/** Bytes as people read them. */
export const sizeOf = (bytes: number): string => (bytes < 1000 ? `${bytes} B` : bytes < 100_000 ? `${(bytes / 1000).toFixed(1)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** For what is counted in megabytes. */
export const megabytes = (bytes: number): string => (bytes > 0 && bytes < 50_000 ? '< 0.1 MB' : `${(bytes / 1e6).toFixed(1)} MB`);

/** Frames that took far longer than the others beside them. */
function spikesOf(list: readonly Frame[]): ReadonlySet<Frame> {
  const usual = list.map(({ total }) => total).toSorted((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
  return new Set(list.filter(({ total }) => total > usual * 2.5 && total > usual + 3));
}

function aboutSpikes(spikes: ReadonlySet<Frame>): string {
  if (spikes.size === 0) return 'No spikes.';
  const [longest] = [...spikes].toSorted((a, b) => b.total - a.total) as [Frame];
  const [name] = TIMES.toSorted(([a], [b]) => longest[b] - longest[a])[0]!.slice(1) as [string];
  const why = longest.cause === null ? `, most of it for ${name.toLowerCase()}` : ` when ${longest.cause}`;
  return spikes.size === 1 ? `One spike: ${longest.total.toFixed(1)} ms${why}.` : `${spikes.size} spikes, the longest ${longest.total.toFixed(1)} ms${why}.`;
}

function Health() {
  void tick.value;
  const running = game.value!;
  const recent = frames.slice(-30);
  const total = meanOf(recent, 'total');
  // The time that there is for a frame, cut and not rounded.
  const most = 1000 / Math.min(project.value!.settings.value.value.display?.frameRate ?? 60, 60);
  const last = frames.slice(-120);
  const spikes = spikesOf(last);
  // Each bar is two frames, and shows the longer one.
  const bars = Array.from({ length: Math.ceil(last.length / 2) }, (_, index) => last.slice(index * 2, index * 2 + 2).reduce((a, b) => (b.total > a.total ? b : a)));
  const top = Math.max(...bars.map((frame) => frame.total / 0.95), meanOf(last, 'total') * 5, 0.5);
  const memory = running.memory;
  const scripts = scriptMemory();
  return (
    <>
      <div class="section">Frame time · {total.toFixed(1)} ms of {Math.floor(most * 10) / 10}</div>
      <div class="frame-time">{TIMES.map(([key, name, color]) => <span key={key} title={name} style={`width: ${(meanOf(recent, key) / most) * 100}%; background: ${color}`} />)}</div>
      {TIMES.map(([key, name, color]) => <div key={key} class="row"><span class="dot" style={`background: ${color}`} /><span class="grow">{name}</span><span class="mono">{meanOf(recent, key).toFixed(1)} ms</span></div>)}
      <div class="section">Last 120 frames</div>
      <div class="frame-bars" role="img" aria-label="How long each of them took">{Array.from({ length: 60 - bars.length }, (_, index) => <span key={`none ${index}`} />)}{bars.map((frame, index) => <span key={index} style={`height: ${(frame.total / top) * 100}%; background: var(${spikes.has(frame) ? '--accent' : '--good'})`} />)}</div>
      <div class="row mut">{aboutSpikes(spikes)}</div>
      <div class="section">Memory</div>
      <div class="row" title="What scripts, the engine’s own ones included, have come to hold since the game started"><span class="grow">Script memory</span>{scripts === null ? <span class="mut" title="Other browsers don’t say it">only in Chrome and Edge</span> : <span class="mono">{megabytes(scripts)}</span>}</div>
      <div class="row"><span class="grow">Textures on GPU</span><span class="mono">{megabytes(memory.textures)}</span></div>
      <div class="row"><span class="grow">Audio buffers</span><span class="mono">{megabytes(memory.sounds)}</span></div>
      <div class="section">Hot reload</div>
      <div class="row mut" style="padding-bottom: 10px"><span>{hotReload.value ? 'Saving a script in any language rebuilds it and swaps it in without restarting. Scene edits need a restart.' : <>It is off, so changes need a restart. <a onClick={() => { workspace.value = 'Settings'; }}>Turn it on in the settings</a></>}</span></div>
    </>
  );
}
