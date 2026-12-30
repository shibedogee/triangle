/** The Shaders sheet: a graph of nodes or text, what is made from it for each graphics API, and a preview with those of the project. */
import { batch, signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { readShader } from 'triangle/editor';
import { kindOf as fileKindOf } from 'triangle/files';
import { isScript } from '@triangle/scripts';
import { checkWgsl, glslFromWgsl, glslToWgsl, readGlsl, shaderToGlsl } from '@triangle/shaders';
import { createShader, newGlsl, newShader, nodesThat, openFile, showNode } from '../files.ts';
import { fileMenu } from '../panels/files.tsx';
import { API_NAMES, apisOf, AUTOMATIC, type GraphicsApi, rendererOf } from '../project/graphics.ts';
import { type Doc, nameOf, type OpenProject } from '../project/project.ts';
import { type Action, attempt, confirm, kept, messageOf, openArchive, openShader, project, sheetStatus, showSetting, toast, view } from '../state.ts';
import { Button, Check, ColorField, Empty, NumberField, Row, Select, show, Split, TextField } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { Long } from '../ui/long.tsx';
import { openMenu } from '../ui/overlays.tsx';
import { Ways } from '../ui/ways.tsx';
import { codeState, EditorView, showProblems } from '../scripts/code.ts';
import { goTo, wanted } from '../scripts/goto.ts';
import { add, arrange, change, codeOf, connect, disconnect, type Graph, type GraphNode, hasPicture, HEAD_HEIGHT, heightOf, isForScreen, isProperty, type Kind, kindOf, labelOf, nodeOf, readGraph, refuse, refuseName, remove, rename, ROW_HEIGHT, SAMPLES, setForScreen, SHOWN, TYPES, typeOf, warningsOf, widthOf, wireInto, writeCode, writeGraph } from './graph.ts';
import { archive, archivesOf, byHandOf, drawsNothing, glslPathOf, isOnlyForWebGpu, type Mistake, mistakeIn, mistakeOf, putBack } from './by-hand.ts';
import { startNaga } from './naga.ts';
import { explain, forWebGl2Only, switchGraphics, switchToAutomatic } from './switching.ts';
import { load, useLevel } from './level.ts';
import { createGlPreview, createGpuPreview, type Preview, samplePicture, type Source, type Values } from './preview.ts';

const COLORS: Readonly<Record<Kind, string>> = { number: '#C9CEDA', vec2: '#5BD68A', color: '#E97B5A' };
const SHAPES: Readonly<Record<Kind, string>> = { number: 'border-radius: 50%', vec2: 'border-radius: 1px; transform: rotate(45deg)', color: 'border-radius: 2px' };

const chosen = signal<string | null>(null);
const note = signal<string | null>(null);
const thumbs = kept('shader.thumbs', true);
const isMoving = signal(true);
const swept = signal<string | null>(null);
/** Which one is shown, in a project that is for both. */
const look = kept<GraphicsApi | 'both'>('shader.look', 'both');
const pictureOf = kept('shader.picture', '');
const isChecked = kept('shader.checker', false);
const codeTab = kept<'both' | 'wgsl' | 'glsl' | 'problems'>('shader.code', 'both');

/** What came of building the shader that is open. */
interface Built {
  readonly source: Source | null;
  /** What was made from it: GLSL from WGSL, or WGSL from GLSL. It is empty if that isn't needed. */
  readonly made: string;
  readonly error: Mistake | null;
  /** What would keep it from WebGPU, in a project that doesn't use that. */
  readonly limit: Mistake | null;
}
/** The last one, for the status bar. */
const lastBuilt = signal<{ readonly built: Built; readonly apis: readonly GraphicsApi[] } | null>(null);
sheetStatus.Shaders = () => {
  const now = lastBuilt.value;
  if (now === null || openShader.value === null) return null;
  const { built: { source, error, limit }, apis } = now;
  if (error !== null) return 'The shader has a mistake';
  return source === null ? null : `Shader built for ${apis.map((each) => API_NAMES[each]).join(' and ')}${limit === null ? '' : ', and WebGPU couldn’t run it'}`;
};
const NOTHING: Built = { source: null, made: '', error: null, limit: null };

/** Of WGSL that someone wrote, or that comes from a graph. */
async function buildWgsl(path: string, wgsl: string, apis: readonly GraphicsApi[]): Promise<Built> {
  try {
    await startNaga();
    if (!apis.includes('webgl2')) checkWgsl(wgsl);
    const glsl = apis.includes('webgl2') ? shaderToGlsl(wgsl) : null;
    return { ...NOTHING, source: readShader(path, wgsl, glsl), made: glsl ?? '' };
  } catch (error) {
    if (apis.length === 2 && isOnlyForWebGpu(wgsl)) return { ...NOTHING, error: { ...mistakeOf(error), api: 'webgl2' }, source: readShader(path, wgsl, null) };
    return { ...NOTHING, error: mistakeOf(error) };
  }
}

/** `path` is the shader that the GLSL in `file` belongs to. */
async function buildGlsl(path: string, file: string, glsl: string, apis: readonly GraphicsApi[]): Promise<Built> {
  await startNaga();
  const error = mistakeIn(file, glsl, apis);
  // The preview shows what WebGL2 makes of it all the same.
  if (error !== null) return { ...NOTHING, error, source: error.api === 'webgpu' && apis.includes('webgl2') ? { ...readGlsl(file, glsl, null), name: path } : null };
  const wgsl = apis.includes('webgpu') ? glslToWgsl(file, glsl) : null;
  return { source: { ...readGlsl(file, glsl, wgsl), name: path }, made: wgsl ?? '', error: null, limit: wgsl === null ? mistakeIn(file, glsl, ['webgpu']) : null };
}

export function ShaderSheet() {
  const open = project.value!;
  const shaders = open.filesOfKind('shader');
  const path = openShader.value !== null && shaders.includes(openShader.value) ? openShader.value : (shaders[0] ?? null);
  useEffect(() => { if (openShader.peek() !== path) openShader.value = path; }, [path]);
  // A file that is written anew has another document.
  void [open.dirty.value, open.rewritten.value];
  const byHand = path === null ? null : byHandOf(open, path);
  const old = path !== null && openArchive.value !== null && archivesOf(open, path).includes(openArchive.value) ? openArchive.value : null;
  /** What is written in: GLSL that was put away, GLSL by hand, or the shader itself. */
  const file = old ?? byHand ?? path;
  const isGlsl = old !== null || byHand !== null;
  const doc = file === null ? null : open.textDoc(file);
  const text = doc?.value.value ?? '';
  const graph = useMemo(() => (isGlsl ? null : readGraph(text)), [text, isGlsl]);
  const code = useMemo(() => (graph === null ? text : codeOf(graph)), [graph, text]);
  const renderer = rendererOf(open.settings.value.value);
  const apis = useMemo(() => apisOf(open.settings.value.peek()), [open, renderer]);
  const [built, setBuilt] = useState<Built>(NOTHING);
  useEffect(() => {
    if (path === null || file === null) return;
    let isOver = false;
    const timer = setTimeout(() => void (isGlsl ? buildGlsl(path, file, code, apis) : buildWgsl(path, code, apis)).then((next) => { if (!isOver) setBuilt((last) => (next.source === null && last.source?.name === path ? { ...next, source: last.source } : next)); }), 120);
    return () => { isOver = true; clearTimeout(timer); };
  }, [path, file, isGlsl, code, apis]);
  useEffect(() => { lastBuilt.value = { built, apis }; }, [built, apis]);
  /** Those that WebGL2 can't run, in a project that is for both. */
  const [lone, setLone] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!apis.includes('webgl2')) { setLone(new Set()); return; }
    let isOver = false;
    const timer = setTimeout(() => void startNaga().then(() => {
      if (isOver) return;
      setLone(new Set(shaders.filter((each) => byHandOf(open, each) === null && isOnlyForWebGpu(codeIn(open.text(each) ?? '')))));
    }).catch(() => {}), 200);
    return () => { isOver = true; clearTimeout(timer); };
  }, [open, apis, shaders.join('\n'), code]);
  useEffect(() => { batch(() => { chosen.value = null; note.value = null; swept.value = null; }); }, [path]);
  return (
    <div class="body">
      <div class="panel" style={`width: ${view.left.value || 240}px`}>
        <div class="head"><span class="grow">Shaders</span><Button small icon="add" onClick={(event) => newMenu(event.currentTarget)}>New</Button></div>
        <div style={`padding: 4px 0; overflow: auto; ${graph === null ? 'flex: 1; min-height: 0' : 'flex: none; max-height: 34%'}`}>
          {shaders.map((each) => <div key={each} class={`item shader ${each === path ? 'selected' : ''}`} role="button" tabIndex={0} title={each} onClick={() => choose(each)} onKeyDown={(event) => { if (event.key === 'Enter') choose(each); }} onContextMenu={(event) => { event.preventDefault(); fileMenu({ x: event.clientX, y: event.clientY }, each); }}><Icon name="file-shader" /><span class="grow cut">{nameOf(each)}</span>{lone.has(each) ? <span class="mono only" title="WebGL2 can’t run it">WebGPU only</span> : <span class="mono mut">{wayOf(open, each)}</span>}</div>)}
        </div>
        {graph !== null && doc !== null && <Library doc={doc} graph={graph} />}
      </div>
      <Split size={view.left} side="left" />
      {path === null || doc === null || file === null ? (
        <div class="main"><div class="panel" style="flex: 1"><Empty title="No shaders yet"><span>A shader changes how sprites, layers or the whole picture look.</span><div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: center">{Object.entries(SAMPLES).map(([name, { about }]) => <Button key={name} title={about} onClick={() => void fromSample(name)}>{name}</Button>)}</div></Empty></div></div>
      ) : (
        <>
          <div class="main">
            {old === null && <PutAway open={open} path={path} apis={apis} />}
            {graph === null ? <TextShader key={file} path={path} main={open.textDoc(path)} doc={doc} built={built} kind={old !== null ? 'archived' : isGlsl ? 'glsl' : 'wgsl'} /> : <GraphView key={path} doc={doc} graph={graph} />}
            <Split size={view.bottom} side="bottom" min={90} />
            {view.bottom.value > 0 && <Code path={path} file={file} graph={graph} code={code} built={built} apis={apis} isGlsl={isGlsl} />}
          </div>
          <Split size={view.right} side="right" />
          <div class="panel" style={`width: ${view.right.value || 304}px`}><About key={path} path={path} main={open.textDoc(path)} doc={doc} graph={graph} built={built} apis={apis} /></div>
        </>
      )}
    </div>
  );
}

