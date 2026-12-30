/**
 * The Physics sheet: all bodies of the scene, which categories collide, the shapes and joints of the selected
 * body, and a simulation of the scene without its scripts.
 */
import { computed, signal } from '@preact/signals';
import { useLayoutEffect } from 'preact/hooks';
import type { BodyJointDef, NodeDef } from 'triangle/files';
import { crossingOf } from 'triangle/editor';
import { openFile } from '../files.ts';
import { type Field, PARTS, SHAPE_FIELDS } from '../parts.ts';
import { type EditNode, findNear, nearName, walk, withKey } from '../project/nodes.ts';
import { categories, FieldRow } from '../scene/fields.tsx';
import { refit, shapesFor, untangled } from '../scene/fit.ts';
import { giveBody, KIND_LIST } from '../scene/inspector.tsx';
import { elementOf, expandedDef, inheritedDef } from '../scene/prefabs.ts';
import { followScene, goTo, isRunning, reset, speed, stats, step, STEP, steps, toggle } from '../scene/simulation.ts';
import { stage } from '../scene/stage.ts';
import { editShape, editShapes, type Shape, shapeIndex, shapesOf, tool } from '../scene/tools.ts';
import { active, askName, editDef, editEverywhere, project, scene, scenePath, select, selection, setPartKey, showSetting, view, workspace } from '../state.ts';
import { Button, Check, NumberField, Row, Select } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { openMenu } from '../ui/overlays.tsx';

// The bodies on the left

interface Listed {
  readonly node: EditNode;
  readonly icon: IconName;
  /** What it is made of. */
  readonly shape: string;
  readonly type: 'dynamic' | 'static' | 'kinematic' | 'mover';
  /** Those that only differ in the number of their name are shown as one when there are many. */
  readonly alike: string;
}
const TYPES = { dynamic: 'var(--select)', static: '#c9ceda', kinematic: 'var(--accent)', mover: 'var(--accent)' } as const;
/** So many of one kind share a row. */
const GROUP = 3;

/** Every body that is made of a node, also those further down in its prefab. */
function bodiesOf(def: NodeDef): NodeDef[] {
  const { off = [], body, mover, tilemap, children = [] } = def;
  const has = (body !== undefined && !off.includes('body')) || (mover !== undefined && !off.includes('mover')) || (tilemap !== undefined && !off.includes('tilemap') && tilemap.collides !== false);
  return [...(has ? [def] : []), ...children.flatMap(bodiesOf)];
}

const stemOf = (name: string): string => name.replace(/[ _-]*\d+$/, '');

const listed = computed((): readonly Listed[] => [...walk(scene.value?.nodes ?? [])].flatMap(({ node }): Listed[] => {
  const all = bodiesOf(node.def.prefab === undefined ? { ...node.def, children: [] } : expandedDef(node));
  const [first] = all;
  if (first === undefined) return [];
  const { body, mover, tilemap } = first;
  const type = body === undefined ? (mover === undefined ? 'static' : 'mover') : (body.type ?? 'dynamic');
  const shapes = body?.shapes ?? [];
  const icon = tilemap !== undefined ? 'tilemap' : shapes.length > 0 && shapes.every(({ trigger }) => trigger === true) ? 'trigger' : type === 'static' ? 'wall' : type === 'dynamic' ? 'body' : 'mover';
  const shape = all.length > 1 ? `${all.length} bodies` : mover !== undefined && body === undefined ? 'capsule' : shapes.length === 0 ? 'tiles' : shapes.length === 1 ? shapes[0]!.kind : `${shapes.length} shapes`;
  return [{ node, type, icon, shape, alike: [stemOf(node.def.name), icon, shape, type].join('|') }];
}));
const opened = signal<ReadonlySet<string>>(new Set());

