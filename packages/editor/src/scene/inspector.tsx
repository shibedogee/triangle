/** Everything about the selected node. */
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { crossingOf, knotOf } from 'triangle/editor';
import { type CameraTextureDef, hasSetting, isUiType, type NodeDef, UI_SETTINGS, type UiType } from 'triangle/files';
import { newScript, openFile } from '../files.ts';
import { ELEMENT_ORDER, ELEMENT_PLACE, ELEMENTS, PART_ORDER, type PartName, PARTS, partsOf, SHAPE_FIELDS, toShown, typeOf } from '../parts.ts';
import { changeNode, childNames, type EditNode, findNode, freeName, fromDef, insertNodes, isEqual, pathOf, walk, withKey } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { changeBase, type Trouble, troublesOf } from '../remedies.ts';
import { active, addNode, askName, attempt, editDef, editNodes, project, revealed, scene, sceneDoc, scenePath, select, selection, setKey, setPartKey, toast, view } from '../state.ts';
import { baseOf, buildCount, type ExposedField, exposedOf, problems } from '../scripts/build.ts';
import { withDocs } from '../scripts/language.ts';
import { Button, Check, ColorField, NumberField, OrderField, Row, Select, showBriefly, TextField } from '../ui/controls.tsx';
import { Icon, iconOfFile } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { type Choice, openMenu, pick } from '../ui/overlays.tsx';
import { Problem, Ways } from '../ui/ways.tsx';
import { chooseFile, fieldOf, FieldRow, FileField } from './fields.tsx';
import { refit, shapesFor, untangled } from './fit.ts';
import { CameraTexture } from './camera-texture.tsx';
import { attach, canTakeOff, holderOf, holdersFor, takeOff } from './bone-tool.ts';
import { elementOf, inheritedDef } from './prefabs.ts';
import { bakeMeshes, clearanceThatFits, newMesh, setMesh } from './mesh-tool.ts';
import { curveOf, isSmooth, pointIndex, removePoint, setKnot, setSmooth } from './path-tool.ts';
import { NoShade, ShadeOf } from './shadows.tsx';
import { round, stage } from './stage.ts';
import { createMap, openMap } from './tiles.ts';
import { rename } from './tree.tsx';
import { animation, animationName, animations, openTimeline, showAnimation } from './timeline.ts';
import { KeyMark } from './key-mark.tsx';
import { editShape, type Shape, shapeIndex, tool } from './tools.ts';

const folded = signal<ReadonlySet<string>>(new Set());

export function Inspector() {
  const node = active.value;
  return node === null ? <Nothing model={scene.value !== null} /> : <Everything node={node} />;
}

const Nothing = ({ model }: { model: boolean }) => <><div class="head"><span class="grow">Inspector</span></div>{model && <SceneSettings />}</>;