const choose = (path: string): void => batch(() => { openShader.value = path; openArchive.value = null; });

const codeIn = (text: string): string => { const graph = readGraph(text); return graph === null ? text : codeOf(graph); };

/** How it is written, and what it is for if that isn't a sprite. */
function wayOf(open: OpenProject, path: string): string {
  const text = open.text(path) ?? '';
  const way = drawsNothing(open, path) ? 'archived' : byHandOf(open, path) !== null ? 'GLSL' : readGraph(text) === null ? 'WGSL text' : 'graph';
  return isForScreen(text) ? `${way} · screen` : way;
}

const newMenu = (at: Element): void => openMenu(at, [
  { heading: 'New' },
  { label: 'Graph', run: () => void fromSample('Plain') },
  { label: 'WGSL text', run: () => void attempt('Could not make the shader', () => createShader()) },
  { label: 'GLSL text', key: rendererOf(project.peek()!.settings.value.peek()) === 'webgl2' ? undefined : 'for WebGL2 only', run: () => void attempt('Could not make the shader', async () => { if (await forWebGl2Only(project.peek()!)) await newGlsl(); }) },
  null, { heading: 'Graphs to begin with' },
  ...Object.entries(SAMPLES).filter(([name]) => name !== 'Plain').map(([name, { about }]) => ({ label: `${name}: ${about.toLowerCase()}`, run: () => void fromSample(name) })),
]);
const fromSample = (name: string): Promise<unknown> => attempt('Could not make the shader', () => createShader(SAMPLES[name]!.file, writeGraph(SAMPLES[name]!.graph)));

function edit(doc: Doc<string>, label: string, graph: Graph, key: string | null = null): void {
  note.value = null;
  project.peek()!.history.change(doc, label, setForScreen(writeGraph(graph), isForScreen(doc.value.peek())), key);
}

/** What a shader is made for. Only the editor asks for it: the engine draws any of them on both. */
const Purpose = ({ doc }: { doc: Doc<string> }) => (
  <span style="width: 116px; flex: none; display: flex"><Select label="Shader kind" value={isForScreen(doc.value.value) ? 'screen' : 'sprite'} options={[{ value: 'sprite', label: 'Sprite shader' }, { value: 'screen', label: 'Screen shader' }]}
    onChange={(value) => project.peek()!.history.change(doc, 'Change the kind of the shader', setForScreen(doc.value.peek(), value === 'screen'))} /></span>
);

const Dot = ({ kind, isFull }: { kind: Kind; isFull: boolean }) => <span style={`box-sizing: border-box; width: 8px; height: 8px; flex: none; border: 1.5px solid ${COLORS[kind]}; background: ${isFull ? COLORS[kind] : '#12141A'}; ${SHAPES[kind]}`} />;

/** Where the next node goes: into the middle of what is seen. */
let middle = { x: 200, y: 150 };

function Library({ doc, graph }: { doc: Doc<string>; graph: Graph }) {
  const [words, setWords] = useState('');
  const put = (type: string): void => {
    const shift = (graph.nodes.length % 5) * 18;
    const next = add(graph, type, middle.x + shift, middle.y + shift);
    edit(doc, `Add ${TYPES[type]!.name}`, next.graph);
    chosen.value = next.id;
  };
  return (
    <>
      <div class="head" style="border-top: 1px solid var(--line)">Add node</div>
      <div style="padding: 8px 12px 4px"><input class="field" type="search" aria-label="Search nodes" placeholder="Search nodes" value={words} onInput={(event) => setWords(event.currentTarget.value)} /></div>
      <div class="scroll library" style="padding-bottom: 8px">
        {(['Input', 'Math', 'Color', 'Pattern', 'Move UV'] as const).map((group) => {
          const types = Object.entries(TYPES).filter(([, type]) => type.group === group && `${type.name} ${type.about}`.toLowerCase().includes(words.toLowerCase()));
          return types.length === 0 ? null : <div key={group}><div class="mut" style="padding: 7px 12px 2px; font-size: 11px; font-weight: 600">{group}</div>{types.map(([type, { name, about, outputs }]) => <button key={type} type="button" title={about} onClick={() => put(type)}><Dot kind={outputs[0]![1] === 'any' ? 'number' : (outputs[0]![1] as Kind)} isFull /><span>{name}</span><span class="grow cut mut" style="font-size: 11px; text-align: left">{about}</span></button>)}</div>;
        })}
      </div>
      <div class="legend">{(['number', 'vec2', 'color'] as const).map((kind) => <span key={kind}><Dot kind={kind} isFull />{kind}</span>)}</div>
    </>
  );
}

// The graph

type Drag =
  | { readonly kind: 'pan'; readonly x: number; readonly y: number; readonly panX: number; readonly panY: number }
  | { readonly kind: 'node'; readonly id: string; readonly x: number; readonly y: number; readonly nodeX: number; readonly nodeY: number }
  | { readonly kind: 'wire'; readonly from: string; readonly cut: string | null };

/** Where a port is, in the graph's own pixels. */
function portAt(graph: Graph, end: string, side: 'inputs' | 'outputs'): { x: number; y: number } {
  const id = nodeOf(end);
  const node = graph.nodes.find((each) => each.id === id)!;
  const index = typeOf(node)[side].findIndex(([name]) => `${id}.${name}` === end);
  return { x: node.x + (side === 'outputs' ? widthOf(node) : 0), y: node.y + HEAD_HEIGHT + 4 + index * ROW_HEIGHT + ROW_HEIGHT / 2 };
}

function curve(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const bend = Math.max(24, Math.min(90, Math.abs(b.x - a.x) * 0.5));
  return `M${a.x} ${a.y} C${a.x + bend} ${a.y} ${b.x - bend} ${b.y} ${b.x} ${b.y}`;
}

const canvases = new Map<string, HTMLCanvasElement>();