export function PhysicsLeft() {
  const all = listed.value;
  const groups = Map.groupBy(all, ({ alike }) => alike);
  const rows = all.map((each) => {
    const { node, alike } = each;
    const group = groups.get(alike)!;
    if (group.length < GROUP) return <BodyRow key={node.id} {...each} />;
    const isOpen = opened.value.has(alike) || group.some(({ node: { id } }) => selection.value.includes(id));
    if (group[0] !== each) return isOpen ? <BodyRow key={node.id} {...each} inside /> : null;
    const turn = (): void => { const next = new Set(opened.peek()); if (isOpen) next.delete(alike); else next.add(alike); opened.value = next; if (isOpen) select([]); };
    return (
      <>
        <BodyRow key={alike} {...each} name={`${stemOf(node.def.name)} ×${group.length}`} title={isOpen ? 'Fold them' : 'Show each of them'} onClick={turn} />
        {isOpen && <BodyRow key={node.id} {...each} inside />}
      </>
    );
  });
  return (
    <>
      <div class="head"><span class="grow cut">Bodies in {(scenePath.value ?? '').replace(/^.*\//, '').replace(/\.\w+$/, '')}</span><span class="mono">{stats.value?.bodies ?? all.length}</span></div>
      <div class="scroll bodies" role="list" aria-label="Bodies">
        {rows}
        {all.length === 0 && <div class="row mut" style="padding-top: 4px; white-space: normal">No node has a body yet. Select one in the picture and choose a shape above it.</div>}
      </div>
      <Matrix />
    </>
  );
}

function BodyRow({ node: { id, def }, icon, shape, type, inside = false, name = def.name, title, onClick }: Listed & { inside?: boolean; name?: string; title?: string; onClick?: () => void }) {
  const choose = (event: MouseEvent | KeyboardEvent): void => { if (onClick !== undefined) onClick(); else select([id], event.shiftKey || event.ctrlKey || event.metaKey); };
  return (
    <div class={`item solid ${onClick === undefined && selection.value.includes(id) ? 'selected' : ''}`} style={inside ? 'padding-left: 28px' : ''} role="listitem" tabIndex={0} title={title}
      onClick={choose} onDblClick={() => { if (onClick === undefined) stage.fit(); }} onKeyDown={(event) => { if (event.key === 'Enter') choose(event); }}>
      <Icon name={icon} /><span class="grow cut">{name}</span><span class="mono mut">{shape}</span><span class="mono type" style={`color: ${TYPES[type]}`}>{type}</span>
    </div>
  );
}

// Which categories collide

const categoryOf = (value: { readonly category?: string }): string => value.category ?? 'Default';
type Collider = { readonly category?: string; readonly collidesWith?: readonly string[] };

/** Everything in a node that has a category: its shapes and its tiles. */
const collidersOf = ({ body, tilemap }: NodeDef): Collider[] => [...(body?.shapes ?? []), ...(tilemap && tilemap.collides !== false ? [tilemap] : [])];

function allColliders(): Collider[] {
  const open = project.value!;
  return open.filesOfKind('scene', 'prefab').flatMap((path) => { try { return [...walk(open.scene(path).value.value.nodes)].flatMap(({ node }) => [...collidersOf(node.def), ...(node.def.children ?? []).flatMap(collidersOf)]); } catch { return []; } });
}

const isWith = (one: Collider, category: string): boolean => one.collidesWith === undefined || one.collidesWith.includes(category);

/** Lets two categories collide or not, in all scenes and prefabs. */
function setPair(a: string, b: string, collide: boolean): void {
  const all = categories();
  const change = <T extends Collider>(value: T): T => {
    const others = [...(categoryOf(value) === a ? [b] : []), ...(categoryOf(value) === b ? [a] : [])].filter((other) => isWith(value, other) !== collide);
    if (others.length === 0) return value;
    const next = collide ? [...(value.collidesWith ?? all), ...others] : (value.collidesWith ?? all).filter((each) => !others.includes(each));
    const { collidesWith: _old, ...rest } = value;
    return (all.every((each) => next.includes(each)) ? rest : { ...value, collidesWith: next }) as T;
  };
  const changeDef = (def: NodeDef): NodeDef => {
    // What a prefab's own place changes can leave them out.
    const old = def.body?.shapes as readonly Shape[] | undefined;
    const shapes = old?.map(change);
    const next = shapes?.some((shape, index) => shape !== old![index]) ? { ...def, body: { ...def.body!, shapes } } : def;
    const tilemap = next.tilemap && change(next.tilemap);
    return tilemap === next.tilemap ? next : { ...next, tilemap: tilemap! };
  };
  editEverywhere(`Let ${a} and ${b} ${collide ? 'collide' : 'pass'}`, changeDef);
}

/** Those that something has. */
const usedCategories = (all = allColliders()): string[] => categories().filter((name) => all.some((each) => categoryOf(each) === name));

function Matrix() {
  const all = allColliders();
  const names = usedCategories(all);
  const collide = (a: string, b: string): boolean => {
    const [ones, others] = [all.filter((each) => categoryOf(each) === a), all.filter((each) => categoryOf(each) === b)];
    return ones.some((one) => isWith(one, b)) && others.some((other) => isWith(other, a));
  };
  return (
    <div class="matrix">
      <div class="head" style="border-top: 1px solid var(--line)"><span class="grow">Collision matrix</span><span title="In all scenes and prefabs. It goes both ways: what one hits also hits it">row hits column</span></div>
      <div class="cells" style={`grid-template-columns: 70px repeat(${Math.max(names.length, 1)}, minmax(16px, 1fr))`}>
        <span />{names.map((name) => <span key={name} class="mono mut" title={name}>{name.slice(0, 2)}</span>)}
        {names.map((row) => [<span key={row} class="cut" title={row}>{row}</span>, ...names.map((column) => {
          const hits = collide(row, column);
          const label = `${row} ${hits ? 'collides with' : 'ignores'} ${column}`;
          return <button key={column} type="button" class={hits ? 'on' : ''} aria-pressed={hits} aria-label={label} title={`${label}. Click to change it`} onClick={() => setPair(row, column, !hits)} />;
        })])}
      </div>
      {names.length < 2 && <div class="row mut" style="padding-bottom: 10px; white-space: normal">{names.length === 0 ? 'Nothing can collide yet.' : 'Give shapes another category to tell them apart.'}</div>}
    </div>
  );
}

// Above and over the picture

/** The body that can be edited here, or null for a node without one. */
const hasShapes = (node: EditNode | null): boolean => node !== null && expandedDef(node).body !== undefined && shapesOf(node).length > 0;
const editedIndex = (shapes: readonly Shape[]): number => Math.min(shapeIndex.value, shapes.length - 1);

/** Puts shapes that fit the picture in the place of the one that is edited, or gives the node its first ones. */
function become(node: EditNode, kind: string, label: string): void {
  const shapes = shapesOf(node);
  if (!hasShapes(node)) return giveBody(node.id, kind);
  const next = refit(shapes, editedIndex(shapes), kind, node.id);
  editShapes(node.id, label, () => next);
  // Others before it can have gone.
  shapeIndex.value = Math.max(next.findIndex((each) => !shapes.includes(each)), 0);
}

export function PhysicsBar() {
  useLayoutEffect(() => { tool.value = 'select'; return followScene(); }, []);
  const node = active.value;
  const isFit = node !== null && elementOf(node) === null && expandedDef(node).mover === undefined;
  const shapes = isFit ? shapesOf(node) : [];
  const kind = shapes[editedIndex(shapes)]?.kind;
  const show = (value: { value: boolean }, label: string, title: string) => <Check value={value.value} title={title} onChange={(next) => { value.value = next; }}>{label}</Check>;
  return (
    <div class="tool" role="toolbar" aria-label="Physics tools">
      <span class="mut">Shape</span>
      {KIND_LIST.map(([each, label]) => <Button key={each} on={each === kind} icon={`shape-${each}`} disabled={!isFit} title={!isFit ? 'Select a node in the picture first' : kind === undefined ? `Gives ${node.def.name} a body with this shape` : 'Makes it the shape that is edited'} onClick={() => { if (each !== kind) become(node!, each, 'Change shape'); }}>{label}</Button>)}
      <Button icon="fit" disabled={kind === undefined} title={kind === 'polygon' || kind === 'chain' ? 'Follows the outline of the picture or the tiles. Others with the same settings go' : 'Makes the shape as large as the picture'} onClick={() => become(node!, kind!, 'Fit to sprite')}>Fit to sprite</Button>
      <div class="shows">
        <span class="mut">Show</span>
        {show(view.colliders, 'Shapes', 'The shapes of all bodies (Alt+C)')}
        {show(view.contacts, 'Contacts', 'Where bodies touch while they are simulated')}
        {show(view.bounds, 'Bounds', 'The upright rectangle around each body')}
        {show(view.joints, 'Joints', 'What holds bodies together')}
        {show(view.sleeping, 'Sleeping', 'Shows bodies in gray that rest, and cost no time until something touches them')}
      </div>
    </div>
  );
}

/** What is being edited, over the picture. */
export function Editing() {
  const node = active.value;
  if (node === null || !hasShapes(node)) return null;
  const { prefab, body } = node.def;
  return (
    <div class="badge editing">Editing <b>{node.def.name} › Body</b> · drag handles to resize, Alt-drag to move the offset, double-click a chain to add a vertex
      {prefab !== undefined && body?.shapes === undefined && <> · changes only this one, <a href="#" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.preventDefault(); openFile(prefab); }}>open the prefab</a></>}
    </div>
  );
}