function Everything({ node }: { node: EditNode }) {
  const { id, def } = node;
  const count = selection.value.length;
  const inherited = inheritedDef(node);
  const whole = { ...inherited, ...def };
  const element = isUiType(whole.type) ? whole.type : null;
  const names = partsOf(whole);
  const { value: wanted } = revealed;
  useEffect(() => {
    if (wanted?.id !== id) return;
    revealed.value = null;
    const section = element !== null && wanted.part in ELEMENTS[element].fields.reduce((all, { key }) => ({ ...all, [key]: true }), {}) ? 'element' : wanted.part === 'script' || (names as readonly string[]).includes(wanted.part) ? wanted.part : null;
    if (section === null) return;
    if (folded.peek().has(section)) folded.value = new Set([...folded.peek()].filter((each) => each !== section));
    requestAnimationFrame(() => showBriefly(document.querySelector(`.section[data-section="${section}"]`)));
  }, [wanted, id]);
  /** Those that no section shows. */
  const others = [...(stage.drawn.value >= 0 ? (stage.view.value?.problems.get(id)?.keys() ?? []) : [])].filter((part) => part !== 'script' && !(names as readonly string[]).includes(part) && !(element !== null && ELEMENTS[element].fields.some(({ key }) => key === part)));
  return (
    <>
      <div class="head"><span class="grow">Inspector</span><span>{count > 1 ? `${count} nodes, showing the last` : typeOf(def).label}</span></div>
      <div class="scroll" style="padding-bottom: 60px" key={id}>
        <Row label="Name"><TextField label="Name" value={def.name} onChange={(name) => rename(id, name)} /></Row>
        {def.prefab !== undefined && (
          <Row label="Prefab"><FileField label="Prefab" kinds={['prefab']} value={def.prefab} onChange={(path) => { if (path !== undefined) setKey(id, 'prefab', path); }} />
            <Button small flat title="Make it an ordinary node" onClick={() => unpack(node)}>Unpack</Button></Row>
        )}
        {others.map((part) => <Told key={part} {...troubleOf(id, part)!} />)}
        {element === null ? <Place node={node} inherited={inherited} hasBody={whole.body !== undefined} /> : <ElementPlace node={node} inherited={inherited} />}
        {element === null && <FieldRow field={{ key: 'layer', label: 'Layer', kind: 'layer' }} value={def.layer} first={inherited.layer} onChange={(value) => setKey(id, 'layer', value)} />}
        {element === null && <Holder node={node} />}
        <Row label="Draw order" title="Nodes with a higher one are drawn over those with a lower one. It counts from that of the parent, or of the node’s own layer. Scripts call it z" changed={def.z !== undefined} mark={<KeyMark id={id} property="z" />}>
          <OrderField label="Draw order" value={def.z ?? inherited.z ?? 0} onChange={(value, dragging) => setKey(id, 'z', value === null || value === (inherited.z ?? 0) ? undefined : value, dragging ? 'z' : null)} />
        </Row>
        <Row label="Opacity" changed={def.opacity !== undefined} mark={<KeyMark id={id} property="opacity" />}>
          <NumberField label="Opacity" step={0.05} min={0} max={1} value={def.opacity ?? inherited.opacity ?? 1} onChange={(value, dragging) => setKey(id, 'opacity', value === null || value === 1 ? undefined : value, dragging ? 'opacity' : null)} />
        </Row>
        <Row label="Tags"><TextField label="Tags" placeholder="enemy, boss" value={(def.tags ?? inherited.tags ?? []).join(', ')} onChange={(text) => { const tags = text.split(',').map((each) => each.trim()).filter(Boolean); setKey(id, 'tags', tags.length === 0 ? undefined : [...new Set(tags)]); }} /></Row>
        <div class="row" style="flex-wrap: wrap; padding: 4px 12px 4px 106px">
          <Check value={(def.visible ?? inherited.visible) !== false} onChange={(value) => setKey(id, 'visible', value ? undefined : false)}>Visible</Check>
          <KeyMark id={id} property="visible" />
          <Check value={(def.enabled ?? inherited.enabled) !== false} onChange={(value) => setKey(id, 'enabled', value ? undefined : false)} title={element === null ? 'Off: its scripts and body rest' : 'Off: it is gray and can’t be clicked. Its scripts go on'}>Enabled</Check>
          {element !== null && <KeyMark id={id} property="enabled" />}
          <Check value={(def.runsWhenPaused ?? inherited.runsWhenPaused) === true} onChange={(value) => setKey(id, 'runsWhenPaused', value || undefined)} title="Goes on when a script pauses the game">Runs in pause</Check>
          {element === null && <Check value={(def.drawsAsOne ?? inherited.drawsAsOne) === true} onChange={(value) => setKey(id, 'drawsAsOne', value || (inherited.drawsAsOne === true ? false : undefined))} title="For a character that is made of parts. Nothing else is drawn between it and the nodes below it, and the scene shows its bones">Draw as one</Check>}
        </div>
        <Values id={id} own={def.properties} inherited={inherited.properties} />
        {element !== null && <ElementPart node={node} type={element} inherited={inherited} />}
        <ScriptPart key={`script ${whole.script?.file}`} node={node} script={whole.script} element={element} />
        {names.map((name) => <Part key={name} node={node} name={name} inherited={inherited} />)}
        <div style="padding: 14px 12px"><Button icon="add" style="width: 100%" onClick={() => pickPart(node)}>{element === null ? 'Add component' : 'Add script or timeline'}</Button></div>
      </div>
    </>
  );
}

/** Which part of the character this one hangs on. */
function Holder({ node: { id, def } }: { node: EditNode }) {
  const holder = holderOf(id);
  if (holder === null && (tool.value !== 'bones' || (def.sprite === undefined && def.prefab === undefined))) return null;
  const choose = (): void => {
    const choices = holdersFor(id).filter((each) => each.id !== holder?.id).map((each) => ({ label: each.def.name, about: pathOf(scene.peek()!.nodes, each.id), icon: typeOf(each.def).icon, run: () => attach(id, each.id) }));
    pick(`Attach ${def.name} to`, choices, choices.length === 0 ? 'There is no other picture on its layer.' : undefined);
  };
  return (
    <Row label="Attached to" title="The part that this one hangs on. The Bones tool (T) shows it in the scene, and you can drag from part to part there">
      <button type="button" class="field cut" style="text-align: left; cursor: pointer" aria-label="Attached to" onClick={choose}>{holder === null ? <span class="mut">nothing</span> : holder.def.name}</button>
      {canTakeOff(id) && <Button small flat icon="close" title="Take it off the character" onClick={() => takeOff(id)} />}
    </Row>
  );
}

type OwnValues = NonNullable<NodeDef['properties']>;

/** What scripts find in `this.properties`, such as the fields of an entity from LDtk. */
function Values({ id, own = {}, inherited = {} }: { id: string; own: OwnValues | undefined; inherited: OwnValues | undefined }) {
  const names = [...new Set([...Object.keys(inherited), ...Object.keys(own)])];
  if (names.length === 0) return null;
  return (
    <Section name="properties" title="Values" icon="general" onMenu={(button) => openMenu(button, addValue(id, names))}>
      {names.map((name) => {
        const isOwn = Object.hasOwn(own, name);
        const value = isOwn ? own[name] : inherited[name];
        const set = (next: unknown, key: string | null = null): void => editDef(id, `Change ${name}`, (each) => {
          const all = withKey(each.properties ?? {}, name, next);
          return withKey(each, 'properties', Object.keys(all).length === 0 ? undefined : all);
        }, key);
        return (
          <Row key={name} label={name} title={`this.properties.${name}`} changed={isOwn && name in inherited}>
            {typeof value === 'number' ? <NumberField label={name} value={value} onChange={(next, dragging) => set(next ?? 0, dragging ? `properties.${name}` : null)} />
              : typeof value === 'boolean' ? <Check value={value} onChange={set}>{value ? 'Yes' : 'No'}</Check>
                : typeof value === 'string' ? <TextField label={name} value={value} onChange={set} {...(value.includes('\n') && { lines: 3 })} />
                  : <TextField label={name} mono value={JSON.stringify(value)} onChange={(text) => void attempt(`This is no value that ${name} can have`, () => set(JSON.parse(text)), { label: 'Keep it as a text', run: () => set(text) })} />}
            {isOwn && <Button small flat icon="close" title={name in inherited ? `Go back to the prefab’s ${name}` : `Take ${name} out`} onClick={() => set(undefined)} />}
          </Row>
        );
      })}
    </Section>
  );
}