function GraphView({ doc, graph }: { doc: Doc<string>; graph: Graph }) {
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [{ x: panX, y: panY, zoom }, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const [loose, setLoose] = useState<{ readonly from: string; readonly x: number; readonly y: number } | null>(null);
  const [menu, setMenu] = useState<{ readonly from: string; readonly x: number; readonly y: number } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const { history } = project.value!;
  const place = (event: { readonly clientX: number; readonly clientY: number }): { x: number; y: number } => { const box = host.current!.getBoundingClientRect(); return { x: (event.clientX - box.left - panX) / zoom, y: (event.clientY - box.top - panY) / zoom }; };
  const fit = (): void => {
    const box = host.current!;
    const [left, top] = [Math.min(...graph.nodes.map(({ x }) => x)), Math.min(...graph.nodes.map(({ y }) => y))];
    const [right, bottom] = [Math.max(...graph.nodes.map((node) => node.x + widthOf(node))), Math.max(...graph.nodes.map((node) => node.y + heightOf(node, thumbs.peek())))];
    const next = Math.min(Math.max(Math.min((box.clientWidth - 48) / (right - left), (box.clientHeight - 48) / (bottom - top)), 0.3), 1.25);
    setView({ zoom: next, x: (box.clientWidth - (right - left) * next) / 2 - left * next, y: (box.clientHeight - (bottom - top) * next) / 2 - top * next });
  };
  useEffect(fit, []);
  useEffect(() => { const box = host.current!; middle = { x: (box.clientWidth / 2 - panX) / zoom - 60, y: (box.clientHeight / 2 - panY) / zoom - 40 }; });
  const join = (from: string, to: string): void => {
    if (graph.wires.some((wire) => wire.from === from && wire.to === to)) return setPending(null);
    const why = refuse(graph, from, to);
    if (why !== null) note.value = why;
    else edit(doc, 'Connect', connect(graph, from, to));
    setPending(null);
  };
  const zoomTo = (wanted: number, x: number, y: number): void => {
    const next = Math.min(Math.max(wanted, 0.25), 2.5);
    setView({ zoom: next, x: x - ((x - panX) / zoom) * next, y: y - ((y - panY) / zoom) * next });
  };
  const zoomAt = (event: WheelEvent): void => {
    event.preventDefault();
    const box = host.current!.getBoundingClientRect();
    zoomTo(zoom * 1.0015 ** -event.deltaY, event.clientX - box.left, event.clientY - box.top);
  };
  const zoomBy = (steps: number): void => zoomTo((Math.round(zoom * 10) + steps) / 10, host.current!.clientWidth / 2, host.current!.clientHeight / 2);
  const start = (event: PointerEvent, next: Drag): void => { event.stopPropagation(); host.current!.setPointerCapture(event.pointerId); host.current!.focus({ preventScroll: true }); drag.current = next; setMenu(null); };
  const move = (event: PointerEvent): void => {
    const now = drag.current;
    if (now === null) return;
    if (now.kind === 'pan') return setView({ zoom, x: now.panX + event.clientX - now.x, y: now.panY + event.clientY - now.y });
    if (now.kind === 'wire') {
      if (now.cut !== null && graph.wires.some(({ to }) => to === now.cut)) edit(doc, 'Disconnect', disconnect(graph, now.cut));
      return setLoose({ from: now.from, ...place(event) });
    }
    const at = place(event);
    if (Math.hypot(at.x - now.x, at.y - now.y) * zoom < 3 && graph.nodes.find(({ id }) => id === now.id)!.x === now.nodeX) return;
    edit(doc, 'Move node', change(graph, now.id, (node) => ({ ...node, x: Math.round(now.nodeX + at.x - now.x), y: Math.round(now.nodeY + at.y - now.y) })), `move ${now.id}`);
  };
  const end = (event: PointerEvent): void => {
    const now = drag.current;
    drag.current = null;
    history.seal();
    if (now?.kind !== 'wire' || loose === null) return;
    setLoose(null);
    const at = place(event);
    let best: { to: string; far: number } | null = null;
    for (const node of graph.nodes) for (const [name] of typeOf(node).inputs) {
      const to = `${node.id}.${name}`;
      const port = portAt(graph, to, 'inputs');
      // The name beside a port counts too.
      const far = at.x >= port.x - 14 && at.x <= port.x + 70 && Math.abs(at.y - port.y) <= ROW_HEIGHT / 2 ? Math.abs(at.y - port.y) : Math.hypot(port.x - at.x, port.y - at.y);
      if (far < 16 && (best === null || far < best.far)) best = { to, far };
    }
    if (best !== null) join(now.from, best.to);
    else if (now.cut === null) setMenu({ from: now.from, ...at });
  };
  const key = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLInputElement) return;
    const id = chosen.peek();
    const by = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[event.key];
    if (event.key === 'Escape') { setPending(null); setMenu(null); note.value = null; } else if (id === null) return;
    else if ((event.key === 'Delete' || event.key === 'Backspace') && id !== 'output') { edit(doc, 'Delete node', remove(graph, [id])); chosen.value = null; } else if (by !== undefined) edit(doc, 'Move node', change(graph, id, (node) => ({ ...node, x: node.x + by[0]!, y: node.y + by[1]! })), `keys ${id}`);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const used = new Set(graph.nodes.map(({ id }) => id));
  for (const { id } of warningsOf(graph)) used.delete(id);
  const got = menu === null ? null : kindOf(graph, menu.from);
  const { value: selected } = chosen;
  return (
    <>
      <div class="tool">
        <b class="cut">{nameOf(doc.path)}</b><Purpose doc={doc} /><span class="grow" />
        <Button icon="undo" disabled={!history.canUndo} onClick={() => history.undo()}>Undo</Button>
        <Button icon="tidy" title="Puts the nodes into columns" onClick={() => edit(doc, 'Arrange', arrange(graph))}>Arrange</Button>
        <Check value={thumbs.value} onChange={(value) => { thumbs.value = value; }}>Node previews</Check>
        <Button icon="zoom-out" title="Zoom out" onClick={() => zoomBy(-1)} /><Button class="mono" title="Show the whole graph" onClick={fit}>{Math.round(zoom * 100)}%</Button><Button icon="zoom-in" title="Zoom in" onClick={() => zoomBy(1)} />
        <Button icon="script" onClick={() => void confirm('Go on with text?', 'The WGSL stays, and you can write in it. The graph is taken out of the file. This can’t be undone.', 'Convert to text').then((yes) => { if (yes) void project.peek()!.write(doc.path, setForScreen(codeOf(graph), isForScreen(doc.value.peek()))); })}>Convert to WGSL text…</Button>
      </div>
      <div style="flex: 1; min-height: 0; position: relative; display: flex">
        <div ref={host} tabIndex={0} role="group" aria-label="Shader graph" onKeyDown={key} onWheel={zoomAt} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
          onPointerDown={(event) => { if (event.button > 1) return; if (event.button === 0) chosen.value = null; setPending(null); start(event, { kind: 'pan', x: event.clientX, y: event.clientY, panX, panY }); }}
          style={`flex: 1; position: relative; overflow: hidden; touch-action: none; user-select: none; outline-offset: -2px; background-color: var(--well); background-image: linear-gradient(#1B1E26 1px, transparent 1px), linear-gradient(90deg, #1B1E26 1px, transparent 1px); background-size: ${24 * zoom}px ${24 * zoom}px; background-position: ${panX}px ${panY}px`}>
          <div style={`position: absolute; left: 0; top: 0; transform-origin: 0 0; transform: translate(${panX}px, ${panY}px) scale(${zoom})`}>
            <svg aria-hidden="true" width="1" height="1" style="position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none" fill="none">
              {graph.wires.map((wire) => { const isNear = [wire.from, wire.to].some((each) => nodeOf(each) === selected); return <path key={wire.to} d={curve(portAt(graph, wire.from, 'outputs'), portAt(graph, wire.to, 'inputs'))} stroke={COLORS[kindOf(graph, wire.from)]} stroke-width={isNear ? 2.5 : 1.5} opacity={isNear || selected === null ? 1 : 0.6} />; })}
              {loose !== null && <path d={curve(portAt(graph, loose.from, 'outputs'), loose)} stroke="#fff" stroke-width="2" />}
            </svg>
            {graph.nodes.map((node) => <NodeBox key={node.id} node={node} graph={graph} isUsed={used.has(node.id)} isChosen={node.id === selected}
              onDown={(event) => { if (event.button !== 0) return; chosen.value = node.id; const at = place(event); start(event, { kind: 'node', id: node.id, x: at.x, y: at.y, nodeX: node.x, nodeY: node.y }); }}
              onPort={(event, end_, side) => {
                if (event.button !== 0) return;
                chosen.value = node.id;
                if (side === 'outputs') start(event, { kind: 'wire', from: end_, cut: null });
                else {
                  const wire = graph.wires.find(({ to }) => to === end_);
                  if (pending === null && wire !== undefined) start(event, { kind: 'wire', from: wire.from, cut: end_ });
                  else event.stopPropagation();
                }
              }}
              onPick={(end_, side) => { if (side === 'outputs') { setPending(end_); note.value = 'Now pick an input to connect to. Esc stops this.'; } else if (pending !== null) join(pending, end_); }} />)}
            {menu !== null && got !== null && (
              <div class="card" style={`position: absolute; left: ${menu.x}px; top: ${menu.y}px; width: 230px; z-index: 5; padding: 4px; background: var(--raised); border-color: var(--strong); box-shadow: 0 8px 24px rgb(0 0 0 / .5)`} onPointerDown={(event) => event.stopPropagation()}>
                <div class="mut" style="display: flex; padding: 4px 8px; font-size: 11px"><span class="grow">Nodes that take a {got}</span><button type="button" class="caret" aria-label="Close" onClick={() => setMenu(null)}><Icon name="close" /></button></div>
                {Object.entries(TYPES).filter(([, type]) => type.group !== '' && type.inputs.some(([, kind]) => kind === 'any' || kind === got || got === 'number')).slice(0, 14).map(([type, { name, about, inputs }]) => (
                  <button key={type} type="button" class="item" style="width: 100%; background: none; border: 0; cursor: pointer" onClick={() => {
                    const next = add(graph, type, menu.x, menu.y);
                    const input = (inputs.find(([, kind]) => kind === got) ?? inputs.find(([, kind]) => kind === 'any') ?? inputs[0]!)[0];
                    edit(doc, `Add ${name}`, connect(next.graph, menu.from, `${next.id}.${input}`));
                    chosen.value = next.id;
                    setMenu(null);
                  }}>{name}<span class="grow cut mut" style="text-align: left">{about}</span></button>
                ))}
              </div>
            )}
          </div>
        </div>
        <span class="mut" style="position: absolute; left: 10px; bottom: 10px; padding: 4px 8px; background: var(--panel); border: 1px solid var(--line); border-radius: 4px; font-size: 11px; pointer-events: none">Drag from a port to connect. Drop on empty space to add a node.</span>
        {note.value !== null && <div role="status" style="position: absolute; left: 10px; top: 10px; max-width: 440px; padding: 8px 12px; display: flex; gap: 10px; background: var(--accent-wash); color: #FFD580; border-radius: 6px"><span>{note.value}</span><button type="button" class="caret" aria-label="Close" onClick={() => { note.value = null; }}><Icon name="close" /></button></div>}
      </div>
    </>
  );
}