// The simulation below it

/** How much time the bar has room for at first, in steps. It doubles when that is over. */
const ROOM = 6 / STEP;

export function PhysicsDock() {
  const count = steps.value;
  let room = ROOM;
  while (count > room) room *= 2;
  const { bodies = 0, awake = 0, contacts = 0, joints = 0, islands = 0, stepMs = 0 } = stats.value ?? {};
  const seek = (event: PointerEvent & { readonly currentTarget: HTMLElement }): void => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    goTo(Math.round(Math.min(Math.max((event.clientX - left) / width, 0), 1) * room));
  };
  const isReady = stats.value !== null;
  return (
    <>
      <div class="head"><span class="grow">Simulation preview</span><span>Runs physics only. Scripts stay off.</span></div>
      <div class="transport">
        <Button on={isRunning.value} icon="play" disabled={!isReady} title={isRunning.value ? 'Stops it here' : 'Lets the bodies fall and collide'} onClick={toggle}>Simulate</Button>
        <Button icon="step" disabled={!isReady} title="Goes on by a sixtieth of a second" onClick={step}>Step</Button>
        <Button icon="to-start" disabled={!isReady} title="Puts the bodies back to where the scene has them" onClick={reset}>Reset</Button>
        <div class="passed" role="progressbar" aria-label="Time" aria-valuemin={0} aria-valuemax={room} aria-valuenow={count} title={`Click to go to a time, up to ${room * STEP} s`} onPointerDown={seek}><i style={`width: ${(count / room) * 100}%`} /></div>
        <span class="mono">{(count * STEP).toFixed(2)} s · step {count}</span>
        <span style="width: 70px"><Select label="Speed" value={String(speed.value)} options={[{ value: '1', label: '1.0×' }, { value: '0.25', label: '0.25×' }]} onChange={(value) => { speed.value = Number(value); }} /></span>
      </div>
      <div class="measured mono">
        {([['Bodies', bodies], ['Awake', awake], ['Contacts', contacts], ['Joints', joints], ['Islands', islands], ['Step time', `${stepMs.toFixed(1)} ms`]] as const).map(([name, value]) => (
          <div key={name} title={ABOUT[name]}><div class="mut">{name}</div><div>{value}</div></div>
        ))}
      </div>
    </>
  );
}

const ABOUT: Readonly<Record<string, string>> = {
  Awake: 'Those that move, or were touched a moment ago', Contacts: 'Pairs of shapes that touch', Islands: 'Groups of moving bodies that touch each other or are joined, which are worked out together', 'Step time': 'How long a sixtieth of a second takes to work out',
};

// The selected body on the right

