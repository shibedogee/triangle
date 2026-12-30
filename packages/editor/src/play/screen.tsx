/** What is shown while the game runs: its picture, the nodes as they are now, and how long frames take. */
import { batch, signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { incline } from 'triangle/editor';
import { ELEMENTS, KIND_ORDER, PARTS } from '../parts.ts';
import { troublesOf } from '../remedies.ts';
import { screenBox } from '../project/aspect.ts';
import { AUTOMATIC, rendererOf } from '../project/graphics.ts';
import { findNode, type EditNode } from '../project/nodes.ts';
import { editDef, kept, project, scene, scenePath, toast, view, workspace } from '../state.ts';
import { Button, Check, ColorField, NumberField, Row, Select, Split, TextField, Toggle, useSize } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { Long } from '../ui/long.tsx';
import { ScreenPicker } from '../ui/screens.tsx';
import { RendererNote, StumbleNote } from '../notes.tsx';
import { Problem, solving, useWays, Ways } from '../ui/ways.tsx';
import { round } from '../scene/stage.ts';
import { exposedOf, type ExposedField } from '../scripts/build.ts';
import { Section } from '../scene/inspector.tsx';
import { failure, frames, game, holder, inspect, isMuted, progress, renderer, restart, setColliders, setMuted, setNavigation, showColliders, showNavigation, showStats, start, state, step, stop, tick, togglePause, tryAgain } from './play.ts';

/** Folds the panels around the game, and brings them back. */
function fillWindow(): void {
  const { left, right, bottom } = view;
  const before = [left.peek(), right.peek(), bottom.peek()] as const;
  batch(() => { left.value = 0; right.value = 0; bottom.value = 0; size.value = 'fit'; });
  toast('info', 'The game fills the window', undefined, { label: 'Show the panels again', run: () => batch(() => { [left.value, right.value, bottom.value] = before; }) });
}

type LiveNode = InstanceType<typeof incline.Node2D>;

/** The node that is chosen in the running game. */
export const chosen = signal<LiveNode | null>(null);
const folded = signal<ReadonlySet<LiveNode>>(new Set());
const size = kept('playSize', 'fit');

const Live = () => <span class="live"><Icon name="live" size={14} />live</span>;

export function PlayScreen() {
  const isRunning = game.value !== null;
  return (
    <>
      <div class="panel" style={`width: ${view.left.value}px`}>
        <div class="head"><span class="grow">Running nodes</span>{game.value === null ? <span>{state.value === 'starting' ? 'starting…' : ''}</span> : <Live />}</div>
        <LiveTree />
        <Watches />
      </div>
      <Split size={view.left} side="left" />
      <div class="main">
        <div class="tool" role="toolbar" aria-label="Play tools">
          <Button small kind="primary" icon={isRunning ? 'restart' : 'play'} onClick={() => void start()} title="Start over with the changed project">{isRunning ? 'Start again' : 'Play'}</Button>
          <Button small icon="pause" disabled={!isRunning} on={state.value === 'paused'} onClick={togglePause} title="Pause or go on (F6)">Pause</Button>
          <Button small icon="step" disabled={!isRunning} onClick={step} title="One frame (F10)">Step</Button>
          <Button small icon="to-start" disabled={!isRunning} onClick={() => void restart()} title="Go back to the first scene">Restart</Button>
          <Button small icon="stop" onClick={stop} title="Stop (Shift+F5)">Stop</Button>
          <span class="grow" />
          <span style="width: 104px"><Select label="Size of the picture" value={size.value} options={[{ value: 'fit', label: 'Fit' }, { value: '1', label: '100 %' }, { value: '0.5', label: '50 %' }, { value: 'phone', label: 'Phone 390' }]} onChange={(value) => { size.value = value; }} /></span>
          <ScreenPicker title="Plays the game as on this screen" />
          <span style="width: 124px"><Select label="Graphics API" value={renderer.value} options={[{ value: 'auto', label: 'As the project' }, { value: 'webgpu', label: 'WebGPU' }, { value: 'webgl2', label: 'WebGL2' }]} onChange={(value) => { renderer.value = value as 'auto'; void start(); }} /></span>
          <Toggle icon="colliders" label="Colliders" title="Colliders" value={showColliders} onChange={setColliders} />
          <Toggle icon="navmesh" label="Ways" title="Shows navigation meshes, and the ways that path finders are going" value={showNavigation} onChange={setNavigation} />
          <Toggle icon="profiler" label="Stats" title="Shows how long frames take" value={showStats} />
          <Toggle icon="muted" label="Mute" title="Mute" value={isMuted} onChange={setMuted} />
          <Button small icon="fullscreen" title="Full screen" disabled={!isRunning} onClick={() => void holder.value?.requestFullscreen().catch(() => toast('info', 'The browser doesn’t let this page fill the screen', undefined, { label: 'Fill the window', run: fillWindow }))} />
        </div>
        <RendererNote /><StumbleNote />
        <Picture />
      </div>
      <Split size={view.right} side="right" />
      <div class="panel" style={`width: ${view.right.value}px`}><LiveInspector /></div>
    </>
  );
}

function Picture() {
  const host = useRef<HTMLDivElement>(null);
  const outer = useSize((width, height) => { area.value = { width, height }; });
  useEffect(() => { holder.value = host.current; return () => { holder.value = null; }; }, []);
  const file = project.value?.settings.value.value;
  const { width: w, height: h } = screenBox(file, view.screen.value);
  const scale = size.value === 'fit' ? Math.min((area.value.width - 16) / w, (area.value.height - 16) / h) : size.value === 'phone' ? 390 / w : Number(size.value);
  const failed = failure.value;
  return (
    <div ref={outer} class="view" style="overflow: auto; display: grid; place-items: center">
      <div ref={host} class="game" hidden={failed !== null} style={`position: relative; width: ${Math.max(w * scale, 1)}px; height: ${Math.max(h * scale, 1)}px`} />
      {state.value === 'starting' && failed === null && <div class="empty" style="position: absolute; inset: 0"><b>Starting…</b><progress value={progress.value} /></div>}
      {failed !== null && (
        <div class="empty" style="position: absolute; inset: 0"><b>The game didn’t start</b>
          <Failure {...failed} />
        </div>
      )}
      {state.value === 'paused' && <span class="badge" style="top: 10px; left: 50%; transform: translateX(-50%); color: var(--accent)">Paused</span>}
      {showStats.value && game.value !== null && <Stats />}
    </div>
  );
}
const area = signal({ width: 800, height: 450 });

/** Why the game didn't start, and what helps. It starts again as soon as something was solved. */
function Failure({ error, place, missing }: NonNullable<typeof failure.value>) {
  const troubles = troublesOf(error, { place });
  const [first] = troubles;
  const own = useWays(first!);
  const ways = troubles.length > 1 || missing !== null ? [] : solving(own, startOver);
  return (
    <>
      <div class="troubles">{troubles.map((each, index) => (troubles.length === 1 ? <span key={index}><Long text={each.message} /></span> : <Problem key={index} {...each} onSolved={startOver} />))}</div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: center">
        {missing !== null && <Button kind="primary" icon="fix" onClick={() => void tryAgain(true)} title={AUTOMATIC}>Switch to Automatic</Button>}
        <Ways ways={ways} large />
        {renderer.value !== 'auto' && rendererOf(project.value!.settings.value.value) !== renderer.value && <Button icon="play" onClick={() => { renderer.value = 'auto'; void tryAgain(); }}>Play it as in the settings</Button>}
        <Button icon="restart" onClick={() => void tryAgain()}>Try again</Button><Button icon="back" onClick={stop}>Back to the scene</Button>
      </div>
    </>
  );
}

/** Not where the fix has led somewhere else. */
const startOver = (): void => { if (workspace.peek() === 'Scene' && failure.peek() !== null) void tryAgain(); };

function Stats() {
  void tick.value;
  const { fps, frameMs, scriptsMs, physicsMs, renderMs, drawCalls, sprites, bodies } = game.value!.stats;
  return (
    <div class="badge mono" style="left: 10px; top: 10px; line-height: 1.6; white-space: pre">
      {`${fps.toFixed(0)} fps · ${game.value!.backend === 'webgpu' ? 'WebGPU' : 'WebGL2'}\nframe   ${frameMs.toFixed(2)} ms\nscripts ${scriptsMs.toFixed(2)} ms\nphysics ${physicsMs.toFixed(2)} ms\ndraw    ${renderMs.toFixed(2)} ms\n${drawCalls} draw calls · ${sprites} sprites · ${bodies} bodies`}
    </div>
  );
}

/** By what the running node has now, which scripts can change. */
function iconOf(node: LiveNode): IconName {
  const [, type] = Object.entries(ELEMENTS).find(([name]) => node instanceof (incline as unknown as Readonly<Record<string, new () => LiveNode>>)[name]!) ?? [];
  const part = KIND_ORDER.find((name) => node.has(name));
  return type?.icon ?? (part !== undefined ? PARTS[part].icon : node.constructor.name === 'Node2D' ? 'node' : 'node-script');
}

function LiveTree() {
  void tick.value;
  const running = game.value;
  if (running === null) return <div class="scroll"><div class="row mut">The game isn’t running.</div></div>;
  const rows: { node: LiveNode; depth: number }[] = [];
  const add = (nodes: readonly LiveNode[], depth: number): void => {
    for (const node of nodes) {
      if (rows.length >= 400) return;
      rows.push({ node, depth });
      if (!folded.value.has(node)) add(node.children, depth + 1);
    }
  };
  add(running.scene.root.children, 0);
  return (
    <div class="scroll tree" role="tree" aria-label="Running nodes">
      {rows.map(({ node, depth }, index) => (
        <div key={index} role="treeitem" aria-selected={chosen.value === node} class={`item ${chosen.value === node ? 'selected' : ''} ${node.visible && node.enabled ? '' : 'off'}`} style={`padding-left: ${10 + depth * 14}px`} onClick={() => { chosen.value = node; }}>
          {node.children.length > 0 ? <button type="button" class="caret" aria-label="Fold" onClick={(event) => { event.stopPropagation(); const next = new Set(folded.value); if (!next.delete(node)) next.add(node); folded.value = next; }}><Icon name={folded.value.has(node) ? 'fold' : 'unfold'} /></button> : <span class="caret" />}
          <Icon name={iconOf(node)} /><span class="cut grow">{node.name}</span>{node.constructor.name !== 'Node2D' && <span class="mut small">{node.constructor.name}</span>}
        </div>
      ))}
      {rows.length >= 400 && <div class="row mut">Only the first 400 are shown.</div>}
    </div>
  );
}

function Watches() {
  void tick.value;
  const debug = game.value?.debug;
  if (debug === undefined || debug.watched.size + debug.measured.size === 0) return null;
  const read = (run: () => unknown): string => { try { return inspect(run(), 1); } catch (error) { return String(error); } };
  return (
    <div style="flex: none; max-height: 40%; overflow: auto; border-top: 1px solid var(--line); padding-bottom: 8px"><div class="head" style="border: 0">Watch</div>
      {[...debug.watched].map(([label, run]) => <div key={label} class="row mono"><span class="mut grow cut">{label}</span><span class="cut">{read(run)}</span></div>)}
      {[...debug.measured].map(([label, ms]) => <div key={label} class="row mono"><span class="mut grow cut">{label}</span><span>{ms.toFixed(2)} ms</span></div>)}
    </div>
  );
}

/** The node of the scene file that a running one was made from, by the names above it. */
function sourceOf(node: LiveNode): EditNode | null {
  const names: string[] = [];
  for (let each: LiveNode | null = node; each !== null && each.parent !== null; each = each.parent) names.unshift(each.name);
  let list = scene.peek()?.nodes ?? [];
  let found: EditNode | null = null;
  for (const name of names) {
    found = list.find(({ def }) => def.name === name) ?? null;
    if (found === null) return null;
    list = found.children;
  }
  return found;
}

const scripts = new WeakMap<object, readonly ExposedField[] | 'loading'>();

function LiveInspector() {
  void tick.value;
  const node = chosen.value;
  if (game.value === null || node === null || !node.alive) return <><div class="head"><span class="grow">Inspector</span></div><div class="row mut">{game.value === null ? '' : 'Choose a running node to see and change it.'}</div></>;
  const source = scenePath.value === game.value.scene.path ? sourceOf(node) : null;
  const file = source === null ? undefined : source.def.script?.file;
  const kind = node.constructor as object;
  let fields = scripts.get(kind);
  if (fields === undefined && file !== undefined) {
    scripts.set(kind, 'loading');
    exposedOf(file).then((list) => scripts.set(kind, list), () => scripts.set(kind, []));
  }
  const live = node as unknown as Record<string, unknown>;
  const own = Object.keys(node).filter((name) => !['position', 'scale'].includes(name) && !name.startsWith('_') && typeof live[name] !== 'function');
  const keep = (): void => {
    if (source === null) return;
    editDef(source.id, 'Keep changes from the game', (def) => {
      const props = { ...def.script?.props };
      if (Array.isArray(fields)) {
        for (const { name, first, read } of fields as readonly ExposedField[]) {
          const value = live[name];
          if (['number', 'string', 'boolean'].includes(typeof value) && read(value) !== first) props[name] = value;
          else if (read(value) === first) delete props[name];
        }
      }
      const rotation = round(node.rotation, 5);
      return {
        ...def, position: [round(node.position.x), round(node.position.y)], ...(rotation !== 0 || def.rotation !== undefined ? { rotation } : {}),
        ...(def.script && { script: Object.keys(props).length > 0 ? { ...def.script, props } : { file: def.script.file } }),
      };
    });
    toast('good', `Kept in ${findNode(scene.peek()!.nodes, source.id)?.def.name}`, 'Its place and the fields of its script are in the scene now.');
  };
  return (
    <>
      <div class="head"><span class="grow">Inspector</span>{game.value === null ? <span>{state.value === 'starting' ? 'starting…' : ''}</span> : <Live />}</div>
      <div class="scroll">
        <div class="note">Edits made while playing are thrown away on Stop.{source !== null && <> <a onClick={keep}>Keep changes</a></>}</div>
        <Row label="Name"><b class="cut">{node.name}</b></Row>
        <Row label="Position"><NumberField label="X" unit="m" value={node.position.x} onChange={(value) => node.position.set(value ?? 0, node.position.y)} /><NumberField label="Y" unit="m" value={node.position.y} onChange={(value) => node.position.set(node.position.x, value ?? 0)} /></Row>
        <Row label="Rotation"><NumberField label="Rotation" unit="°" step={1} value={(node.rotation * 180) / Math.PI} onChange={(value) => { node.rotation = ((value ?? 0) * Math.PI) / 180; }} /></Row>
        <Row label=""><Check value={node.visible} onChange={(value) => { node.visible = value; }}>Visible</Check><Check value={node.enabled} onChange={(value) => { node.enabled = value; }}>Enabled</Check></Row>
        {node.has('body') && (
          <Section name="live body" title="Physics body" icon="body">
            <Row label="Velocity"><NumberField label="Velocity X" unit="m/s" value={node.body.velocity.x} onChange={(value) => { node.body.velocity.x = value ?? 0; }} /><NumberField label="Velocity Y" unit="m/s" value={node.body.velocity.y} onChange={(value) => { node.body.velocity.y = value ?? 0; }} /></Row>
          </Section>
        )}
        {own.length > 0 && (
          <Section name="live script" title={node.constructor.name} icon="node-script">
            {own.map((name) => {
              const value = live[name];
              if (typeof value === 'number') return <Row key={name} label={name}><NumberField label={name} value={value} onChange={(next) => { if (next !== null) live[name] = next; }} /></Row>;
              if (typeof value === 'boolean') return <Row key={name} label={name}><Check value={value} onChange={(next) => { live[name] = next; }} /></Row>;
              if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return <Row key={name} label={name}><ColorField label={name} value={value} onChange={(next) => { live[name] = next; }} /></Row>;
              if (typeof value === 'string') return <Row key={name} label={name}><TextField label={name} value={value} onChange={(next) => { live[name] = next; }} /></Row>;
              return <Row key={name} label={name}><span class="mono mut cut">{inspect(value, 1)}</span></Row>;
            })}
          </Section>
        )}
      </div>
    </>
  );
}

/** How long the last frames took, and what took the time. */
export function Profiler() {
  void tick.value;
  const running = game.value;
  if (running === null) return <div class="row mut">Start the game to see how long its frames take.</div>;
  const parts = [['scripts', 'var(--select)'], ['physics', 'var(--good)'], ['render', 'var(--accent)']] as const;
  const recent = frames.slice(-60);
  const mean = (pick: (frame: (typeof frames)[number]) => number): number => recent.reduce((sum, frame) => sum + pick(frame), 0) / (recent.length || 1);
  const worst = Math.max(...frames.map(({ total }) => total), 0);
  const top = Math.max(16.7, worst);
  const total = mean((frame) => frame.total);
  return (
    <div style="display: flex; gap: 18px; padding: 10px 14px; flex-wrap: wrap">
      <div style="width: 250px; display: flex; flex-direction: column; gap: 6px">
        <span><b class="mono">{total.toFixed(2)} ms</b> <span class="mut">a frame, the longest {worst.toFixed(1)} ms</span></span>
        {parts.map(([name, color]) => { const ms = mean((frame) => frame[name]); return <div key={name} class="mono" style="display: grid; grid-template-columns: 60px 1fr 64px; gap: 8px; align-items: center"><span class="mut">{name}</span><span style="height: 8px; background: var(--well); border-radius: 2px"><span style={`display: block; height: 8px; border-radius: 2px; width: ${Math.min((ms / (total || 1)) * 100, 100)}%; background: ${color}`} /></span><span>{ms.toFixed(2)} ms</span></div>; })}
        <span class="mut">{running.stats.fps.toFixed(0)} fps · {running.stats.drawCalls} draw calls · {running.stats.bodies} bodies. The browser’s and the GPU’s own work isn’t in it.</span>
      </div>
      <svg viewBox="0 0 480 100" style="flex: 1; min-width: 260px; height: 110px; background: var(--well); border-radius: 4px" preserveAspectRatio="none" role="img" aria-label="Milliseconds of the last 240 frames">
        <line x1="0" x2="480" y1={100 - (16.7 / top) * 96} y2={100 - (16.7 / top) * 96} stroke="var(--bad)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" />
        {frames.map((frame, index) => { let y = 100; return parts.map(([name, color]) => { const height = (frame[name] / top) * 96; y -= height; return <rect key={`${index}${name}`} x={index * 2} y={y} width="1.6" height={height} fill={color} />; }); })}
      </svg>
      <span class="mut small" style="width: 100%">The dashed line is 16.7 ms, the time of a frame at 60 Hz.</span>
    </div>
  );
}