interface NodeProps {
  readonly node: GraphNode;
  readonly graph: Graph;
  readonly isUsed: boolean;
  readonly isChosen: boolean;
  readonly onDown: (event: PointerEvent) => void;
  readonly onPort: (event: PointerEvent, end: string, side: 'inputs' | 'outputs') => void;
  readonly onPick: (end: string, side: 'inputs' | 'outputs') => void;
}

function NodeBox({ node, graph, isUsed, isChosen, onDown, onPort, onPick }: NodeProps) {
  const { id } = node;
  const { inputs, outputs } = typeOf(node);
  const isOwn = isProperty(node);
  const port = (name: string, index: number, side: 'inputs' | 'outputs'): ComponentChildren => {
    const end = `${id}.${name}`;
    const wire = side === 'inputs' ? wireInto(graph, id, name) : undefined;
    const wantedKind = typeOf(node)[side][index]![1];
    const kind = side === 'outputs' ? kindOf(graph, end) : wantedKind === 'any' ? (wire === undefined ? 'number' : kindOf(graph, wire.from)) : wantedKind;
    const dot = <Dot kind={kind} isFull={side === 'inputs' ? wire !== undefined : graph.wires.some(({ from }) => from === end)} />;
    const first = typeOf(node)[side][index]![2];
    const value = side === 'inputs' && wire === undefined && first !== undefined && node.type !== 'output' ? show(node.inputs?.[name] ?? first) : '';
    return (
      <button key={name} type="button" aria-label={`${labelOf(node)} ${side === 'inputs' ? 'input' : 'output'} ${name}`} onPointerDown={(event) => onPort(event, end, side)} onClick={() => onPick(end, side)}
        style={`position: absolute; ${side === 'inputs' ? 'left' : 'right'}: -9px; top: ${HEAD_HEIGHT + 3 + index * ROW_HEIGHT}px; height: ${ROW_HEIGHT}px; display: flex; align-items: center; gap: 6px; padding: 0 4px; border: 0; background: none; color: #C9CEDA; font: 11px Inter, sans-serif; cursor: crosshair; touch-action: none`}>
        {side === 'inputs' ? <>{dot}{name}<span class="mono mut">{value}</span></> : <>{isOwn ? '' : name}{dot}</>}
      </button>
    );
  };
  return (
    <div data-node={id} style={`position: absolute; left: ${node.x}px; top: ${node.y}px; width: ${widthOf(node)}px; height: ${heightOf(node, thumbs.value)}px; z-index: ${isChosen ? 3 : 2}; opacity: ${isUsed ? 1 : 0.55}; background: var(--panel); border: 1px solid ${isChosen ? 'var(--select)' : isOwn ? 'var(--accent)' : 'var(--strong)'}; border-radius: 6px; box-shadow: 0 4px 12px rgb(0 0 0 / .35)`} onPointerDown={onDown}>
      <div role="button" tabIndex={0} aria-label={`Node ${labelOf(node)}`} onFocus={() => { chosen.value = id; }} class={isOwn ? 'mono cut' : 'cut'} style={`height: 23px; line-height: 23px; padding: 0 8px; border-radius: 5px 5px 0 0; background: ${isChosen ? 'var(--select-wash)' : 'var(--raised)'}; font-weight: 600; cursor: grab`}>{labelOf(node)}</div>
      {inputs.map(([name], index) => port(name, index, 'inputs'))}
      {outputs.map(([name], index) => port(name, index, 'outputs'))}
      {node.type === 'number' && <span class="mono" style="position: absolute; left: 8px; top: 30px; font-size: 11px">{show(node.value as number)}</span>}
      {node.type === 'color' && <span style={`position: absolute; left: 8px; top: 31px; width: 44px; height: 14px; border-radius: 3px; background: ${node.value}`} />}
      {hasPicture(node, thumbs.value) && <canvas ref={(element) => { if (element === null) canvases.delete(id); else canvases.set(id, element); }} width={node.type === 'output' ? 128 : 96} height={node.type === 'output' ? 128 : 96} aria-hidden="true" style={`position: absolute; left: 50%; bottom: 5px; width: ${node.type === 'output' ? 90 : 52}px; height: ${node.type === 'output' ? 90 : 52}px; transform: translateX(-50%); border-radius: 3px; background: #0D0F13; pointer-events: none`} />}
    </div>
  );
}

// GLSL by hand

/** Goes on with the GLSL that is made from a shader as text. `renamed` are settings whose names mean something in GLSL. */
async function takeOver(open: OpenProject, path: string, wgsl: string): Promise<void> {
  if (!(await forWebGl2Only(open))) return;
  await startNaga();
  const { glsl, renamed } = glslFromWgsl(path, wgsl);
  await open.write(glslPathOf(path), glsl);
  if (renamed.length > 0) toast('warn', 'Some settings have other names now', `${renamed.map(({ from, to }) => `“${from}” is “${to}”`).join(', ')}, because GLSL uses the old ones itself. Scripts that set them need the new names.`, { label: 'Show the settings', run: () => goTo({ path: glslPathOf(path), line: 1, column: 1 }) });
}

const useAgain = (open: OpenProject, archived: string): Promise<void> => putBack(open, archived).then(() => { openArchive.value = null; });