export function PhysicsRight() {
  const node = active.value;
  return (
    <>
      <div class="head"><span class="grow cut">{node === null ? 'Body' : `Body · ${node.def.name}`}</span><a href="#" onClick={(event) => { event.preventDefault(); workspace.value = 'Scene'; }}>Back to scene</a></div>
      <div class="scroll" style="padding: 8px 0 40px">
        {node === null ? <div class="row mut" style="white-space: normal">Select a body on the left or in the picture.</div> : <Selected key={node.id} node={node} />}
        <World />
      </div>
    </>
  );
}

function Selected({ node }: { node: EditNode }) {
  const def = expandedDef(node);
  const { id } = node;
  if (elementOf(node) !== null) return <div class="row mut" style="white-space: normal">It is a part of the user interface, which is on the screen and not in the world. It has no body.</div>;
  if (def.body !== undefined) return <BodyOf node={node} body={def.body} />;
  if (def.mover !== undefined) {
    const own = def.mover as Record<string, unknown>;
    return <>{PARTS.mover.fields.map((field) => <FieldRow key={field.key} field={field} value={own[field.key]} onChange={(value, key) => setPartKey(id, 'mover', field.key, value, key && `mover.${key}`)} />)}</>;
  }
  if (def.tilemap !== undefined && def.tilemap.collides !== false) {
    const own = def.tilemap as unknown as Record<string, unknown>;
    return (
      <>
        <Row label="Type"><span>Static, of its solid tiles</span></Row>
        {PARTS.tilemap.fields.filter(({ key }) => ['friction', 'bounce', 'category', 'collidesWith'].includes(key)).map((field) => <FieldRow key={field.key} field={field} value={own[field.key]} onChange={(value, key) => setPartKey(id, 'tilemap', field.key, value, key && `tilemap.${key}`)} />)}
        <div class="row"><Button small icon="add" title="For tiles that move, such as a platform" onClick={() => giveBody(id)}>Body of its own</Button></div>
      </>
    );
  }
  return <div class="row mut" style="white-space: normal; padding-bottom: 8px"><span class="grow">It has no body.</span><Button small icon="add" onClick={() => giveBody(id)}>Add a body</Button></div>;
}

type Body = NonNullable<NodeDef['body']>;
type Joint = BodyJointDef;

function BodyOf({ node, body }: { node: EditNode; body: Body }) {
  const { id } = node;
  const from = (inheritedDef(node).body ?? {}) as Partial<Body>;
  const { type = 'dynamic', gravityScale = 1, linearDamping = 0, angularDamping = 0, fixedRotation = false, bullet = false, canSleep = true } = body;
  const set = <K extends keyof Body>(key: K, value: Body[K] | null, first: Body[K], dragging = false): void => setPartKey(id, 'body', key, value === null || value === (from[key] ?? first) ? undefined : value, dragging ? `body.${key}` : null);
  return (
    <>
      <Row label="Type"><Select label="Body type" value={type} options={[{ value: 'dynamic', label: 'Dynamic' }, { value: 'static', label: 'Static' }, { value: 'kinematic', label: 'Kinematic' }]} onChange={(next) => set('type', next as Body['type'], 'dynamic')} /></Row>
      <Mass node={node} type={type} />
      <Row label="Gravity scale" title="0 floats, 2 falls twice as strongly"><NumberField label="Gravity scale" digits={1} value={gravityScale} changed={gravityScale !== 1} onChange={(value, dragging) => set('gravityScale', value, 1, dragging)} /></Row>
      <Row label="Damping" title="Slows down moving, and turning"><NumberField label="Linear damping" digits={1} min={0} value={linearDamping} changed={linearDamping !== 0} onChange={(value, dragging) => set('linearDamping', value, 0, dragging)} /><NumberField label="Angular damping" digits={1} min={0} value={angularDamping} changed={angularDamping !== 0} onChange={(value, dragging) => set('angularDamping', value, 0, dragging)} /></Row>
      <Row label="Options"><Check value={fixedRotation} onChange={(value) => set('fixedRotation', value, false)}>Fixed rotation</Check><Check value={bullet} title="Extra checks, so that a small fast body can’t pass through a moving one" onChange={(value) => set('bullet', value, false)}>Bullet</Check></Row>
      <Row label=""><Check value={canSleep} title="A body that rests costs no time until something touches it" onChange={(value) => set('canSleep', value, true)}>Can sleep</Check></Row>
      <ShapeOfBody node={node} />
      <Joints node={node} joints={body.joints ?? []} />
    </>
  );
}

/** The area of a shape in m². Chains have none. */
export function areaOf(shape: Shape): number {
  switch (shape.kind) {
    case 'box': return shape.width * shape.height;
    case 'circle': return Math.PI * shape.radius ** 2;
    case 'capsule': return Math.PI * shape.radius ** 2 + 2 * shape.radius * Math.max(shape.height - 2 * shape.radius, 0);
    case 'polygon': return Math.abs(shape.points.reduce((sum, [x, y], index) => { const [nx, ny] = shape.points[(index + 1) % shape.points.length]!; return sum + x * ny - nx * y; }, 0)) / 2;
    case 'chain': return 0;
  }
}

const densityOf = ({ density = 1 }: Shape): number => density;

const massOf = (shapes: readonly Shape[]): number => shapes.reduce((sum, shape) => sum + areaOf(shape) * densityOf(shape), 0);

