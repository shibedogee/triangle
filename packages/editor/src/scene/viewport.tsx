/** The picture of the scene with its tools. */
import { batch, effect, type Signal, signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { kindOf, type NodeDef, type SheetFile } from 'triangle/files';
import { addFiles, chooseFiles, filesOfDrop, openFile } from '../files.ts';
import { AUTOMATIC, rendererOf } from '../project/graphics.ts';
import { switchToAutomatic } from '../shader/switching.ts';
import { nameOf, type OpenProject } from '../project/project.ts';
import { type EditNode, findNode } from '../project/nodes.ts';
import { brief } from '../brief.ts';
import type { Trouble } from '../remedies.ts';
import { type Action, active, addNode, attempt, editDef, messageOf, poser, project, revealed, runCommand, scene, scenePath, sceneProblem, select, selection, view as settings, workspace } from '../state.ts';
import { Button, Empty, NumberField, Toggle, useSize } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { Long } from '../ui/long.tsx';
import { forCommand, openMenu, pick } from '../ui/overlays.tsx';
import { ScreenPicker } from '../ui/screens.tsx';
import { useWays, Ways } from '../ui/ways.tsx';
import { changeArea } from './mesh-tool.ts';
import { pointIndex } from './path-tool.ts';
import { link } from './bone-tool.ts';
import { charactersIn } from './bones.ts';
import { elementOf } from './prefabs.ts';
import { type Point, round, stage, unite } from './stage.ts';
import { animationName, isRecording, isShown, time } from './timeline.ts';
import { openMap, outlineOfCells, brush } from './tiles.ts';
import { type BoneMode, boneMode, changeCorner, chooseBones, type Gesture, handleAt, hovered, hoveredCell, press, snapped, type Tool, tool } from './tools.ts';

const TOOLS: readonly (readonly [Tool, string, string])[] = [
  ['select', 'Select', 'V'], ['move', 'Move', 'W'], ['rotate', 'Rotate', 'E'], ['scale', 'Scale', 'R'], ['paint', 'Paint tiles', 'B'], ['collider', 'Collider', 'C'], ['path', 'Path', 'P'], ['bones', 'Bones', 'N'],
];
const TIPS: Partial<Readonly<Record<Tool, string>>> = {
  scale: 'Alt+drag a side to skew',
  bones: 'Makes a character of pictures: attach its parts to each other, move their joints, and pose it',
};
/** Goes up when the picture should be set up once more. */
const attempts = signal(0);

/** What is dragged from the file browser or the tree. */
export const DRAG_FILE = 'application/x-triangle-file';

export function Toolbar() {
  return (
    <>
      <div class="tool" role="toolbar" aria-label="Scene tools">
        {TOOLS.map(([name, label, key]) => <Button key={name} on={tool.value === name} icon={name} title={`${label} (${key})${TIPS[name] === undefined ? '' : `. ${TIPS[name]}`}`} onClick={() => { if (name === 'bones') chooseBones(); else tool.value = name; stage.draw(); }} />)}
        <span class="grow" />
        <ScreenPicker tool title="Screen: shows the frame of the camera and the user interface as on another one" />
        <Button class="mono" title="Zoom to 100%" onClick={() => stage.zoom((project.value?.settings.value.value.world?.pixelsPerMeter ?? 32) / stage.scale.value)}>{Math.round((stage.scale.value / (project.value?.settings.value.value.world?.pixelsPerMeter  ?? 32)) * 100)}%</Button>
        <Button icon="fit" aria-label="Fit" title="Show the selection, or everything (F)" onClick={() => stage.fit()} />
        <Toggle icon="snap" label="Snap" value={settings.snap} title="Snap to a grid (S). Ctrl does the opposite while dragging" />
        <span style="width: 52px"><NumberField label="Snap size" value={settings.snapSize.value} unit="m" min={0.01} step={0.05} onChange={(value) => { if (value !== null) settings.snapSize.value = value; }} /></span>
        <Toggle icon="grid" label="Grid" value={settings.grid} title="Grid (G)" />
        <Toggle icon="colliders" label="Colliders" value={settings.colliders} title="Colliders (Alt+C)" />
        <Toggle icon="light" label="Lights" value={settings.lights} title="Shows the scene with its lights" />
      </div>
      {tool.value === 'bones' && scene.value !== null && <BoneSteps />}
    </>
  );
}

const pointOf = (event: MouseEvent, element: Element): Point => {
  const { left, top } = element.getBoundingClientRect();
  return { x: event.clientX - left, y: event.clientY - top };
};

/** `children` are over the picture. */
export function Viewport({ open, children }: { open: OpenProject; children?: ComponentChildren }) {
  const isPhysics = workspace.value === 'Physics';
  const host = useRef<HTMLDivElement>(null);
  const size = useSize((width, height) => stage.resize(width, height));
  const gesture = useRef<{ from: Point; last: Point; run: Gesture | null; pan: boolean; moved: boolean; button: number } | null>(null);
  const space = useRef(false);

  const { rendering } = open.settings.value.value;
  useEffect(() => {
    const end = stage.mount(host.current!, open);
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && link.peek() !== null) { link.value = null; gesture.current = null; }
      if (event.code === 'Space') space.current = event.type === 'keydown' && !(event.target as HTMLElement).closest('input, textarea, select, button, .cm-editor');
    };
    addEventListener('keydown', key);
    addEventListener('keyup', key);
    return () => {
      end();
      removeEventListener('keydown', key);
      removeEventListener('keyup', key);
    };
  }, [open, settings.graphics.value === 'webgl2' ? 'webgl2' : rendererOf(open.settings.value.value), rendering?.antialias, rendering?.spritesPerBatch, attempts.value]);
  useEffect(() => effect(() => { void [tool.value, hovered.value, hoveredCell.value, pointIndex.value, boneMode.value, link.value]; stage.draw(); }), []);

  const hover = (at: Point, element: HTMLElement): void => {
    const world = stage.toWorld(at);
    pointer.value = world;
    if (scene.peek() === null || stage.view.peek() === null) return;
    if (tool.peek() === 'paint') {
      const node = active.peek();
      const cell = node && stage.view.peek()!.cellAt(node.id, world.x, world.y);
      const { width, cells } = brush.peek();
      hoveredCell.value = cell ? outlineOfCells(node.id, cell.column, cell.row, width, cells.length / width) : null;
      element.style.cursor = 'crosshair';
      return;
    }
    hoveredCell.value = null;
    const handle = handleAt(at);
    const under = handle === null ? stage.pick(at) : [];
    hovered.value = under[0] ?? null;
    element.style.cursor = space.current ? 'grab' : (handle?.cursor ?? (under.length > 0 ? 'pointer' : 'default'));
  };

  return (
    <div
      ref={size} class="view" tabIndex={0} role="application" aria-label="Scene view"
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (scene.peek() === null || (event.target as Element).closest('button, .problems')) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        const from = pointOf(event, event.currentTarget);
        const isErasing = event.button === 2 && tool.peek() === 'paint';
        const pan = !isErasing && (event.button !== 0 || space.current);
        gesture.current = { from, last: from, pan, moved: false, button: event.button, run: pan ? null : press(from, event) };
      }}
      onPointerMove={(event) => {
        const at = pointOf(event, event.currentTarget);
        const { current } = gesture;
        if (current === null) return hover(at, event.currentTarget);
        if (!current.moved && Math.hypot(at.x - current.from.x, at.y - current.from.y) < 3) return;
        current.moved = true;
        if (current.pan) stage.pan(at.x - current.last.x, at.y - current.last.y);
        else current.run?.move(stage.toWorld(at), event, at);
        current.last = at;
        if (current.pan) event.currentTarget.style.cursor = 'grabbing';
        else pointer.value = stage.toWorld(at);
      }}
      onPointerUp={(event) => {
        const { current } = gesture;
        gesture.current = null;
        if (current === null) return;
        current.run?.end?.(current.moved);
        const at = pointOf(event, event.currentTarget);
        if (current.pan && !current.moved && current.button === 2) {
          const [first] = stage.pick(at);
          if (first !== undefined && !selection.peek().includes(first)) select([first]);
          openNodeMenu(event);
        }
        hover(at, event.currentTarget);
      }}
      onPointerCancel={() => { gesture.current?.run?.end?.(true); gesture.current = null; }}
      onPointerLeave={() => { hovered.value = null; hoveredCell.value = null; }}
      onDblClick={(event) => {
        const at = pointOf(event, event.currentTarget);
        if (changeCorner(at) || changeArea(at)) return;
        const node = active.peek();
        if (node?.def.prefab !== undefined) openFile(node.def.prefab);
      }}
      onWheel={(event) => {
        event.preventDefault();
        const at = pointOf(event, event.currentTarget);
        if (event.shiftKey) stage.pan(-(event.deltaX || event.deltaY), 0);
        else stage.zoom(Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : event.ctrlKey ? 0.01 : 0.0015)), at);
        hover(at, event.currentTarget);
      }}
      onDragOver={(event) => { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; }}
      onDrop={(event) => {
        event.preventDefault();
        const world = stage.toWorld(pointOf(event, event.currentTarget));
        const { dataTransfer } = event;
        const path = dataTransfer?.getData(DRAG_FILE);
        if (path) placeFile(path, world, event.altKey);
        else if (dataTransfer) void attempt('Could not add the files', async () => { for (const each of await addFiles(await filesOfDrop(dataTransfer))) placeFile(each, world, false); });
      }}
    >
      <div ref={host} style="position: absolute; inset: 0" />
      <EmptyScene />
      <Problems />
      {isShown.value && <span class="badge" style={`display: flex; gap: 6px; align-items: center; left: 50%; transform: translateX(-50%); top: 10px; ${isRecording.value && !poser.resting.value ? 'border-color: var(--bad); color: var(--bad-text)' : ''}`}>{isRecording.value && !poser.resting.value && <Icon name="record" size={12} />}{poser.resting.value ? 'At rest, without the animation' : `${animationName.value} at ${time.value.toFixed(2)} s`}</span>}
      {children}
      {!isPhysics && <Place />}
      {scene.value !== null && !isPhysics && <span class="badge legend" aria-hidden="true"><span style="color: var(--select)">Selection</span>{settings.colliders.value && <span style="color: var(--good)">Collider</span>}<span style="color: var(--audio)">Camera</span></span>}
      {tool.value === 'paint' && openMap.value === null && scene.value !== null && <span class="badge" style="left: 10px; top: 10px">Select a tile map to paint in it, or add one with Ctrl+Shift+A.</span>}
      {tool.value === 'path' && scene.value !== null && <span class="badge" style="left: 10px; top: 10px">{active.value?.def.path === undefined ? 'Select a path to draw it, or add one with Ctrl+Shift+A.' : 'Click for a new point, drag to bend it. Delete takes the chosen point out.'}</span>}
    </div>
  );
}