const addValue = (id: string, names: readonly string[]): readonly { readonly label: string; readonly run: () => void }[] =>
  ([['Add a text…', ''], ['Add a number…', 0], ['Add a yes or no…', false]] as const).map(([label, first]) => ({
    label,
    run: () => void askName('Add a value', 'Name in scripts', '', 'Add', (name) => (name.trim() === '' ? 'It needs a name' : names.includes(name.trim()) ? `There is a ${name.trim()} already` : null))
      .then((name) => { if (name !== null) editDef(id, `Add ${name}`, (each) => ({ ...each, properties: { ...each.properties, [name]: first } })); }),
  }));

function unpack(node: EditNode): void {
  const { prefab: _prefab, ...inherited } = inheritedDef(node) as NodeDef;
  const { prefab: _own, ...own } = node.def;
  const { children = [], ...def } = { ...inherited, ...own };
  editDef(node.id, 'Unpack prefab', () => def as NodeDef);
  children.forEach((child) => addNode(child, node.id));
  select([node.id]);
}

function SceneSettings() {
  const { name, ambient, kind } = scene.value!;
  const change = (label: string, next: object, key: string | null = null): void => { const doc = sceneDoc.peek()!; project.peek()!.history.change(doc, label, { ...doc.value.peek(), ...next }, key); };
  return (
    <div class="scroll">
      <Row label="Name"><TextField label="Name of the scene" value={name} onChange={(value) => change('Rename scene', { name: value.trim() || name })} /></Row>
      {kind === 'scene' && (
        <Row label="Lighting">
          <Check value={ambient !== null} onChange={(value) => change('Change lighting', { ambient: value ? '#404860' : null })} title="Without it, everything has its full brightness, and lights do nothing">{ambient === null ? 'Off' : ''}</Check>
          {ambient !== null && <ColorField label="Light everywhere" value={ambient} onChange={(value, dragging) => change('Change lighting', { ambient: value }, dragging ? 'ambient' : null)} />}
        </Row>
      )}
      <div class="row mut" style="padding-top: 10px">Select a node to see its settings.</div>
    </div>
  );
}

function Place({ node: { id, def }, inherited, hasBody }: { node: EditNode; inherited: Partial<NodeDef>; hasBody: boolean }) {
  const [x, y] = def.position ?? inherited.position ?? [0, 0];
  const move = (index: number) => (value: number | null, dragging: boolean): void => setKey(id, 'position', index === 0 ? [value ?? 0, y] : [x, value ?? 0], dragging ? 'position' : null);
  void stage.drawn.value;
  const follows = (stage.view.value?.progressAt(id, 0, 0) ?? null) !== null;
  return (
    <>
      {follows ? <Row label="Position"><span class="mut">on its path</span></Row> : <Row label="Position" changed={def.position !== undefined} onReset={() => setKey(id, 'position', undefined)} mark={<KeyMark id={id} property="position" />}><NumberField label="Position X" unit="m" value={x} onChange={move(0)} /><NumberField label="Position Y (down)" unit="m" value={y} onChange={move(1)} /></Row>}
      <Turn node={{ id, def }} inherited={inherited} hasBody={hasBody} />
    </>
  );
}

/** What elements have in place of `Place`. */
function ElementPlace({ node, inherited }: { node: EditNode; inherited: Partial<NodeDef> }) {
  const { id, def } = node;
  const { anchor } = ELEMENT_PLACE;
  const field = (key: 'x' | 'y' | 'width' | 'height', first?: number) => (
    <NumberField label={ELEMENT_PLACE[key].label} unit="px" step={1} min={first === undefined ? 0 : undefined} placeholder="auto" value={def[key] ?? inherited[key] ?? first} changed={def[key] !== undefined} onChange={(value, dragging) => setKey(id, key, value === null || (value === first && inherited[key] === undefined) ? undefined : value, dragging ? key : null)} />
  );
  const reset = (...keys: readonly string[]): void => editDef(id, 'Reset', (each) => keys.reduce((all, key) => withKey(all, key, undefined), each));
  return (
    <>
      <FieldRow field={anchor} value={def.anchor} first={inherited.anchor ?? anchor.default} onChange={(value) => setKey(id, 'anchor', value)} />
      <Row label="Position" title="From the anchor, to the right and down" changed={def.x !== undefined || def.y !== undefined} onReset={() => reset('x', 'y')} mark={<><KeyMark id={id} property="x" /><KeyMark id={id} property="y" /></>}>{field('x', 0)}{field('y', 0)}</Row>
      <Row label="Size" title="If it is empty, as large as what is in it" changed={def.width !== undefined || def.height !== undefined} onReset={() => reset('width', 'height')} mark={<><KeyMark id={id} property="width" /><KeyMark id={id} property="height" /></>}>{field('width')}{field('height')}</Row>
      <Turn node={node} inherited={inherited} hasBody={false} />
    </>
  );
}