/** It comes from the shapes. Another one changes how dense they are. */
function Mass({ node, type }: { node: EditNode; type: Body['type'] }) {
  const shapes = shapesOf(node);
  const mass = massOf(shapes);
  const isAuto = shapes.every((shape) => densityOf(shape) === 1);
  const isFixed = type !== 'dynamic' || mass === 0;
  const set = (value: number | null, dragging: boolean): void => editShapes(node.id, 'Change mass', (all) => {
    const by = value === null ? null : value / massOf(all);
    return all.map((shape) => {
      const density = by === null ? 1 : Number((densityOf(shape) * by).toFixed(5));
      return withKey(shape, 'density', density === 1 ? undefined : density);
    });
  }, dragging ? 'mass' : null);
  return (
    <Row label="Mass" title={isFixed ? 'Only dynamic bodies have one, from the area of their shapes' : 'From the area and density of its shapes. Another one changes their density. Empty it for the first one'}>
      <NumberField label="Mass" digits={2} min={0.001} unit={isAuto ? 'kg (auto)' : 'kg'} value={isFixed ? undefined : Number(mass.toPrecision(3))} placeholder="none" disabled={isFixed} changed={!isAuto} onChange={set} />
    </Row>
  );
}

const EXTRA: readonly string[] = ['angle', 'rollingResistance', 'surfaceSpeed', 'oneWay'];

function ShapeOfBody({ node }: { node: EditNode }) {
  const { id } = node;
  const shapes = shapesOf(node);
  const index = editedIndex(shapes);
  const shape = shapes[index];
  const go = (to: number): void => { shapeIndex.value = (to + shapes.length) % shapes.length; stage.draw(); };
  const add = (button: Element): void => openMenu(button, KIND_LIST.map(([kind, label]) => ({ label, icon: `shape-${kind}`, run: () => { editShapes(id, `Add ${label}`, (all) => [...all, ...shapesFor(kind, id)]); go(shapes.length); shapeIndex.value = shapes.length; } })));
  const set = (key: string, value: unknown, dragging: boolean): void => editShape(id, index, (each) => withKey(each, key as 'density', (value ?? undefined) as number), dragging ? `shape.${key}` : null);
  /** `first` is what the engine takes without it. */
  const number = (key: string, label: string, first: number, more: Partial<Parameters<typeof NumberField>[0]> = {}) => {
    const value = ((shape as unknown as Record<string, unknown>)[key] as number | undefined) ?? first;
    return <NumberField label={label} min={0} step={0.05} digits={2} value={value} changed={value !== first} onChange={(next, dragging) => set(key, next === first ? null : next, dragging)} {...more} />;
  };
  /** A size can't be left out. */
  const size = (key: 'width' | 'height' | 'radius', label: string) => (
    <NumberField label={label} unit="m" min={0.01} step={0.05} digits={2} value={(shape as unknown as Record<string, number>)[key]} onChange={(next, dragging) => { if (next !== null) editShape(id, index, (each) => sized({ ...each, [key]: next } as Shape, key), dragging ? `shape.${key}` : null); }} />
  );
  const offset = shape?.offset ?? [0, 0];
  const move = (at: 0 | 1, value: number | null, dragging: boolean): void => { const next = offset.with(at, value ?? 0); set('offset', next.every((each) => each === 0) ? null : next, dragging); };
  return (
    <>
      <div class="section"><span class="grow">{shapes.length === 0 ? 'No shape' : `Shape ${index + 1} of ${shapes.length}`}</span>
        {shapes.length > 1 && <><Button small flat icon="previous" title="The one before" onClick={() => go(index - 1)} /><Button small flat icon="next" title="The next one" onClick={() => go(index + 1)} /><Button small flat icon="close" title="Take this shape out" onClick={() => { editShapes(id, 'Remove shape', (all) => all.toSpliced(index, 1)); shapeIndex.value = 0; }} /></>}
        <Button small icon="add" title="Add a shape" onClick={(event) => add(event.currentTarget)}>Shape</Button>
      </div>
      {shape !== undefined && (
        <>
          <Row label="Kind"><Select label="Shape kind" value={shape.kind} options={KIND_LIST.map(([value, label]) => ({ value, label }))} onChange={(kind) => become(node, kind, 'Change shape')} /></Row>
          {shape.kind === 'box' && <Row label="Width, height">{size('width', 'Width')}{size('height', 'Height')}</Row>}
          {shape.kind === 'circle' && <Row label="Radius">{size('radius', 'Radius')}</Row>}
          {shape.kind === 'capsule' && <Row label="Radius, height">{size('radius', 'Radius')}{size('height', 'Height')}</Row>}
          {(shape.kind === 'polygon' || shape.kind === 'chain') && <Row label="Vertices"><span class="mono grow">{shape.points.length}</span>{shape.kind === 'chain' && <Check value={shape.loop ?? false} title="Goes from the last one back to the first" onChange={(value) => set('loop', value || null, false)}>Closed</Check>}</Row>}
          {shape.kind === 'polygon' && crossingOf(shape.points) !== null && <div class="note">Its line crosses itself. The game can’t use it like this. <a onClick={() => editShape(id, index, (each) => (each.kind === 'polygon' ? { ...each, points: untangled(each.points) } : each))}>Untangle it</a></div>}
          <Row label="Offset"><NumberField label="Offset X" unit="m" step={0.05} digits={2} value={offset[0]} onChange={(value, dragging) => move(0, value, dragging)} /><NumberField label="Offset Y" unit="m" step={0.05} digits={2} value={offset[1]} onChange={(value, dragging) => move(1, value, dragging)} /></Row>
          {shape.kind !== 'chain' && <Row label="Density" title="How heavy a square meter of it is">{number('density', 'Density', 1, { unit: 'kg/m²', digits: 1, step: 0.1 })}</Row>}
          <Row label="Friction">{number('friction', 'Friction', 0.4)}</Row>
          <Row label="Bounce">{number('bounce', 'Bounce', 0)}</Row>
          <Row label="Trigger"><Check value={shape.trigger ?? false} onChange={(value) => set('trigger', value || null, false)}>Detects overlap only</Check></Row>
          {SHAPE_FIELDS[shape.kind]!.filter(({ key }) => EXTRA.includes(key)).map((field: Field) => <FieldRow key={field.key} field={field} value={(shape as unknown as Record<string, unknown>)[field.key]} onChange={(value, key) => set(field.key, value, key !== null)} />)}
          <Collision shape={shape} set={set} />
        </>
      )}
      {node.def.tilemap !== undefined && <div class="row mut" style="white-space: normal">{stage.view.value?.hasSolidTiles(id) ? 'Its solid tiles belong to the body too, without a shape here.' : 'Tiles can be solid without a shape: choose them in the tile palette and tick Solid.'}</div>}
    </>
  );
}