/** Where the mouse is, in meters. */
const pointer: Signal<Point | null> = signal(null);

/** Where the selected nodes are and how large, or without any where the mouse is. */
function Place() {
  void stage.drawn.value;
  const at = (x: number, y: number): string => `x ${x.toFixed(2)} m  y ${y.toFixed(2)} m`;
  const node = active.value;
  if (scene.value === null || (node === null && pointer.value === null)) return null;
  let text = pointer.value === null ? '' : at(pointer.value.x, pointer.value.y);
  if (node !== null) {
    const { x, y } = stage.pivotOf(node);
    const bounds = selection.value.map((id) => stage.boundsOf(id)).reduce((all, each) => (all === null || each === null ? (all ?? each) : unite(all, each)), null);
    const count = selection.value.length;
    text = `${at(x, y)}${bounds === null ? '' : ` · sel ${bounds.width.toFixed(2)} × ${bounds.height.toFixed(2)} m`} · ${count} node${count === 1 ? '' : 's'}`;
  }
  return <span class="badge mono" style="left: 10px; bottom: 10px; white-space: pre">{text}</span>;
}

const STEPS: Readonly<Record<BoneMode, readonly [name: string, title: string, help: string]>> = {
  attach: ['1 Attach', 'Say which part hangs on which', 'Drag a part, such as a hand, onto the arm that it hangs on. Drag it to an empty place to take it off.'],
  joint: ['2 Joint', 'Say where each part turns', 'Drag a dot to where the part turns. Its picture stays where it is.'],
  pose: ['3 Pose', 'Move the character', 'Drag a hand or foot, and the limb follows. Shift keeps its direction, and Alt bends the limb the other way.'],
};