function Turn({ node: { id, def }, inherited, hasBody }: { node: Pick<EditNode, 'id' | 'def'>; inherited: Partial<NodeDef>; hasBody: boolean }) {
  const [sx, sy] = def.scale ?? inherited.scale ?? [1, 1];
  const angle = def.rotation ?? inherited.rotation ?? 0;
  const skew = def.skew ?? inherited.skew ?? 0;
  const scale = (index: number) => (value: number | null, dragging: boolean): void => setKey(id, 'scale', index === 0 ? [value ?? 1, sy] : [sx, value ?? 1], dragging ? 'scale' : null);
  return (
    <>
      <Row label="Rotation" changed={def.rotation !== undefined} onReset={() => setKey(id, 'rotation', undefined)} mark={<KeyMark id={id} property="rotation" />}><NumberField label="Rotation" unit="°" step={1} value={toShown(angle, '°')} onChange={(value, dragging) => setKey(id, 'rotation', value === null || value === 0 ? undefined : round((value * Math.PI) / 180, 6), dragging ? 'rotation' : null)} /></Row>
      {hasBody
        ? def.scale !== undefined && <div class="note bad">Nodes with a body can’t have a scale. <a onClick={() => setKey(id, 'scale', undefined)}>Take it out</a></div>
        : <Row label="Scale" changed={def.scale !== undefined} onReset={() => setKey(id, 'scale', undefined)} mark={<KeyMark id={id} property="scale" />}><NumberField label="Scale X" value={sx} step={0.05} onChange={scale(0)} /><NumberField label="Scale Y" value={sy} step={0.05} onChange={scale(1)} /></Row>}
      {hasBody
        ? def.skew !== undefined && <div class="note bad">Nodes with a body can’t have a skew. <a onClick={() => setKey(id, 'skew', undefined)}>Take it out</a></div>
        : <Row label="Skew" title="Leans it over. In the scene, Alt+drag a side with the Scale tool" changed={def.skew !== undefined} onReset={() => setKey(id, 'skew', undefined)} mark={<KeyMark id={id} property="skew" />}><NumberField label="Skew" unit="°" step={1} min={-89} max={89} value={toShown(skew, '°')} onChange={(value, dragging) => setKey(id, 'skew', value === null || value === 0 ? undefined : round((value * Math.PI) / 180, 6), dragging ? 'skew' : null)} /></Row>}
    </>
  );
}

// Parts

export function Section({ name, title, icon, children, onMenu, problem }: { name: string; title: string; icon?: IconName; children?: preact.ComponentChildren; onMenu?: (button: Element) => void; problem?: Trouble | undefined }) {
  const isFolded = folded.value.has(name);
  return (
    <>
      <div class="section" data-section={name}>
        <button type="button" class="caret" aria-expanded={!isFolded} aria-label={title} onClick={() => { const next = new Set(folded.value); if (!next.delete(name)) next.add(name); folded.value = next; }}><Icon name={isFolded ? 'fold' : 'unfold'} /></button>
        {icon && <Icon name={icon} />}<span class="grow">{title}</span>
        {onMenu && <Button small flat icon="more" title={`More about ${title}`} onClick={(event) => onMenu(event.currentTarget)} />}
      </div>
      {!isFolded && <>{problem !== undefined && <Told {...problem} />}{children}</>}
    </>
  );
}

/** What is wrong with something of the selected node. */
const Told = (problem: Trouble) => <div class="note bad"><Problem {...problem} here={active.value?.def.name ?? ''} /></div>;

/** What the engine says about one setting or component of a node. */
function troubleOf(id: string, part: string): Trouble | undefined {
  const error = stage.view.value?.problems.get(id)?.get(part);
  return error && { message: error.message, error, about: { node: { file: scenePath.value!, id, part } } };
}

let copied: { readonly name: PartName; readonly value: unknown } | null = null;