/** A capsule is at least as high as it is wide. */
function sized(shape: Shape, key: string): Shape {
  if (shape.kind !== 'capsule' || shape.height >= 2 * shape.radius) return shape;
  return key === 'height' ? { ...shape, radius: shape.height / 2 } : { ...shape, height: 2 * shape.radius };
}

const NEW = '\n';

function Collision({ shape, set }: { shape: Shape; set: (key: string, value: unknown, dragging: boolean) => void }) {
  const all = categories();
  const { category = 'Default', collidesWith } = shape;
  const others = usedCategories();
  const choose = (name: string): void => set('category', name === 'Default' ? null : name, false);
  const make = async (): Promise<void> => {
    const name = await askName('New category', 'Such as Player, Enemy or World', '', 'Add', (text) => (text.trim() === '' ? 'It needs a name' : all.includes(text.trim()) ? `There is a category ${text.trim()} already` : null));
    if (name !== null) choose(name.trim());
  };
  const turn = (name: string): void => {
    const chosen = collidesWith ?? all;
    const next = chosen.includes(name) ? chosen.filter((each) => each !== name) : [...chosen, name];
    set('collidesWith', all.every((each) => next.includes(each)) ? null : next, false);
  };
  return (
    <>
      <div class="section">Collision</div>
      <Row label="Category"><Select label="Category" value={category} options={[...new Set([...all, category]), { value: NEW, label: 'New category…' }]} onChange={(name) => { if (name === NEW) void make(); else choose(name); }} /></Row>
      <div class="row hits"><span class="label">Collides with</span>{all.filter((name) => others.includes(name) || collidesWith?.includes(name)).map((name) => { const isOn = collidesWith?.includes(name) ?? true; return <button key={name} type="button" class={`chip ${isOn ? 'on' : ''}`} aria-pressed={isOn} title={isOn ? `Passes through ${name} when it is off` : `Collides with ${name} when it is on, unless that one leaves this category out`} onClick={() => turn(name)}>{name}</button>; })}</div>
    </>
  );
}

// Joints

const JOINTS: Readonly<Record<Joint['kind'], { readonly about: string; readonly create: () => Joint }>> = {
  revolute: { about: 'A hinge', create: () => ({ kind: 'revolute' }) },
  distance: { about: 'A rod, rope or spring', create: () => ({ kind: 'distance', anchorB: [0, -2] }) },
  prismatic: { about: 'Slides along a line, such as a lift', create: () => ({ kind: 'prismatic', axis: [1, 0] }) },
  weld: { about: 'Holds two bodies together', create: () => ({ kind: 'weld' }) },
  wheel: { about: 'A wheel with suspension', create: () => ({ kind: 'wheel', spring: { hertz: 4, damping: 0.7 } }) },
  mouse: { about: 'Pulls it to a place', create: () => ({ kind: 'mouse' }) },
};
const JOINT_KINDS = Object.keys(JOINTS) as Joint['kind'][];
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const LIMITS: Readonly<Record<string, readonly [number, number]>> = { revolute: [-0.6109, 0.6109], distance: [0, 2], prismatic: [-1, 1], wheel: [-0.25, 0.25] };

