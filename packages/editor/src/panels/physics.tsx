/** The Physics sheet: all bodies of the scene, which kinds collide, and the shapes of the selected body. */
import { signal } from '@preact/signals';
import type { NodeDef } from 'triangle/files';
import { PARTS } from '../parts.ts';
import { type EditNode, walk } from '../project/nodes.ts';
import { start } from '../play/play.ts';
import { categories, FieldRow } from '../scene/fields.tsx';
import { shapesFor } from '../scene/fit.ts';
import { Inspector, Section, Shapes } from '../scene/inspector.tsx';
import { elementOf, expandedDef } from '../scene/prefabs.ts';
import { stage } from '../scene/stage.ts';
import { type Shape, shapeIndex, tool } from '../scene/tools.ts';
import { Toolbar } from '../scene/viewport.tsx';
import { active, editDef, project, scene, scenePath, select, selection, setPartKey } from '../state.ts';
import { Button, NumberField, Row } from '../ui/controls.tsx';
import { openMenu } from '../ui/overlays.tsx';

const TYPES = { dynamic: 'var(--good)', static: 'var(--muted)', kinematic: 'var(--accent)' } as const;
const filter = signal('');

export function PhysicsLeft() {
  const bodies = [...walk(scene.value?.nodes ?? [])].map(({ node }) => ({ node, def: node.def.prefab === undefined ? node.def : expandedDef(node) })).filter(({ def }) => def.body !== undefined || def.mover !== undefined || (def.tilemap !== undefined && def.tilemap.collides !== false));
  const shown = bodies.filter(({ def }) => def.name.toLowerCase().includes(filter.value.toLowerCase()));
  return (
    <>
      <div class="head"><span class="grow">Bodies</span><span>{bodies.length}</span></div>
      <div style="padding: 8px 10px 4px"><input class="field" type="search" placeholder="Filter" aria-label="Filter bodies" value={filter.value} onInput={(event) => { filter.value = event.currentTarget.value; }} /></div>
      <div class="scroll">
        {shown.map(({ node, def }) => {
          const type = def.body?.type ?? 'dynamic';
          return (
            <div key={node.id} class={`item ${selection.value.includes(node.id) ? 'selected' : ''}`} role="button" tabIndex={0} onClick={(event) => { shapeIndex.value = 0; select([node.id], event.shiftKey || event.ctrlKey); }} onDblClick={() => stage.fit()} onKeyDown={(event) => { if (event.key === 'Enter') select([node.id]); }}>
              <span class="dot" style={`background: ${def.body === undefined ? 'var(--select)' : TYPES[type]}`} /><span class="grow cut">{def.name}</span><span class="mut">{def.body === undefined ? (def.mover ? 'mover' : 'tiles') : type}</span>
            </div>
          );
        })}
        {bodies.length === 0 && <div class="row mut">No node has a body yet.</div>}
      </div>
      <Matrix />
    </>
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
  const open = project.peek()!;
  const all = categories();
  const change = <T extends Collider>(value: T): T => {
    const others = [...(categoryOf(value) === a ? [b] : []), ...(categoryOf(value) === b ? [a] : [])].filter((other) => isWith(value, other) !== collide);
    if (others.length === 0) return value;
    const next = collide ? [...(value.collidesWith ?? all), ...others] : (value.collidesWith ?? all).filter((each) => !others.includes(each));
    const { collidesWith: _old, ...rest } = value;
    return (all.every((each) => next.includes(each)) ? rest : { ...value, collidesWith: next }) as T;
  };
  const changeDef = (def: NodeDef): NodeDef => {
    const shapes = def.body?.shapes.map(change);
    const next = shapes?.some((shape, index) => shape !== def.body!.shapes[index]) ? { ...def, body: { ...def.body!, shapes } } : def;
    const tilemap = next.tilemap && change(next.tilemap);
    return tilemap === next.tilemap ? next : { ...next, tilemap: tilemap! };
  };
  const changeNode = (node: EditNode): EditNode => {
    const def = changeDef(node.def);
    const children = node.children.map(changeNode);
    return def === node.def && children.every((child, index) => child === node.children[index]) ? node : { ...node, def, children };
  };
  for (const path of open.filesOfKind('scene', 'prefab')) {
    const doc = open.scene(path);
    const model = doc.value.peek();
    const nodes = model.nodes.map(changeNode);
    if (nodes.some((node, index) => node !== model.nodes[index])) open.history.change(doc, `Let ${a} and ${b} ${collide ? 'collide' : 'pass'}`, { ...model, nodes });
  }
}

function Matrix() {
  const all = allColliders();
  const names = categories().filter((name) => all.some((each) => categoryOf(each) === name));
  if (names.length < 2) return <div style="flex: none; border-top: 1px solid var(--line); padding-bottom: 8px"><div class="head" style="border: 0">Which kinds collide</div><div class="row mut">All bodies collide. Give shapes another category to tell them apart.</div></div>;
  const collide = (a: string, b: string): boolean => {
    const [ones, others] = [all.filter((each) => categoryOf(each) === a), all.filter((each) => categoryOf(each) === b)];
    return ones.some((one) => isWith(one, b)) && others.some((other) => isWith(other, a));
  };
  return (
    <div style="flex: none; max-height: 46%; overflow: auto; border-top: 1px solid var(--line); padding: 0 12px 10px">
      <div class="head" style="border: 0; padding: 0">Which kinds collide</div>
      <table style="border-spacing: 3px; font-size: 11px"><thead><tr><th />{names.map((name) => <th key={name} title={name} style="writing-mode: vertical-rl; font-weight: 400; color: var(--muted); max-height: 80px; text-align: right">{name}</th>)}</tr></thead>
        <tbody>{names.map((row, at) => <tr key={row}><td style="color: var(--muted); padding-right: 6px">{row}</td>{names.map((column, index) => index > at ? <td key={column} /> : <td key={column}><input type="checkbox" aria-label={`${row} and ${column} collide`} title={`${row} and ${column}`} checked={collide(row, column)} onChange={(event) => setPair(row, column, event.currentTarget.checked)} /></td>)}</tr>)}</tbody></table>
      <span class="mut small">Changes the shapes in all scenes and prefabs.</span>
    </div>
  );
}

const SHAPES = [['box', 'Box'], ['circle', 'Circle'], ['capsule', 'Capsule'], ['polygon', 'Polygon'], ['chain', 'Chain']] as const;

export function PhysicsBar() {
  const node = active.value;
  const add = (kind: string): void => {
    if (node === null) return;
    const shapes = node.def.body?.shapes ?? [];
    editDef(node.id, `Add ${kind}`, ({ scale, ...def }) => ({ ...(shapes.length > 0 || scale === undefined ? { ...def, ...(scale && { scale }) } : def), body: { ...def.body, shapes: [...shapes, ...shapesFor(kind, node.id)] } }));
    shapeIndex.value = shapes.length;
    tool.value = 'select';
  };
  return (
    <>
      <Toolbar tools={[['select', 'Select', 'V'], ['move', 'Move', 'W'], ['rotate', 'Rotate', 'E']]} />
      <div class="tool">
        <span class="mut">{node === null ? 'Select a node to give it shapes' : `Add to ${node.def.name}:`}</span>
        {SHAPES.map(([kind, label]) => <Button key={kind} small disabled={node === null || elementOf(node) !== null || node.def.prefab !== undefined} onClick={() => add(kind)}>{label}</Button>)}
        <span class="grow" />
        <Button small kind="primary" title="Runs the scene without its scripts" onClick={() => void start(true, true)} disabled={scenePath.value?.endsWith('.scene') !== true}>▶ Try without scripts</Button>
      </div>
    </>
  );
}

export function PhysicsRight() {
  const node = active.value;
  if (node === null) return <World />;
  const { id, def } = node;
  const { body, mover } = def;
  if (body === undefined && mover === undefined) return <><Inspector /></>;
  const own = body as unknown as Readonly<Record<string, unknown>> | undefined;
  return (
    <>
      <div class="head"><span class="grow">{def.name}</span><Button small flat onClick={() => select([])}>World</Button></div>
      <div class="scroll" style="padding-bottom: 40px">
        {own !== undefined && (
          <>
            <Section name="body only" title="Body" color="#5BD68A" onMenu={(button) => openMenu(button, [{ label: 'Remove the body', danger: true, run: () => editDef(id, 'Remove body', ({ body: _body, ...rest }) => rest) }])}>
              {PARTS.body.fields.map((field) => <FieldRow key={field.key} field={field} value={own[field.key]} onChange={(value, key) => setPartKey(id, 'body', field.key, value, key && `body.${key}`)} />)}
              <Mass shapes={body!.shapes} />
            </Section>
            <Section name="shapes only" title="Shapes" color="#5BD68A"><Shapes node={node} body={body!} /></Section>
          </>
        )}
        {mover !== undefined && <Section name="mover only" title="Mover" color="#5BD68A">{PARTS.mover.fields.map((field) => <FieldRow key={field.key} field={field} value={(mover as Record<string, unknown>)[field.key]} onChange={(value, key) => setPartKey(id, 'mover', field.key, value, key && `mover.${key}`)} />)}</Section>}
        <div style="padding: 10px 12px; color: var(--muted)">Joints are made by scripts, with <span class="mono">Physics.join(…)</span>.</div>
      </div>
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

const Mass = ({ shapes }: { shapes: readonly Shape[] }) => <Row label="Mass" title="From the area and density of its shapes"><span class="mono mut">{Number(shapes.reduce((sum, shape) => sum + areaOf(shape) * (shape.density ?? 1), 0).toFixed(3))} kg</span></Row>;

/** The settings of the world, which hold for the whole project. */
export function World() {
  const { settings, history } = project.value!;
  const file = settings.value.value;
  const [x, y] = file.world?.gravity ?? [0, 9.81];
  const set = (label: string, next: object, key: string | null): void => history.change(settings, label, { ...settings.value.peek(), world: { ...settings.value.peek().world, ...next } }, key);
  return (
    <>
      <div class="head">World</div>
      <Row label="Gravity"><NumberField label="Gravity X" unit="m/s²" value={x} onChange={(value, dragging) => set('Change gravity', { gravity: [value ?? 0, y] }, dragging ? 'gravity' : null)} /><NumberField label="Gravity Y (down)" unit="m/s²" value={y} onChange={(value, dragging) => set('Change gravity', { gravity: [x, value ?? 9.81] }, dragging ? 'gravity' : null)} /></Row>
      <Row label="Sub-steps" title="More make stacks and joints stiffer, and cost time"><NumberField label="Sub-steps" step={1} min={1} max={16} value={file.world?.subSteps ?? 4} onChange={(value) => set('Change sub-steps', { subSteps: Math.round(value ?? 4) }, 'substeps')} /></Row>
      <div class="row mut" style="padding-top: 8px">This holds for all scenes. Physics runs 60 times a second, whatever the display does.</div>
      <div class="row mut">Select a body to see its shapes. Drag their handles in the picture. Alt keeps the middle where it is.</div>
    </>
  );
}