function Part({ node, name, inherited }: { node: EditNode; name: PartName; inherited: Partial<NodeDef> }) {
  void stage.drawn.value;
  const { id, def } = node;
  const { label, icon, fields } = PARTS[name];
  const own = (def[name] ?? {}) as Readonly<Record<string, unknown>>;
  const from = (inherited[name] ?? {}) as Readonly<Record<string, unknown>>;
  const whole = { ...from, ...own };
  const sheet = name === 'animator' ? ((whole.source as string | undefined) ?? def.sprite?.texture ?? inherited.sprite?.texture) : name === 'camera' ? undefined : name === 'audio' ? (whole.clip as string | undefined) : (whole.texture as string | undefined);
  const problem = troubleOf(id, name);
  const set = (key: string, value: unknown, drag: string | null): void => {
    // What a mesh is made from and the mesh change together.
    if (name === 'navmesh') setMesh(id, `Change ${key}`, (mesh) => withKey(mesh, key as keyof typeof mesh, value as undefined), drag);
    else setPartKey(id, name, key, value, drag);
  };
  // A baked mesh fits only the settings that it was made with.
  const shown = name === 'navmesh' && def.navmesh === undefined ? [] : fields;
  return (
    <Section name={name} title={label} icon={icon} problem={problem} onMenu={(button) => openMenu(button, [
      { label: 'Copy', icon: 'copy', run: () => { copied = { name, value: whole }; } },
      { label: 'Paste', icon: 'paste', disabled: copied?.name !== name, run: () => editDef(id, `Paste ${label}`, (each) => ({ ...each, [name]: copied!.value })) },
      { label: 'Reset', icon: 'reset', run: () => editDef(id, `Reset ${label}`, (each) => ({ ...each, [name]: PARTS[name].create(own[fields.find(({ kind }) => kind === 'file')?.key ?? ''] as string | undefined) })) },
      null,
      { label: from === inherited[name] ? 'Go back to the prefab' : 'Remove', icon: 'delete', danger: true, disabled: def[name] === undefined, run: () => editDef(id, `Remove ${label}`, (each) => withKey(each, name, undefined)) },
    ])}>
      {shown.filter(({ when }) => when?.(whole) ?? true).map((field) => (
        <FieldRow key={field.key} field={field} value={own[field.key]} first={from[field.key] ?? field.default} sheet={sheet} onChange={(value, key) => set(field.key, value, key && `${name}.${key}`)} mark={<KeyMark id={id} property={`${name}.${field.key}`} />} />
      ))}
      {name === 'camera' && <CameraTexture node={node} texture={whole.texture as CameraTextureDef | undefined} isOwn={own.texture !== undefined} />}
      {name === 'body' && <Shapes node={node} body={whole as unknown as NonNullable<NodeDef['body']>} />}
      {name === 'tilemap' && <MapTools node={node} />}
      {name === 'path' && def.path !== undefined && <PathTools id={id} path={def.path} />}
      {name === 'navmesh' && <MeshTools node={node} />}
      {name === 'follower' && problem === undefined && stage.view.value?.progressAt(id, 0, 0) === null && whole.active !== false && <NoPath id={id} />}
      {name === 'timeline' && <TimelineTools id={id} timeline={whole as NonNullable<NodeDef['timeline']>} isOwn={def.timeline !== undefined} prefab={def.prefab} />}
      {name === 'light' && whole.shadows === true && <NoShade id={id} />}
      {name === 'occluder' && <ShadeOf id={id} />}
    </Section>
  );
}

/** The settings of an element that fit its kind. */
function ElementPart({ node, type, inherited }: { node: EditNode; type: UiType; inherited: Partial<NodeDef> }) {
  void stage.drawn.value;
  const { id, def } = node;
  const { label, icon, fields } = ELEMENTS[type];
  const whole = { ...inherited, ...def } as Readonly<Record<string, unknown>>;
  const [own, from] = [def, inherited] as unknown as readonly Readonly<Record<string, unknown>>[];
  const problem = fields.map(({ key }) => troubleOf(id, key)).find((each) => each !== undefined);
  /** What another kind has no use for goes. */
  const become = (next: UiType): void => editDef(id, `Make it a ${ELEMENTS[next].label}`, (each) => {
    const kept = UI_SETTINGS.filter((key) => !hasSetting(next, key)).reduce((all, key) => withKey(all, key, undefined), each);
    return { ...kept, type: next };
  });
  return (
    <Section name="element" title={label} icon={icon} problem={problem} onMenu={(button) => openMenu(button, [
      { label: 'Make it another kind…', icon: 'ui-panel', disabled: def.type === undefined, run: () => pick(`Make ${def.name} another kind`, ELEMENT_ORDER.filter((each) => each !== type).map((each) => ({ label: ELEMENTS[each].label, icon: ELEMENTS[each].icon, about: ELEMENTS[each].about, run: () => become(each) }))) },
      { label: 'Reset', icon: 'reset', run: () => editDef(id, `Reset ${label}`, (each) => fields.reduce((all, { key }) => withKey(all, key, undefined), each)) },
    ])}>
      {fields.filter(({ when }) => when?.(whole) ?? true).map((field) => (
        <FieldRow key={field.key} field={field} value={own![field.key]} first={from![field.key] ?? field.default} onChange={(value, key) => setKey(id, field.key, value, key)} mark={<KeyMark id={id} property={field.key} />} />
      ))}
    </Section>
  );
}

function TimelineTools({ id, timeline, isOwn, prefab }: { id: string; timeline: NonNullable<NodeDef['timeline']>; isOwn: boolean; prefab: string | undefined }) {
  const names = Object.keys(timeline.animations ?? {});
  const open = (name: string): void => { select([id]); openTimeline(); showAnimation(name); };
  return (
    <>
      <Row label="Starts with"><Select label="Starts with" value={timeline.autoplay ?? ''} options={[{ value: '', label: 'none' }, ...names]} onChange={(name) => setPartKey(id, 'timeline', 'autoplay', name === '' ? undefined : name)} /></Row>
      <Row label="Fade" title="How long one animation takes to go over to the next, such as from walking to standing"><NumberField label="Fade" unit="s" step={0.05} min={0} value={timeline.fade ?? 0} onChange={(value, dragging) => setPartKey(id, 'timeline', 'fade', value === null || value === 0 ? undefined : value, dragging ? 'timeline.fade' : null)} /></Row>
      {isOwn
        ? <div class="row" style="flex-wrap: wrap">{names.map((name) => <button key={name} type="button" class={`chip ${animation.value === animations.value[name] && animationName.value === name ? 'on' : ''}`} onClick={() => open(name)}>{name}</button>)}<Button small icon="timeline" onClick={openTimeline}>Open the timeline</Button></div>
        : prefab !== undefined && <div class="note">Its animations are in the prefab. <a onClick={() => openFile(prefab)}>Open it</a></div>}
    </>
  );
}