function Joints({ node, joints }: { node: EditNode; joints: readonly Joint[] }) {
  const { id } = node;
  const { nodes } = scene.value!;
  const change = (label: string, next: readonly Joint[], key: string | null = null): void => editDef(id, label, (def) => ({ ...def, body: withKey((def.body ?? {}) as Body, 'joints', next.length === 0 && (inheritedDef(node).body?.joints ?? []).length === 0 ? undefined : next) }), key);
  const add = (button: Element): void => openMenu(button, JOINT_KINDS.map((kind) => ({ label: capital(kind), title: JOINTS[kind].about, icon: 'joint' as const, run: () => change(`Add ${kind} joint`, [...joints, JOINTS[kind].create()]) })));
  // Joints that other nodes have with this one.
  const others = [...walk(nodes)].flatMap(({ node: other }) => (other.id === id ? [] : (expandedDef(other).body?.joints ?? []).filter(({ b }) => b !== undefined && findNear(nodes, other.id, b)?.id === id).map(({ kind }) => ({ other, kind }))));
  return (
    <>
      <div class="section"><span class="grow">Joints</span><Button small icon="add" title="Add a joint" onClick={(event) => add(event.currentTarget)}>Joint</Button></div>
      {joints.map((joint, index) => <JointRows key={index} node={node} joint={joint} number={index + 1} onChange={(next, key) => change(next === null ? 'Remove joint' : 'Change joint', next === null ? joints.toSpliced(index, 1) : joints.with(index, next), key && `joint.${index}.${key}`)} />)}
      {others.map(({ other, kind }, index) => <div key={index} class="row"><a onClick={() => select([other.id])}>{other.def.name}</a><span class="mut">holds it with a {kind} joint</span></div>)}
      {joints.length + others.length === 0 && <div class="row mut" style="white-space: normal">None on this body. Kinds: {JOINT_KINDS.join(', ')}.</div>}
    </>
  );
}

type Pair = readonly [number, number];

function JointRows({ node, joint, number, onChange }: { node: EditNode; joint: Joint; number: number; onChange: (next: Joint | null, key: string | null) => void }) {
  const { nodes } = scene.value!;
  const { kind, b, collide = false, breakForce } = joint;
  const any = joint as unknown as { readonly [key: string]: unknown; readonly limits?: Pair; readonly motor?: Readonly<Record<string, number>>; readonly spring?: { readonly hertz: number; readonly damping?: number } };
  const set = (key: string, value: unknown, dragging = false): void => onChange(withKey(joint as object, key as never, value as never) as unknown as Joint, dragging ? key : null);
  const names = listed.value.filter(({ node: { id } }) => id !== node.id).map(({ node: { id } }) => nearName(nodes, node.id, id));
  /** What another kind has no use for goes. */
  const become = (next: string): void => {
    const { b, anchorA, anchorB, collide, breakForce } = joint;
    const kept = { ...(next !== 'mouse' && b !== undefined && { b }), ...(anchorA && { anchorA }), ...(anchorB && { anchorB }), ...(collide && { collide }), ...(breakForce !== undefined && { breakForce }) };
    onChange({ ...JOINTS[next as Joint['kind']].create(), ...kept } as Joint, null);
  };
  const pair = (key: string, label: string, first: Pair | undefined, more: { readonly unit?: string; readonly title?: string } = {}) => {
    const value = any[key] as Pair | undefined;
    const put = (at: 0 | 1) => (next: number | null, dragging: boolean): void => set(key, next === null && first === undefined ? undefined : (value ?? first ?? [0, 0]).with(at, next ?? first?.[at] ?? 0), dragging);
    return <Row label={label} title={more.title}>{([0, 1] as const).map((at) => <NumberField key={at} label={`${label} ${'XY'[at]}`} unit={more.unit === '' ? undefined : more.unit ?? 'm'} step={0.05} digits={2} value={(value ?? first)?.[at]} placeholder="auto" onChange={put(at)} />)}</Row>;
  };
  const isTurning = kind === 'revolute' || kind === 'wheel';
  const strength = isTurning ? 'maxTorque' : 'maxForce';
  const { limits, motor, spring } = any;
  const isAngle = kind === 'revolute';
  const shown = (value: number): number => (isAngle ? (value * 180) / Math.PI : value);
  const read = (value: number): number => (isAngle ? (value * Math.PI) / 180 : value);
  const limit = (at: 0 | 1) => (next: number | null, dragging: boolean): void => { if (next === null) return; const all = limits!.with(at, read(next)); set('limits', at === 0 ? [all[0], Math.max(all[0]!, all[1]!)] : [Math.min(all[0]!, all[1]!), all[1]], dragging); };
  return (
    <div class="joint" role="group" aria-label={`Joint ${number}`}>
      <Row label={`Joint ${number}`} title={JOINTS[kind].about}><Select label="Joint kind" value={kind} options={JOINT_KINDS.map((each) => ({ value: each, label: capital(each) }))} onChange={become} /><Button small flat icon="close" title="Take this joint out" onClick={() => onChange(null, null)} /></Row>
      {kind !== 'mouse' && <Row label="Held by" title="The other body, or the world"><Select label="Held by" value={b ?? ''} options={[{ value: '', label: 'the world' }, ...new Set([...names, ...(b === undefined ? [] : [b])])]} onChange={(name) => {
        // What was a place in the world means nothing in a body, and the other way round.
        const next = withKey(withKey(joint as object, 'b' as never, (name === '' ? undefined : name) as never) as object, 'anchorB' as never, (name === '' && kind === 'distance' ? [0, -2] : undefined) as never);
        onChange(next as unknown as Joint, null);
      }} /></Row>}
      {pair('anchorA', 'Anchor', [0, 0], { title: 'Where it holds this body, from its place' })}
      {kind === 'mouse' ? pair('target', 'Pulls to', [0, 0], { title: 'From where the body starts' })
        : pair('anchorB', b === undefined ? 'In the world' : 'Anchor there', undefined, { title: b === undefined ? 'Where the world holds it, from where the body starts. Empty: at the anchor' : `Where it holds the other body, from its place. Empty: ${kind === 'distance' ? 'its center' : 'at the anchor'}` })}
      {(kind === 'prismatic' || kind === 'wheel') && pair('axis', 'Along', kind === 'wheel' ? [0, -1] : [1, 0], { unit: '', title: 'Which way it can slide, as seen from the body' })}
      {kind === 'distance' && <Row label="Length" title="Empty: as far as they are apart at the start"><NumberField label="Length" unit="m" min={0} step={0.05} digits={2} placeholder="auto" value={any.length as number | undefined} onChange={(value, dragging) => set('length', value ?? undefined, dragging)} /></Row>}
      {LIMITS[kind] !== undefined && <Row label="Limits" title={kind === 'distance' ? 'With limits it is a rope, or a rod that slides' : 'How far it goes'}><Check label="Has limits" value={limits !== undefined} onChange={(on) => set('limits', on ? LIMITS[kind] : undefined)} />{limits !== undefined && ([0, 1] as const).map((at) => <NumberField key={at} label={at === 0 ? 'Lower limit' : 'Upper limit'} unit={isAngle ? '°' : 'm'} step={isAngle ? 1 : 0.05} {...(isAngle && { min: -178, max: 178 })} {...(kind === 'distance' && { min: 0 })} value={Number(shown(limits[at]).toFixed(2))} onChange={limit(at)} />)}</Row>}
      {(isTurning || kind === 'prismatic') && <Row label="Motor" title="How fast it goes by itself, and how strong it is"><Check label="Has a motor" value={motor !== undefined} onChange={(on) => set('motor', on ? { speed: 1, [strength]: 10 } : undefined)} />{motor !== undefined && <><NumberField label="Motor speed" unit={isTurning ? 'rad/s' : 'm/s'} value={motor.speed} onChange={(value, dragging) => set('motor', { ...motor, speed: value ?? 0 }, dragging)} /><NumberField label="Motor strength" unit={isTurning ? 'N·m' : 'N'} min={0} step={1} value={motor[strength]} onChange={(value, dragging) => set('motor', { ...motor, [strength]: value ?? 0 }, dragging)} /></>}</Row>}
      <Row label="Spring" title="Without one it is stiff. The first number is how often it swings in a second, the second how soon it comes to rest: 0 never, 1 at once"><Check label="Has a spring" value={spring !== undefined} onChange={(on) => set('spring', on ? { hertz: 2, damping: 0.5 } : undefined)} />{spring !== undefined && <><NumberField label="Spring frequency" unit="Hz" min={0} value={spring.hertz} onChange={(value, dragging) => set('spring', { ...spring, hertz: value ?? 0 }, dragging)} /><NumberField label="Spring damping" min={0} step={0.05} digits={2} value={spring.damping ?? 0.5} onChange={(value, dragging) => set('spring', { ...spring, damping: value ?? 0.5 }, dragging)} /></>}</Row>
      {kind === 'mouse' && <Row label="Strength" title="Empty: 100 times the weight of the body"><NumberField label="Strength" unit="N" min={0} step={1} placeholder="auto" value={any.maxForce as number | undefined} onChange={(value, dragging) => set('maxForce', value ?? undefined, dragging)} /></Row>}
      <Row label="Breaks at" title="The force that tears it. Empty: never"><NumberField label="Breaks at" unit="N" min={0} step={1} placeholder="never" value={breakForce} onChange={(value, dragging) => set('breakForce', value ?? undefined, dragging)} /></Row>
      {b !== undefined && <Row label=""><Check value={collide} onChange={(on) => set('collide', on || undefined)}>The two bodies collide</Check></Row>}
    </div>
  );
}