/** Says that GLSL of this shader was put away, why, and how it comes back. */
function PutAway({ open, path, apis }: { open: OpenProject; path: string; apis: readonly GraphicsApi[] }) {
  const [newest] = archivesOf(open, path);
  const text = newest === undefined ? null : open.textDoc(newest).value.value;
  const [mistake, setMistake] = useState<Mistake | null | undefined>(undefined);
  useEffect(() => {
    setMistake(undefined);
    if (newest === undefined || text === null) return;
    let isOver = false;
    void startNaga().then(() => { if (!isOver) setMistake(mistakeIn(newest, text, apis)); });
    return () => { isOver = true; };
  }, [newest, text, apis]);
  if (newest === undefined || mistake === undefined) return null;
  const isEmpty = drawsNothing(open, path);
  // Someone went on without it.
  if (!isEmpty && byHandOf(open, path) !== null) return null;
  const why = mistake === null ? '' : `, because ${mistake.api === 'webgpu' ? 'WebGPU can’t run it' : 'it has a mistake'}: ${explain(mistake)}`;
  const ways: Action[] = [
    ...(mistake === null ? [{ label: 'Use it again', run: () => useAgain(open, newest) }] : []),
    ...(mistake?.api === 'webgpu' && mistakeIn(newest, text!, ['webgl2']) === null ? [{ label: 'Switch to WebGL2 only', run: async () => { await switchGraphics(open, 'webgl2'); } }] : []),
    { label: mistake !== null && mistake.line > 0 ? `Open line ${mistake.line}` : 'Look at it', run: () => goTo({ path: newest, line: Math.max(mistake?.line ?? 1, 1), column: Math.max(mistake?.column ?? 1, 1) }) },
  ];
  return <div class="note" style="flex: none; display: grid; gap: 4px"><span><Long text={isEmpty ? `${nameOf(path)} draws the picture as it is. What you wrote in it is archived${why}.` : `The GLSL that you wrote for ${nameOf(path)} is archived${why}. The one that is made from its WGSL is used.`} /></span><Ways ways={ways} /></div>;
}

// Shaders as text

const ABOUT = {
  wgsl: <>Written as WGSL text, so it has no graph. <span class="mono">picture(uv)</span> is the color at another place, <span class="mono">pictureSize()</span> the size in meters.</>,
  glsl: <>Written as GLSL text, so it has no graph. Uniforms are its settings. <span class="mono">picture(uv)</span> is the color at another place, <span class="mono">pictureSize()</span> the size in meters.</>,
  overGraph: <>GLSL text, used instead of the graph. Uniforms are its settings. <span class="mono">picture(uv)</span> is the color at another place, <span class="mono">pictureSize()</span> the size in meters.</>,
  archived: <>Archived, so no game uses it. You can go on with it here.</>,
};