/** How to make a character out of pictures, one step after the other. */
function BoneSteps() {
  const mode = boneMode.value ?? 'attach';
  const isEmpty = mode !== 'attach' && charactersIn(scene.value!.nodes).length === 0;
  return (
    <div class="steps">
      <div role="group" aria-label="Steps of the Bones tool">
        {(Object.keys(STEPS) as BoneMode[]).map((each) => <Button key={each} small icon={each} on={mode === each} title={`${STEPS[each][1]} (N goes to the next step)`} onClick={() => chooseBones(each)}>{STEPS[each][0]}</Button>)}
      </div>
      <span>{isEmpty ? 'There is no character here yet. Attach two pictures to each other first.' : STEPS[mode][2]}</span>
    </div>
  );
}

function Problems() {
  void stage.drawn.value;
  const { error } = stage;
  if (error.value !== null) {
    const { message, missing } = error.value;
    return (
      <div class="empty" style="position: absolute; inset: 0"><b>The scene can’t be shown</b><span><Long text={message} /></span>
        {missing === null
          ? <><span class="mut">The editor needs WebGPU or WebGL2. Look whether hardware acceleration is on in the settings of the browser.</span><Button kind="primary" icon="restart" onClick={() => { attempts.value += 1; }}>Try again</Button></>
          : <><span class="mut">This project is set to {missing === 'webgpu' ? 'WebGPU' : 'WebGL2'} only.</span><Button kind="primary" icon="fix" title={AUTOMATIC} onClick={() => void attempt('Could not switch the graphics', () => switchToAutomatic(project.peek()!, missing))}>Switch to Automatic</Button></>}
      </div>
    );
  }
  if (sceneProblem.value !== null) return <Unreadable error={sceneProblem.value} />;
  if (scene.value === null) return <div style="position: absolute; inset: 0; background: var(--well)"><Empty title="No scene is open"><span>Open one from the assets, or start a new one.</span><Button icon="add" kind="primary" onClick={() => runCommand('file.newScene')}>New scene</Button></Empty></div>;
  const problems = [...(stage.view.value?.problems ?? [])].flatMap(([id, parts]) => [...parts].map(([part, error]) => ({ message: messageOf(error), error, about: { node: { file: scenePath.value!, id, part } } })));
  const [first] = problems;
  if (first === undefined) return null;
  const nameOfNode = (id: string): string => findNode(scene.peek()!.nodes, id)?.def.name ?? '';
  const choose = (): void => pick('Problems in the scene', problems.map(({ message, about: { node } }) => ({ label: nameOfNode(node.id), about: message, key: `${node.id} ${node.part}`, icon: 'error', run: () => showPart(node.id, node.part) })));
  return (
    <div class="badge problems" role="alert" onPointerDown={(event) => event.stopPropagation()} onDblClick={(event) => event.stopPropagation()}>
      <button type="button" title={`Show ${nameOfNode(first.about.node.id)}`} onClick={() => showPart(first.about.node.id, first.about.node.part)}>{brief(first.message, 240)}</button>
      <SceneWays {...first} more={problems.length > 1 ? [{ label: `${problems.length - 1} more…`, run: choose }] : []} />
    </div>
  );
}