const KINDS: Readonly<Record<Shape['kind'], string>> = { box: 'Box', circle: 'Circle', capsule: 'Capsule', polygon: 'Polygon', chain: 'Chain' };
export const KIND_LIST = Object.entries(KINDS) as readonly (readonly [Shape['kind'], string])[];

export function Shapes({ node: { id, def }, body }: { node: EditNode; body: NonNullable<NodeDef['body']> }) {
  const shapes = body.shapes ?? [];
  const index = Math.min(shapeIndex.value, shapes.length - 1);
  const shape = shapes[index];
  const set = (next: readonly Shape[], label: string): void => editDef(id, label, (each) => ({ ...each, body: { ...each.body, shapes: next } as NonNullable<NodeDef['body']> }));
  const isLine = shape?.kind === 'polygon' || shape?.kind === 'chain';
  const change = (kind: string, label: string): void => {
    const next = refit(shapes, index, kind, id);
    set(next, label);
    // Others before it can have gone.
    shapeIndex.value = Math.max(next.findIndex((each) => !shapes.includes(each)), 0);
  };
  return (
    <>
      <div class="row" style="flex-wrap: wrap; padding-top: 4px; padding-bottom: 4px">
        {shapes.map((each, at) => <button key={at} type="button" class={`chip ${at === index ? 'on' : ''}`} onClick={() => { shapeIndex.value = at; tool.value = 'collider'; stage.draw(); }}><Icon name={`shape-${each.kind}`} />{KINDS[each.kind]}</button>)}
        <Button small flat icon="add" title="Add a shape" onClick={(event) => openMenu(event.currentTarget, KIND_LIST.map(([kind, label]) => ({ label, icon: `shape-${kind}`, run: () => { set([...shapes, ...shapesFor(kind, id)], `Add ${label}`); shapeIndex.value = shapes.length; tool.value = 'collider'; } })))}>Shape</Button>
      </div>
      {shape && (
        <>
          <Row label="Shape">
            <Select label="Shape" value={shape.kind} options={KIND_LIST.map(([value, label]) => ({ value, label }))} onChange={(kind) => change(kind, 'Change shape')} />
            <Button small flat title={isLine ? 'Follows the outline of the picture or the tiles. Others with the same settings go' : 'As large as the picture'} onClick={() => change(shape.kind, 'Fit to picture')}>Fit</Button>
            {shapes.length > 1 && <Button small flat icon="close" title="Take the shape out" onClick={() => { set(shapes.toSpliced(index, 1), 'Remove shape'); shapeIndex.value = 0; }} />}
          </Row>
          {def.body !== undefined && SHAPE_FIELDS[shape.kind]!.map((field) => (
            <FieldRow key={field.key} field={field} value={(shape as unknown as Record<string, unknown>)[field.key]} onChange={(value, key) => editShape(id, index, (each) => withKey(each, field.key, value), key && `shape.${key}`)} />
          ))}
          {shape.kind === 'polygon' && crossingOf(shape.points) !== null && <div class="note">Its line crosses itself. The game can’t use it like this. <a onClick={() => editShape(id, index, (each) => (each.kind === 'polygon' ? { ...each, points: untangled(each.points) } : each))}>Untangle it</a></div>}
          {isLine && <div class="row mut">Double-click on its line for a new corner, or on a corner to take it out.</div>}
        </>
      )}
      {def.tilemap !== undefined && (
        <div class="row mut">{stage.view.value?.hasSolidTiles(id) ? 'Its solid tiles belong to the body too, without a shape here.' : 'Tiles can be solid without a shape: choose them in the tile palette and tick Solid.'}</div>
      )}
    </>
  );
}

function PathTools({ id, path }: { id: string; path: NonNullable<NodeDef['path']> }) {
  const count = path.points.length;
  const index = Math.min(pointIndex.value, count - 1);
  const { at: [x, y] } = knotOf(path.points[index]!);
  const smooth = isSmooth(path.points[index]!);
  const move = (place: readonly [number, number], dragging: boolean): void => setKnot(id, index, (knot) => ({ ...knot, at: place }), dragging ? 'path' : null);
  return (
    <>
      <Row label="Length"><span class="mono">{Number(curveOf(path).length.toFixed(2))} m</span><span class="grow" /><Button small icon="path" on={tool.value === 'path'} title="Draw in the scene (P)" onClick={() => { tool.value = tool.value === 'path' ? 'select' : 'path'; }}>Draw</Button></Row>
      <Row label={`Point ${index + 1} of ${count}`}>
        <Button small flat icon="previous" title="The one before" disabled={count === 1} onClick={() => { pointIndex.value = (index - 1 + count) % count; }} />
        <Button small flat icon="next" title="The next one" disabled={count === 1} onClick={() => { pointIndex.value = (index + 1) % count; }} />
        <Button small on={smooth} title="Round, or a corner. Alt+drag a point to bend it by hand" onClick={() => setSmooth(id, path, index, !smooth)}>Round</Button>
        <Button small flat icon="close" title="Take the point out (Delete)" disabled={count === 1} onClick={() => { tool.value = 'path'; removePoint(); }} />
      </Row>
      <Row label="Place"><NumberField label="Point X" unit="m" value={x} onChange={(value, dragging) => move([value ?? 0, y], dragging)} /><NumberField label="Point Y" unit="m" value={y} onChange={(value, dragging) => move([x, value ?? 0], dragging)} /></Row>
    </>
  );
}