/** `path` is the shader by the name that scripts use, and `doc` the file with the text. */
function TextShader({ path, main, doc, built, kind }: { path: string; main: Doc<string>; doc: Doc<string>; built: Built; kind: 'wgsl' | 'glsl' | 'archived' }) {
  const open = project.value!;
  const file = doc.path;
  const isOverGraph = kind === 'glsl' && file !== path && readGraph(open.text(path) ?? '') !== null;
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  useEffect(() => {
    const made = new EditorView({ parent: host.current!, state: codeState({ path: file, text: doc.value.peek(), onChange: (text) => { if (doc.value.peek() !== text) doc.value.value = text; } }) });
    editor.current = made;
    // Undo of another file can change this one too.
    const end = doc.value.subscribe((text) => { if (made.state.doc.toString() !== text) made.dispatch({ changes: { from: 0, to: made.state.doc.length, insert: text } }); });
    return () => { end(); made.destroy(); editor.current = null; };
  }, [doc]);
  const { value: place } = wanted;
  useEffect(() => {
    const now = editor.current;
    if (place?.path !== file || now === null) return;
    wanted.value = null;
    const line = now.state.doc.line(Math.min(Math.max(place.line, 1), now.state.doc.lines));
    now.dispatch({ selection: { anchor: Math.min(line.from + place.column - 1, line.to) }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
    now.focus();
  }, [place, file]);
  useEffect(() => {
    const now = editor.current;
    if (now === null) return;
    const { error } = built;
    const line = now.state.doc.line(Math.min(Math.max(error?.line ?? 1, 1), now.state.doc.lines));
    // While something newer is built, this can be about a text that was there before.
    showProblems(now, error === null ? [] : [{ from: line.from + /^\s*/.exec(line.text)![0].length, to: Math.max(line.to, line.from + 1), message: error.message, severity: 'error', code: 0, fixable: false }]);
  }, [built]);
  return (
    <>
      <div class="tool" style="height: auto; min-height: 36px; padding: 5px 10px"><b class="cut">{nameOf(kind === 'archived' ? file : path)}</b>{kind !== 'archived' && <Purpose doc={main} />}<span class="mut grow" style="font-size: 11px">{ABOUT[isOverGraph ? 'overGraph' : kind]}</span>
        {kind !== 'archived' && !isOverGraph && <Button small icon="add" title="Makes another shader, as a graph. This one stays as it is" onClick={() => void attempt('Could not make the shader', newShader)}>New graph</Button>}
        {kind === 'glsl' && file !== path && <Button small icon="back" title={`Goes on with the ${isOverGraph ? 'graph, and with the GLSL that is made from it' : 'GLSL that is made from the WGSL'}. What you wrote is archived`} onClick={() => void attempt('Could not archive it', () => archive(open, file))}>{isOverGraph ? 'Back to the graph' : 'Use the generated GLSL'}</Button>}
        {kind === 'archived' && <>{built.error === null && <Button small kind="primary" icon="fix" title={byHandOf(open, path) !== null && !drawsNothing(open, path) ? 'What is used now is archived for it' : undefined} onClick={() => void attempt('Could not bring it back', () => useAgain(open, file))}>Use it again</Button>}<Button small icon="close" onClick={() => { openArchive.value = null; }}>Close</Button></>}
      </div>
      <div ref={host} style="flex: 1; min-height: 0; background: var(--well)" />
    </>
  );
}

// The code below

const PAINT = { word: '#B79CFF', type: '#4CC9F0', number: '#FFB224', call: '#FFD580' };
function paint(text: string): ComponentChildren {
  if (/^\s*\/\//.test(text)) return <span style="color: #8A92A6">{text}</span>;
  const [code, comment] = text.split(/(?=\/\/)/, 2) as [string, string | undefined];
  const parts = code.match(/[A-Za-z_@]\w*|\d+\.?\d*|\s+|[^\w\s@]+/g) ?? [];
  return <>{parts.map((each, index) => {
    const color = /^(let|fn|return|struct|var|uniform|layout|highp|precision|in|out|void|if|const)$/.test(each) || each.startsWith('@') ? PAINT.word : /^(f32|[iu]?vec[234]f?|Settings|float|int|bool|sampler2D|texture_2d)$/.test(each) ? PAINT.type : /^\d/.test(each) ? PAINT.number : /^[a-z_]\w*$/i.test(each) && parts[index + 1]?.startsWith('(') ? PAINT.call : undefined;
    return color === undefined ? each : <span key={index} style={`color: ${color}`}>{each}</span>;
  })}{comment !== undefined && <span style="color: #8A92A6">{comment}</span>}</>;
}

function Lines({ lines, about }: { lines: readonly { readonly text: string; readonly id: string | null }[]; about: ComponentChildren }) {
  const host = useRef<HTMLDivElement>(null);
  const { value: selected } = chosen;
  useEffect(() => {
    const body = lines.findIndex(({ text }) => /\bapply\s*\(/.test(text));
    const index = lines.findIndex(({ id }, at) => id === selected && selected !== null && at > body);
    if (host.current && selected !== null && index >= 0) host.current.scrollTop = Math.max(index - 3, 0) * 18;
  }, [selected]);
  return (
    <div class="made-code">
      <div class="mut about">{about}</div>
      <div ref={host} class="scroll mono">{lines.map(({ text, id }, index) => <div key={index} class={`line ${id !== null && id === selected ? 'on' : ''}`} style={id === null ? '' : 'cursor: pointer'} onClick={() => { if (id !== null) chosen.value = id; }}><span class="number">{index + 1}</span><span>{paint(text)}</span></div>)}</div>
    </div>
  );
}

/** `file` is the one with the text in it, whose WGSL or GLSL is `code`. */
function Code({ path, file, graph, code, built, apis, isGlsl }: { path: string; file: string; graph: Graph | null; code: string; built: Built; apis: readonly GraphicsApi[]; isGlsl: boolean }) {
  const { error, limit } = built;
  const warnings = graph === null ? [] : warningsOf(graph);
  const count = warnings.length + (error === null ? 0 : 1);
  const [hasGlsl, hasWgsl] = [!isGlsl && apis.includes('webgl2'), isGlsl ? apis.includes('webgpu') : graph !== null];
  const tabs = [
    ...(graph !== null && hasGlsl ? [['both', 'WGSL and GLSL']] as const : []), ...(hasWgsl ? [['wgsl', 'WGSL']] as const : []),
    ...(hasGlsl ? [['glsl', 'GLSL']] as const : []), ['problems', `Problems ${count}`],
  ] as const;
  const tab = tabs.some(([name]) => name === codeTab.value) ? codeTab.value : tabs[0]![0];
  const made = useMemo(() => {
    const ids = new Set(graph?.nodes.map(({ id }) => id));
    return built.made.trimEnd().split('\n').map((text) => { const name = /^\s+\w+ (\w+?)_? = /.exec(text)?.[1]; return { text, id: name !== undefined && ids.has(name) ? name : null }; });
  }, [built.made, graph]);
  /** The line itself, or the node that it was written from. */
  const showMistake = ({ line, column }: Mistake): void => {
    if (graph === null) goTo({ path: file, line, column: Math.max(column, 1) });
    else chosen.value = writeCode(graph)[line - 1]?.id ?? chosen.peek();
  };
  const messageIn = (mistake: Mistake): string => `${mistake.api === null ? '' : `${API_NAMES[mistake.api]}: `}${mistake.message}${mistake.line > 0 ? ` (line ${mistake.line}, column ${mistake.column})` : ''}`;
  const about = isGlsl ? 'WGSL · translated from the GLSL · runs on WebGPU'
    : <>GLSL · generated from the WGSL · runs on WebGL2 · <a title="Go on with this GLSL as text, in projects for WebGL2 only" onClick={() => void attempt('Could not take the GLSL over', () => takeOver(project.peek()!, path, code))}>Edit the GLSL</a></>;
  const second = error === null ? <Lines lines={made} about={about} />
    : <div class="made-code"><div class="note bad" style="margin: 10px; white-space: pre-wrap">{messageIn(error)}{error.line > 0 && <> <a onClick={() => showMistake(error)}>Go to it</a></>}</div></div>;
  return (
    <div class="panel" style={`height: ${view.bottom.value}px; flex: none`}>
      <div class="head" style="gap: 2px; padding: 0 6px">
        {tabs.map(([name, label]) => <Button key={name} small on={tab === name} onClick={() => { codeTab.value = name; }}>{label}</Button>)}
        <span class="grow" />{graph !== null && <span class="plain">Click a line to find its node</span>}
      </div>
      {tab === 'problems' ? (
        <div class="scroll problems-list" style="background: var(--well); font-family: Inter, sans-serif">
          {error !== null && <div class="row error"><span class="mono what">error</span><span class="grow"><Long text={messageIn(error)} /></span>{error.line > 0 && <Button small onClick={() => showMistake(error)}>{graph === null ? `Open line ${error.line}` : 'Show the node'}</Button>}{error.api === 'webgl2' && apis.length === 2 && <Button small title="Players whose browser has no WebGPU can’t play it then" onClick={() => void attempt('Could not switch', () => switchGraphics(project.peek()!, 'webgpu'))}>Make the game for WebGPU only</Button>}</div>}
          {warnings.map(({ id, message }) => <div key={id} class="row warn"><span class="mono what">warn</span><span class="grow"><Long text={message} /></span><Button small onClick={() => { chosen.value = id; }}>Show {labelOf(graph!.nodes.find((node) => node.id === id)!)}</Button></div>)}
          {count === 0 && <div class="row mut">No problems. The shader builds for {apis.map((each) => API_NAMES[each]).join(' and ')}.</div>}
          {error === null && limit !== null && <div class="row mut"><span class="mono what">note</span><span class="grow"><Long text={`WebGPU couldn’t run it, so it would be archived if the project were for that too. ${messageIn({ ...limit, api: null })}`} /></span>{limit.line > 0 && <Button small onClick={() => showMistake(limit)}>Open line {limit.line}</Button>}</div>}
        </div>
      ) : (
        <div style="flex: 1; min-height: 0; display: flex; gap: 1px; background: var(--line)">
          {graph !== null && tab !== 'glsl' && <Lines lines={writeCode(graph)} about={`WGSL · written from the graph${apis.includes('webgpu') ? ' · runs on WebGPU' : ''}`} />}
          {(graph === null || tab !== 'wgsl') && second}
        </div>
      )}
    </div>
  );
}

// Preview and settings

const numbersOf = (value: number | string | readonly number[]): number | readonly number[] => (typeof value === 'string' ? [1, 3, 5].map((at) => Number.parseInt(value.slice(at, at + 2), 16) / 255) : value);
const hexOf = (value: readonly number[]): string => `#${value.slice(0, 3).map((part) => Math.round(Math.min(Math.max(part, 0), 1) * 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

/** The settings of a shader that is text, while it is open. They are only for the preview. */
const tried = signal<Values>({});

/** `level` is the address of what the whole picture shows, or null for something that is as large as a sprite. */
function usePicture(path: string, level: string | null): ImageBitmap | null {
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  const bytes = path === '' ? null : project.value!.bytes(path);
  useEffect(() => {
    let isOver = false;
    const made = bytes === null ? (level === null ? samplePicture() : load(level).then(createImageBitmap)) : createImageBitmap(new Blob([bytes], path.endsWith('.svg') ? { type: 'image/svg+xml' } : {}));
    made.catch(() => samplePicture()).then((next) => { if (isOver) next.close(); else setPicture(next); }, console.warn);
    return () => { isOver = true; };
  }, [bytes, path, level]);
  return picture;
}

/** One for each graphics API of the project, or null if the browser doesn't have it, and one for the pictures in the nodes. */
interface Previews { readonly webgpu?: Preview | null; readonly webgl2?: Preview | null; readonly nodes: Preview | null }

async function makePreviews(apis: readonly GraphicsApi[]): Promise<Previews> {
  const make = (api: GraphicsApi): Promise<Preview | null> => (api === 'webgpu' ? createGpuPreview().catch(() => null) : Promise.resolve(createGlPreview()));
  const own = Object.fromEntries(await Promise.all(apis.map(async (each) => [each, await make(each)] as const))) as Partial<Record<GraphicsApi, Preview | null>>;
  return { ...own, nodes: await make(apis.includes('webgl2') ? 'webgl2' : 'webgpu') };
}

function About({ path, main, doc, graph, built, apis }: { path: string; main: Doc<string>; doc: Doc<string>; graph: Graph | null; built: Built; apis: readonly GraphicsApi[] }) {
  const open = project.value!;
  const pictures = open.filesOfKind('texture');
  const picturePath = pictures.includes(pictureOf.value) ? pictureOf.value : '';
  const level = useLevel(open);
  const isWhole = isForScreen(main.value.value);
  const picture = usePicture(picturePath, isWhole ? level : null);
  const settings = open.settings.value.value;
  const perMeter = settings.world?.pixelsPerMeter ?? 32;
  const isSmooth = settings.rendering?.textureFilter === 'linear';
  const [previews, setPreviews] = useState<Previews | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [targets] = useState(() => new Map<GraphicsApi, HTMLCanvasElement>());
  useEffect(() => {
    let isOver = false;
    const made = makePreviews(apis);
    void made.then((next) => { if (!isOver) setPreviews(next); });
    return () => { isOver = true; setPreviews(null); void made.then((all) => { for (const each of Object.values(all)) each?.destroy(); }); };
  }, [apis]);
  useEffect(() => { tried.value = {}; }, [path]);
  const probe = useMemo(() => (graph === null ? null : codeOf(graph, true)), [graph]);
  const [isReady, setReady] = useState(0);
  useEffect(() => {
    const { source } = built;
    if (previews === null || source === null) return;
    let isOver = false;
    setFailed(null);
    void Promise.allSettled([source.glsl === null ? undefined : previews.webgl2?.use(source), source.wgsl === null ? undefined : previews.webgpu?.use(source)]).then((all) => {
      if (isOver) return;
      const bad = all.find((each) => each.status === 'rejected');
      if (bad !== undefined) setFailed(messageOf(bad.reason));
      setReady((count) => count + 1);
    });
    return () => { isOver = true; };
  }, [previews, built.source, attempts]);
  const [probed, setProbed] = useState(0);
  useEffect(() => {
    if (previews?.nodes == null || probe === null || !thumbs.value) return;
    let isOver = false;
    const timer = setTimeout(() => void (async () => {
      await startNaga();
      await previews.nodes!.use(readShader(path, probe, apis.includes('webgl2') ? shaderToGlsl(probe) : null));
      if (!isOver) setProbed((count) => count + 1);
    })().catch(console.warn), 150);
    return () => { isOver = true; clearTimeout(timer); };
  }, [previews, probe, thumbs.value]);
  useEffect(() => {
    if (previews === null || picture === null) return;
    for (const each of Object.values(previews)) each?.show(picture, perMeter, isSmooth);
  }, [previews, picture, perMeter, isSmooth]);
  // Draws all the time while it moves, or else once after each change.
  const began = useRef(performance.now());
  useEffect(() => {
    if (previews === null || picture === null) return;
    let frame = 0;
    let last = 0;
    const paintAll = (now: number): void => {
      const time = isMoving.value ? (now - began.current) / 1000 : 0.6;
      const values: Record<string, number | readonly number[]> = graph === null ? { ...tried.peek() } : Object.fromEntries(graph.nodes.filter(isProperty).map(({ id, value }) => [id, numbersOf(value!)]));
      const moving = swept.value;
      const range = graph === null ? built.source?.settings.find(({ name }) => name === moving)?.range : (({ min = 0, max = 1 }: Partial<GraphNode>) => [min, max] as const)(graph.nodes.find(({ id }) => id === moving) ?? {});
      if (moving !== null && isMoving.value) values[moving] = (range?.[0] ?? 0) + ((range?.[1] ?? 1) - (range?.[0] ?? 0)) * (0.5 - 0.5 * Math.cos(time * 1.6));
      if (built.source !== null) {
        for (const [api, target] of targets) previews[api]?.draw(target, values, time);
      }
      if (graph !== null && probed > 0) graph.nodes.forEach((node, index) => { const target = canvases.get(node.id); if (target) previews.nodes?.draw(target, { ...values, [SHOWN]: node.type === 'output' ? -1 : index }, time); });
    };
    const step = (now: number): void => {
      frame = requestAnimationFrame(step);
      if (now - last < 32) return;
      last = now;
      paintAll(now);
    };
    if (isMoving.value) frame = requestAnimationFrame(step);
    else paintAll(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [previews, picture, graph, isReady, probed, isMoving.value, swept.value, look.value, thumbs.value, tried.value, built.source]);
  const shownLooks = apis.length > 1 && look.value !== 'both' ? [look.value] : apis;
  const node = graph?.nodes.find(({ id }) => id === chosen.value);
  const wide = picture === null ? 1 : picture.width / picture.height;
  const count = shownLooks.length;
  const room = isWhole ? { width: 300 / count, height: 184 } : count > 1 ? { width: 130, height: 130 } : { width: 148, height: 148 };
  const width = Math.min(room.width, room.height * wide);
  const isLevel = !isWhole && !isChecked.value;
  return (
    <div class="scroll">
      <div class="head"><span class="grow">Preview</span><Button small icon={isMoving.value ? 'pause' : 'play'} on={isMoving.value} onClick={() => { isMoving.value = !isMoving.value; }}>{isMoving.value ? 'Pause' : 'Animate'}</Button></div>
      <div class={`stage-preview ${isLevel || isWhole ? '' : 'checker'}`} style={isLevel && level !== null ? `background-image: url("${level}")` : isLevel || isWhole ? `background-color: ${settings.display?.background ?? '#000'}` : ''}>
        {shownLooks.map((each) => { const isMissing = previews !== null && previews[each] === null; const cannot = built.source !== null && (each === 'webgpu' ? built.source.wgsl === null : built.error?.api === 'webgl2' && built.source.glsl === null); return (
          <div key={each} class={isWhole ? 'whole' : ''}><span class="mono api">{API_NAMES[each]}</span>{isMissing || cannot ? <span class="mut" style="padding: 0 8px; text-align: center">{isMissing ? 'not in this browser' : 'can’t run it'}</span>
            : <canvas ref={(element) => { if (element === null) targets.delete(each); else targets.set(each, element); }} width={Math.max(Math.round(width * 2), 1)} height={Math.max(Math.round((width / wide) * 2), 1)} role="img" aria-label={`Preview on ${API_NAMES[each]}`} style={`width: ${width}px; height: ${width / wide}px; ${isSmooth ? '' : 'image-rendering: pixelated'}`} />}</div>
        ); })}
      </div>
      {failed !== null && <div class="note bad"><Long text={failed} /> <a onClick={() => setAttempts((times) => times + 1)}>Try again</a></div>}
      {apis.length > 1
        ? <div class="row" style="padding: 8px 12px 2px; gap: 6px">{([['webgpu', 'WebGPU'], ['webgl2', 'WebGL2'], ['both', 'Both']] as const).map(([name, label]) => <Button key={name} class="grow" on={look.value === name} onClick={() => { look.value = name; }}>{label}</Button>)}</div>
        : <div class="row" style="padding-top: 8px; font-size: 11px"><span class="mut grow">This project is for {API_NAMES[apis[0]!]} only.</span>{previews !== null && previews[apis[0]!] === null
          ? <Button small kind="primary" icon="fix" title={AUTOMATIC} onClick={() => void attempt('Could not switch the graphics', () => switchToAutomatic(open, apis[0]!))}>Switch to Automatic</Button>
          : <a onClick={() => showSetting('Rendering')}>Change it</a>}</div>}
      <Row label="Show on"><Select label="Preview sprite" value={picturePath} options={[{ value: '', label: isWhole ? 'First scene' : 'Sample' }, ...pictures.map((each) => ({ value: each, label: nameOf(each) }))]} onChange={(value) => { pictureOf.value = value; }} />
        {!isWhole && <Select label="Preview background" value={isChecked.value ? 'checker' : 'level'} options={[{ value: 'level', label: 'Level' }, { value: 'checker', label: 'Checker' }]} onChange={(value) => { isChecked.value = value === 'checker'; }} />}</Row>
      <div class="section"><span class="grow">Properties</span><span class="plain">set from scripts</span></div>
      {graph !== null ? <GraphProperties doc={doc} graph={graph} /> : <TextProperties source={built.source} />}
      {node !== undefined && graph !== null && <NodeFields key={node.id} doc={doc} graph={graph} node={node} />}
      <Usage path={path} isWhole={isWhole} source={built.source} graph={graph} />
    </div>
  );
}

/** A line that a script can have, colored like in the script editor. */
function Usage({ path, isWhole, source, graph }: { path: string; isWhole: boolean; source: Source | null; graph: Graph | null }) {
  const open = project.value!;
  const code = useRef<HTMLDivElement>(null);
  const files = open.usersOf(path);
  const script = files.find(isScript);
  const nodes = nodesThat(({ script: own, ...rest }) => (own !== undefined && files.includes(own.file)) || JSON.stringify([own, rest]).includes(JSON.stringify(path)));
  const others = files.filter((each) => !isScript(each) && fileKindOf(each) !== 'scene' && fileKindOf(each) !== 'prefab');
  const settings = source?.settings.filter(({ name }) => name !== 'time') ?? [];
  const numbers = graph?.nodes.filter(({ type }) => type === 'number').map(({ id }) => id) ?? settings.filter(({ count }) => count === 1).map(({ name }) => name);
  const own = settings.find(({ name }) => name === numbers[0]) ?? settings[0];
  const now = graph?.nodes.find(({ id }) => id === own?.name)?.value;
  const value = own === undefined ? '' : typeof now === 'string' ? `0x${now.slice(1)}` : typeof now === 'number' ? show(now, 2) : own.count === 1 ? show(typeof own.first === 'number' ? own.first : (own.range?.[1] ?? 1)) : own.count === 3 ? `0x${hexOf(Array.isArray(own.first) ? own.first : [1, 1, 1]).slice(1)}` : `[${Array.from({ length: own.count }, () => 1).join(', ')}]`;
  // The whole picture belongs to a camera.
  const [target, line] = [isWhole ? 'this.camera.effects' : 'this.effects', `new ShaderEffect('${path}')`];
  const text = `const fx = ${target}.add(${line});${own === undefined ? '' : `\nfx.set('${own.name}', ${value});`}`;
  const [word, type, string, call, number] = ['#B79CFF', '#4CC9F0', '#7BC96F', '#FFD580', '#FFB224'].map((color) => `color: ${color}`) as [string, string, string, string, string];
  return (
    <>
      <div class="section"><span class="grow">Use it from a script</span>{script !== undefined && <a style="font-weight: 400" title={script} onClick={() => openFile(script)}>{nameOf(script)}</a>}</div>
      <div ref={code} class="snippet"><span style={word}>const</span> fx = <span style={word}>this</span>{target.slice(4)}.<span style={call}>add</span>(<br />&nbsp; <span style={word}>new</span> <span style={type}>ShaderEffect</span>(<br />&nbsp; &nbsp; <span style={string}>'{path}'</span>));{own !== undefined && <><br />fx.<span style={call}>set</span>(<span style={string}>'{own.name}'</span>, <span style={number}>{value}</span>);</>}
        <Button small icon="copy" title="Copy" onClick={() => void attempt('Could not copy', async () => { await navigator.clipboard.writeText(text); toast('good', 'Copied'); }, { label: 'Select it', run: () => { getSelection()?.selectAllChildren(code.current!); } })} /></div>
      <div class="row" style="padding-bottom: 10px; align-items: baseline"><span class="label">Used by</span><span class="grow" style="display: grid; gap: 4px">
        {nodes.slice(0, 8).map(({ scene, id, name }) => <span key={`${scene} ${id}`} class="cut"><a onClick={() => showNode(scene, id)}>{name}</a> <span class="mut">{nameOf(scene)}</span></span>)}
        {nodes.length > 8 && <span class="mut">and {nodes.length - 8} more nodes</span>}
        {others.map((each) => <a key={each} class="cut" onClick={() => openFile(each)}>{nameOf(each)}</a>)}
        {nodes.length + others.length === 0 && (script === undefined ? <span class="mut">nothing yet</span> : <a onClick={() => openFile(script)}>{nameOf(script)}</a>)}
      </span></div>
    </>
  );
}

const Sweep = ({ name }: { name: string }) => <Button small on={swept.value === name} title="Moves the value back and forth in the preview. This is never saved" onClick={() => { swept.value = swept.value === name ? null : name; if (swept.value !== null) isMoving.value = true; }}>Sweep</Button>;

const SweepNote = () => <div class="row mut" style="font-size: 11px">Sweep moves a value back and forth while Animate is on. It is never saved.</div>;

function GraphProperties({ doc, graph }: { doc: Doc<string>; graph: Graph }) {
  const list = graph.nodes.filter(isProperty);
  return (
    <>
      {list.map((node) => {
        const set = (value: number | string, isDragging: boolean): void => edit(doc, `Change ${node.id}`, change(graph, node.id, (each) => ({ ...each, value })), isDragging ? `value ${node.id}` : null);
        return (
          <div key={node.id} class="row" style={node.id === chosen.value ? 'background: var(--select-wash)' : ''}>
            <button type="button" class="mono cut" style="width: 78px; flex: none; padding: 0; border: 0; background: none; font-size: 11px; text-align: left; cursor: pointer" title={node.id} onClick={() => { chosen.value = node.id; }}>{node.id}</button>
            {node.type === 'color' ? <ColorField label={node.id} value={node.value as string} onChange={(value, dragging) => set(value, dragging)} /> : <><input type="range" class="grow" aria-label={node.id} min={node.min} max={node.max} step="any" value={node.value} onInput={(event) => set(Number(event.currentTarget.valueAsNumber.toFixed(3)), true)} /><span class="mono" style="width: 30px; font-size: 11px">{show(node.value as number, 2)}</span><Sweep name={node.id} /></>}
          </div>
        );
      })}
      {list.length === 0 ? <div class="row mut">None. Add a Property node to make one.</div> : <SweepNote />}
    </>
  );
}

function TextProperties({ source }: { source: Source | null }) {
  const list = (source?.settings ?? []).filter(({ name }) => name !== 'time');
  const set = (name: string, value: number | readonly number[]): void => { tried.value = { ...tried.peek(), [name]: value }; };
  return (
    <>
      {list.map(({ name, count, first, range: [least, most] = [0, 1] }) => {
        const value = tried.value[name] ?? first ?? (count === 1 ? 0 : Array.from({ length: count }, () => 0));
        return (
          <div key={name} class="row"><span class="mono cut" style="width: 78px; flex: none; font-size: 11px" title={name}>{name}</span>
            {typeof value === 'number' ? <><input type="range" class="grow" aria-label={name} min={least} max={most} step="any" value={value} onInput={(event) => set(name, event.currentTarget.valueAsNumber)} /><span class="mono" style="width: 30px; font-size: 11px">{show(value, 2)}</span><Sweep name={name} /></>
              : count >= 3 ? <ColorField label={name} value={hexOf(value)} onChange={(next) => set(name, [...(numbersOf(next) as readonly number[]), ...(count === 4 ? [value[3] ?? 1] : [])])} />
                : value.map((each, index) => <NumberField key={index} label={`${name} ${index}`} value={each} onChange={(next) => set(name, value.map((other, at) => (at === index ? (next ?? 0) : other)))} />)}
          </div>
        );
      })}
      {list.length > 0 && <SweepNote />}
      <div class="mut" style="font-size: 11px; padding: 4px 12px">These values are only for the preview. A comment after a setting gives its usual value and range: <span class="mono">// = 0.5 [0, 1]</span></div>
    </>
  );
}

function NodeFields({ doc, graph, node }: { doc: Doc<string>; graph: Graph; node: GraphNode }) {
  const { inputs, about } = typeOf(node);
  const set = (label: string, next: Partial<GraphNode>, key: string | null = null): void => edit(doc, label, change(graph, node.id, (each) => ({ ...each, ...next })), key);
  return (
    <>
      <div class="section"><span class="grow cut">{labelOf(node)}</span><span class="plain cut">{about}</span></div>
      {isProperty(node) && <Row label="Name"><TextField mono label="Name of the property" value={node.id} onChange={(value) => { const next = value.trim(); if (next === node.id) return; const why = refuseName(graph, next); if (why !== null) { note.value = why; return; } edit(doc, 'Rename property', rename(graph, node.id, next)); chosen.value = next; }} /></Row>}
      {node.type === 'number' && <><Row label="Value"><NumberField label="Value" step={0.01} value={node.value as number} onChange={(value, dragging) => set('Change value', { value: value ?? 0 }, dragging ? `value ${node.id}` : null)} /></Row><Row label="min"><NumberField label="min" value={node.min ?? 0} onChange={(value) => set('Change range', { min: value ?? 0 })} /></Row><Row label="max"><NumberField label="max" value={node.max ?? 1} onChange={(value) => set('Change range', { max: value ?? 1 })} /></Row></>}
      {inputs.map(([port, kind, first]) => {
        const wire = wireInto(graph, node.id, port);
        return (
          <Row key={port} label={port}>
            {wire !== undefined ? <><span class="mut grow cut">from {labelOf(graph.nodes.find(({ id }) => id === nodeOf(wire.from))!)}</span><Button small flat icon="close" title="Take the wire off" onClick={() => edit(doc, 'Disconnect', disconnect(graph, wire.to))} /></>
              : kind === 'vec2' ? <span class="mut">from the sprite’s own UV</span> : kind === 'color' || node.type === 'output' ? <span class="mut">from the sprite</span>
                : <NumberField label={port} step={0.05} value={node.inputs?.[port] ?? first ?? 0} onChange={(value, dragging) => set(`Change ${port}`, { inputs: { ...node.inputs, [port]: value ?? first ?? 0 } }, dragging ? `${node.id}.${port}` : null)} />}
          </Row>
        );
      })}
      {node.id !== 'output' && <div class="row"><Button small icon="delete" onClick={() => { edit(doc, 'Delete node', remove(graph, [node.id])); chosen.value = null; }}>Delete node</Button></div>}
    </>
  );
}