/** What a scene can have and still be empty: a camera shows nothing by itself. */
const isBare = ({ def, children }: EditNode): boolean => children.length === 0 && Object.keys(def).every((key) => ['name', 'camera', 'position'].includes(key));

function EmptyScene() {
  const { value: model } = scene;
  if (model === null || model.kind === 'prefab' || stage.error.value !== null || !model.nodes.every(isBare)) return null;
  return (
    <Empty over title="This scene is empty" keys="Ctrl+Shift+A">
      <span>Drag an image here to make a sprite, or add a node.</span>
      <div class="buttons"><Button kind="primary" icon="add" onClick={() => runCommand('node.add')}>Add node</Button><Button icon="import" onClick={() => void attempt('Could not add the files', async () => addFiles(await chooseFiles()))}>Import assets…</Button></div>
    </Empty>
  );
}

const showPart = (id: string, part: string): void => batch(() => { select([id]); revealed.value = { id, part }; });

function SceneWays({ more, ...trouble }: Trouble & { more: readonly Action[] }) {
  const { node } = trouble.about;
  const { value: chosen } = active;
  return <Ways ways={[...useWays(trouble, chosen?.id === node?.id ? chosen?.def.name : undefined), ...more]} />;
}

/** For a scene file that is no JSON, or has something in it that no scene has. */
function Unreadable({ error }: { error: Error }) {
  const ways = useWays({ error, about: {} });
  return <div class="empty" style="position: absolute; inset: 0; background: var(--well)"><b>This scene can’t be read</b><span><Long text={messageOf(error)} /></span><div style="display: flex; gap: 8px"><Ways ways={ways} large /></div></div>;
}