function NoPath({ id }: { id: string }) {
  const paths = [...walk(scene.value!.nodes)].map(({ node }) => node).filter((node) => node.def.path !== undefined || inheritedDef(node).path !== undefined);
  const follow = ({ def }: EditNode): void => setPartKey(id, 'follower', 'path', def.name);
  const [first] = paths;
  return (
    <div class="note">It has no path yet.{' '}
      {first === undefined ? <a onClick={() => editNodes('Add a path', (nodes) => { const path = fromDef({ name: freeName('Path', childNames(nodes, null)), path: PARTS.path.create() as NonNullable<NodeDef['path']>, position: findNode(nodes, id)!.def.position ?? [0, 0] }); return changeNode(insertNodes(nodes, scene.peek()!.kind === 'prefab' ? nodes[0]!.id : null, Infinity, [path]), id, (each) => ({ ...each, def: { ...each.def, follower: { ...each.def.follower, path: path.def.name } } })); })}>Add one</a>
        : paths.length === 1 ? <a onClick={() => follow(first)}>Follow {first.def.name}</a>
          : <a onClick={() => pick('Path to follow', paths.map((each) => ({ label: each.def.name, about: pathOf(scene.peek()!.nodes, each.id), icon: typeOf(each.def).icon, run: () => follow(each) })))}>Choose one</a>}
    </div>
  );
}

function MeshTools({ node }: { node: EditNode }) {
  const { navmesh, prefab } = node.def;
  if (navmesh === undefined) return <div class="note">It is made in the prefab. <a onClick={() => openFile(prefab!)}>Open it</a></div>;
  const count = navmesh.baked?.polygons.length;
  const isStale = stage.view.value?.isMeshStale(node.id) ?? false;
  const bake = (): void => void bakeMeshes([node]);
  const makeRoom = (): void => {
    const clearance = clearanceThatFits(node.id, navmesh);
    if (clearance !== null) return setMesh(node.id, 'Change clearance', (mesh) => ({ ...mesh, clearance }));
    toast('info', 'Walls fill all of the area', 'No clearance helps there.', { label: 'Take all that the camera shows', run: () => setMesh(node.id, 'Change area', (mesh) => ({ ...mesh, area: newMesh(node.id).area })) });
  };
  return (
    <>
      <Row label="Mesh"><span class="mono">{count === undefined ? 'not baked' : count === 1 ? '1 polygon' : `${count} polygons`}</span><span class="grow" /><Button small icon="navmesh" on={isStale} title="Makes the mesh again from the walls that are there now" onClick={bake}>Bake</Button></Row>
      {isStale && <div class="note">Walls have changed since it was baked. <a onClick={bake}>Bake it again</a></div>}
      {count === undefined && <div class="note">The game makes it when it is first needed. Baked here, it is there from the start.</div>}
      {count === 0 && <div class="note">There is no room to walk. <a onClick={makeRoom}>Take a clearance that fits</a></div>}
      <div class="row mut">Drag the corners and sides of its area in the scene. Double-click on the line for a new corner, or on a corner to take it out.</div>
    </>
  );
}

function MapTools({ node: { id, def } }: { node: EditNode }) {
  if (def.tilemap?.map === undefined) {
    return <div class="row"><Button style="width: 100%" onClick={() => chooseFile('Image with the tiles', ['texture'], (image) => { const perMeter = project.peek()!.settings.value.peek().world?.pixelsPerMeter ?? 32; const least = Math.min(perMeter, stage.view.peek()?.imageSize(image)?.height ?? perMeter); void createMap(id, def.name, image, [least, least]).then(() => { tool.value = 'paint'; }); })}>New map from an image…</Button></div>;
  }
  return <div class="row"><Button small icon="paint" on={tool.value === 'paint'} onClick={() => { tool.value = 'paint'; }}>Paint tiles</Button>{openMap.value?.foreign && <span class="mut">Made with Tiled</span>}</div>;
}

/** Tiles stay where they are. Those that are solid need no shapes. */
const newBody = (id: string, { tilemap }: NodeDef): NonNullable<NodeDef['body']> =>
  tilemap === undefined ? { shapes: shapesFor('box', id) } : { type: 'static', shapes: stage.view.peek()?.hasSolidTiles(id) ? [] : shapesFor('polygon', id) };