/** The settings of the world, which hold for the whole project. */
function World() {
  const { settings, history } = project.value!;
  const { gravity: [x, y] = [0, 9.81], pixelsPerMeter = 32, subSteps = 4 } = settings.value.value.world ?? {};
  const set = (label: string, next: object, key: string | null): void => history.change(settings, label, { ...settings.value.peek(), world: { ...settings.value.peek().world, ...next } }, key);
  return (
    <>
      <div class="section" title="These hold for the whole project"><span class="grow">World</span><a class="plain-link" href="#" onClick={(event) => { event.preventDefault(); showSetting('world.gravity'); }}>Project settings</a></div>
      <Row label="Gravity" title="To the right, and down"><NumberField label="Gravity X" value={x} onChange={(value, dragging) => set('Change gravity', { gravity: [value ?? 0, y] }, dragging ? 'gravity' : null)} /><NumberField label="Gravity Y" unit="m/s²" value={y} onChange={(value, dragging) => set('Change gravity', { gravity: [x, value ?? 9.81] }, dragging ? 'gravity' : null)} /></Row>
      <Row label="Pixels per m" title="How many pixels of an image make a meter"><NumberField label="Pixels per meter" min={1} step={1} value={pixelsPerMeter} onChange={(value, dragging) => set('Change pixels per meter', { pixelsPerMeter: value ?? 32 }, dragging ? 'pixels' : null)} /></Row>
      <Row label="Sub-steps" title="More make stacks and joints stiffer, and cost time"><NumberField label="Sub-steps" whole min={1} max={16} step={1} value={subSteps} onChange={(value, dragging) => set('Change sub-steps', { subSteps: value ?? 4 }, dragging ? 'substeps' : null)} /></Row>
    </>
  );
}