export function openNodeMenu(at: { readonly clientX: number; readonly clientY: number }): void {
  const has = selection.peek().length > 0;
  openMenu({ x: at.clientX, y: at.clientY }, has
    ? [
      forCommand('node.add', 'Add child node…'), forCommand('node.component'), forCommand('node.attach'), null,
      forCommand('node.rename', 'Rename'), forCommand('edit.duplicate'), forCommand('edit.copy'), { ...forCommand('edit.pasteBelow')!, key: 'Ctrl+V' }, null,
      forCommand('node.prefab'), forCommand('view.fit', 'Focus in viewport'), forCommand('node.hide', active.peek()?.def.visible === false ? 'Show' : 'Hide'), forCommand('node.lock', stage.locked.peek().has(active.peek()?.id ?? '') ? 'Unlock' : 'Lock'), null,
      { ...forCommand('edit.delete')!, danger: true },
    ]
    : [forCommand('node.add'), forCommand('edit.paste'), null, forCommand('edit.selectAll'), forCommand('view.fit')]);
}

const nameFor = (path: string): string => nameOf(path).replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').replace(/(^| )\p{L}/gu, (each) => each.toUpperCase()).replaceAll(' ', '');

/** A sprite of an image, which plays an animation if the image has some, and has the normal map beside it. */
function spriteOf(texture: string): Omit<NodeDef, 'name'> {
  const open = project.peek()!;
  const base = texture.replace(/\.[^.]+$/, '');
  const sheet = open.has(`${base}.sheet`) ? open.json<SheetFile>(`${base}.sheet`).value.peek() : null;
  const names = Object.keys(sheet?.animations ?? {});
  const autoplay = names.find((name) => /^(idle|default)$/i.test(name)) ?? names[0];
  return {
    sprite: { texture, ...(open.has(`${base}_n.png`) && { normalMap: `${base}_n.png` }) },
    ...(autoplay !== undefined && { animator: { autoplay } }),
  };
}

/** Makes a node of a file, or gives the file to the selected node with Alt. */
export function placeFile(path: string, world: Point, onSelected: boolean): void {
  const position = settings.snap.peek() ? [snapped(world.x), snapped(world.y)] as const : [round(world.x), round(world.y)] as const;
  const node = active.peek();
  const at = (def: Omit<NodeDef, 'name' | 'position'>): void => {
    const id = addNode({ name: nameFor(path), position, ...def });
    const model = scene.peek();
    if (model?.kind !== 'prefab') return;
    const local = stage.toLocal(id, { x: position[0], y: position[1] });
    if (local !== null) editDef(id, 'Add', (each) => ({ ...each, position: [round(local.x), round(local.y)] }));
  };
  switch (kindOf(path)) {
    case 'texture':
      if (onSelected && node !== null) {
        const element = elementOf(node);
        editDef(node.id, 'Change texture', (def) => (element === 'Picture' ? { ...def, texture: path } : element !== null ? { ...def, background: path } : { ...def, sprite: { ...def.sprite, texture: path } }));
      }
      else at(spriteOf(path));
      break;
    case 'prefab': at({ prefab: path }); break;
    case 'sound': at({ audio: { clip: path } }); break;
    case 'script':
      if (node === null) at({ script: { file: path } });
      else editDef(node.id, 'Attach script', (def) => ({ ...def, script: { file: path } }));
      break;
    case 'scene': openFile(path); break;
    case 'json': if (/\.(tilemap|tmj)$/.test(path)) at({ tilemap: { map: path } }); break;
    default:
  }
}