export function pickPart(node: EditNode): void {
  const has = new Set(partsOf(node.def));
  const { id } = node;
  // An element is on the screen, and all parts but this one are for the world.
  const offered = elementOf(node) === null ? PART_ORDER : (['timeline'] as const);
  const add = (name: PartName): void => {
    const { create, needs, label } = PARTS[name];
    const put = (file?: string): void => {
      editDef(id, `Add ${label}`, (def) => {
        const next = { ...def, [name]: name === 'body' ? newBody(id, def) : name === 'navmesh' ? newMesh(id) : create(file) } as NodeDef;
        // Bodies can't be scaled, so the picture gets the size that it has now.
        if (name !== 'body') return next;
        const box = stage.boxOf(id);
        const { scale: _scale, skew: _skew, ...rest } = next;
        return def.scale === undefined || def.sprite === undefined || box === null ? rest : { ...rest, sprite: { ...def.sprite, size: [round(box.rect.width * def.scale[0]), round(box.rect.height * def.scale[1])] } };
      });
      if (name === 'timeline') openTimeline();
      if (name === 'navmesh') tool.value = 'select';
      if (name === 'path') { pointIndex.value = 1; tool.value = 'path'; }
      if (name === 'body') { shapeIndex.value = 0; if (view.colliders.peek()) stage.draw(); }
    };
    if (needs === undefined) put();
    else chooseFile(`${label}: choose a file`, needs, put);
  };
  const scripts = project.peek()!.filesOfKind('script');
  const choices: Choice[] = [
    ...offered.filter((name) => !has.has(name) && !(name === 'mover' && has.has('body')) && !(name === 'body' && has.has('mover'))).map((name) => ({ label: PARTS[name].label, icon: PARTS[name].icon, about: PARTS[name].about, group: PARTS[name].group, run: () => add(name) })),
    ...(node.def.properties === undefined ? addValue(id, []).map(({ label, run }) => ({ label: label.replace('Add a ', 'Value: ').replace('…', ''), about: 'For scripts, as this.properties.name', icon: 'general' as const, group: 'Logic', run })) : []),
    { label: 'New script…', icon: 'add', about: 'Makes a file and gives it to the node', group: 'Scripts', run: () => void newScript(true) },
    ...scripts.map((path) => ({ label: nameOf(path), icon: iconOfFile(path), about: path, group: 'Scripts', run: () => editDef(id, 'Attach script', (def) => ({ ...def, script: { file: path } })) })),
  ];
  const groups = ['Drawing', 'Physics', 'Logic', 'Sound', 'Scripts'];
  pick(`Add to ${node.def.name}`, choices.toSorted((a, b) => groups.indexOf(a.group!) - groups.indexOf(b.group!)));
}

// The script and what it exposes

function OtherBase({ file, base, type }: { file: string; base: string; type: string }) {
  const change = changeBase(project.value!, file, base, type);
  return (
    <div class="note bad">This node is a {type}, and the script is for a {base}. Its class has to say “extends {type}”.
      <Ways ways={[change ?? { label: `Open ${nameOf(file)}`, run: () => openFile(file) }]} /></div>
  );
}

function ScriptPart({ node: { id, def }, script, element }: { node: EditNode; script: NodeDef['script']; element: UiType | null }) {
  const [fields, setFields] = useState<readonly ExposedField[] | null>(null);
  const [base, setBase] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const file = script?.file;
  const builds = buildCount.value;
  useEffect(() => {
    if (file === undefined || !project.peek()!.has(file)) return;
    let isOver = false;
    exposedOf(file).then((list) => {
      if (isOver) return;
      setFields(list);
      setError(null);
      withDocs(file, list).then((next) => { if (!isOver) setFields(next); }).catch(console.warn);
    }, (reason: unknown) => { if (!isOver) setError(reason); });
    baseOf(file).then((name) => { if (!isOver) setBase(name); }, () => { if (!isOver) setBase(null); });
    return () => { isOver = true; };
  }, [file, builds, problems.value]);
  const type = element ?? 'Node2D';
  if (script === undefined || file === undefined) return null;
  const props = script.props ?? {};
  const setProp = (name: string, value: unknown, key: string | null): void => editDef(id, `Change ${name}`, (each) => {
    const next = withKey(each.script?.props ?? props, name, value);
    return { ...each, script: Object.keys(next).length === 0 ? { file } : { file, props: next } };
  }, key && `props.${key}`);
  const unknown = fields === null ? [] : Object.keys(props).filter((name) => !fields.some((field) => field.name === name));
  const groups = [...new Set((fields ?? []).map(({ options }) => options.group))];
  return (
    <Section name="script" title="Script" icon="node-script" problem={error === null ? undefined : troublesOf(error)[0]} onMenu={(button) => openMenu(button, [
      { label: 'Edit', icon: 'pen', run: () => openFile(file) },
      { label: 'Choose another…', icon: 'search', run: () => chooseFile('Script', ['script'], (path) => editDef(id, 'Change script', (each) => ({ ...each, script: { ...each.script, file: path } }))) },
      { label: 'Go back to the first values', icon: 'reset', disabled: Object.keys(props).length === 0, run: () => editDef(id, 'Reset script', (each) => ({ ...each, script: { file } })) },
      null, { label: 'Remove', icon: 'delete', danger: true, disabled: def.script === undefined, run: () => editDef(id, 'Remove script', (each) => withKey(each, 'script', undefined)) },
    ])}>
      <Row label="File"><FileField label="Script" kinds={['script']} value={file} onChange={(path) => editDef(id, 'Change script', (each) => withKey(each, 'script', path === undefined ? undefined : { file: path }))} /></Row>
      {base !== null && base !== type && <OtherBase file={file} base={base} type={type} />}
      {groups.map((group) => (
        <div key={group ?? ''}>
          {group !== undefined && <div class="row mut" style="font-weight: 600">{group}</div>}
          {fields!.filter(({ options }) => options.group === group).map(({ name, options, first, read, write }) => (
            <FieldRow key={name} field={fieldOf(name, options, first)} value={read(props[name])} first={first} sheet={def.sprite?.texture} onChange={(value, key) => setProp(name, isEqual(value, first) ? undefined : write(value), key)} />
          ))}
        </div>
      ))}
      {fields?.length === 0 && error === null && <div class="row mut">Fields with @expose show up here.</div>}
      {unknown.map((name) => <div key={name} class="note">The script has no exposed field “{name}” any more. <a onClick={() => setProp(name, undefined, null)}>Take it out</a></div>)}
    </Section>
  );
}

