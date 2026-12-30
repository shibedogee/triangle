/** One setting of a node or a script, with the field that fits its kind. */
import type { ComponentChildren } from 'preact';
import { isLiveTexture, kindOf, liveTextureName, type SheetFile, type SliceDef } from 'triangle/files';
import type { FieldOptions } from 'triangle/editor';
import { openFile } from '../files.ts';
import { type Field, fromShown, toShown, wordsOf } from '../parts.ts';
import { type LiveTexture, liveTexturesOf, pathOfTexture } from '../project/live-textures.ts';
import { isEqual, nearName, pathOf, walk } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { active, openScene, project, scene, scenePath, select } from '../state.ts';
import { Button, Check, ColorField, NumberField, type Option, OrderField, Row, Select, TextField } from '../ui/controls.tsx';
import { Icon, iconOfFile } from '../ui/icon.tsx';
import { pick } from '../ui/overlays.tsx';
import { Thumb } from '../panels/files.tsx';
import { DRAG_FILE } from './viewport.tsx';

/** `undefined` goes back to the engine's own value. The key is the same during a drag. */
export type SetValue = (value: unknown, key: string | null) => void;

/** `live` also offers the textures that cameras draw on. */
export function chooseFile(title: string, kinds: readonly string[], onChoose: (path: string) => void, live = false): void {
  const paths = project.peek()!.filesOfKind(...kinds);
  const cameras = live ? liveTexturesOf(project.peek()!, scenePath.peek()).filter(({ name }, index, all) => all.findIndex((each) => each.name === name) === index) : [];
  pick(title, [
    ...paths.map((path) => ({ label: nameOf(path), icon: iconOfFile(path), about: path, run: () => onChoose(path) })),
    ...cameras.map(({ name, width, height, path }) => ({ label: name, icon: 'camera-texture' as const, about: `What a camera of ${nameOf(path)} sees, ${width} × ${height} px`, key: 'camera', run: () => onChoose(pathOfTexture(name)) })),
  ], paths.length + cameras.length === 0 ? 'The project has no such file yet. Drop one into the file browser.' : undefined);
}

function showCamera({ path, node }: LiveTexture): void {
  if (path !== scenePath.peek()) openScene(path);
  select([node.id]);
}

/** The texture of a camera in place of a file. */
function LiveField({ value, label, onChoose, onRemove }: { value: string; label: string; onChoose: () => void; onRemove: () => void }) {
  const name = liveTextureName(value);
  const camera = liveTexturesOf(project.value!, scenePath.value).find((each) => each.name === name);
  return (
    <>
      <button type="button" class={`field cut ${camera === undefined ? 'bad' : ''}`} style="text-align: left; cursor: pointer; display: flex; align-items: center; gap: 6px" aria-label={label} title={camera === undefined ? `No camera draws on “${name}”` : `What ${camera.node.def.name} sees`} onClick={onChoose}>
        <Icon name="camera-texture" /><span class="cut">{name}</span>
      </button>
      {camera !== undefined && <Button small flat icon="go-to" title="Show its camera" onClick={() => showCamera(camera)} />}
      <Button small flat icon="close" title="Take it out" onClick={onRemove} />
    </>
  );
}

export function FileField({ value, kinds, label, onChange, changed, live = false, whole = false }: { value: string | undefined; kinds: readonly string[]; label: string; onChange: (value: string | undefined) => void; changed?: boolean; live?: boolean; /** Shows the path and not only the name. */ whole?: boolean }) {
  const isMissing = value !== undefined && !project.value!.paths.value.includes(value);
  const choose = (): void => chooseFile(label, kinds, onChange, live);
  return (
    <div class="file-field" onDragOver={(event) => { if (event.dataTransfer?.types.includes(DRAG_FILE)) event.preventDefault(); }}
      onDrop={(event) => { const path = event.dataTransfer?.getData(DRAG_FILE); if (path && kinds.includes(kindOf(path))) { event.preventDefault(); event.stopPropagation(); onChange(path); } }}>
      {live && value !== undefined && isLiveTexture(value) ? <LiveField value={value} label={label} onChoose={choose} onRemove={() => onChange(undefined)} /> : <>
        <button type="button" class={`field cut ${isMissing ? 'bad' : changed ? 'changed' : ''}`} style="text-align: left; cursor: pointer; display: flex; align-items: center; gap: 6px" aria-label={label} title={isMissing ? `There is no file ${value}` : value} onClick={choose}>
          {value !== undefined && !isMissing && !whole && <Thumb path={value} size={16} />}<span class="cut mono">{value === undefined ? <span class="mut">choose…</span> : whole ? value : nameOf(value)}</span>
        </button>
        {value !== undefined && <span class="file-tools">
          {!isMissing && <Button small flat icon="go-to" title="Open the file" onClick={() => openFile(value)} />}
          <Button small flat icon="close" title="Take it out" onClick={() => onChange(undefined)} />
        </span>}
      </>}
    </div>
  );
}

type Edges = NonNullable<SliceDef['edges']>;

const pairOf = (value: unknown): readonly [number, number] | undefined => (typeof value === 'number' ? [value, value] : Array.isArray(value) ? (value as unknown as [number, number]) : undefined);

function Numbers({ value, first, labels, field, onChange }: { value: readonly number[] | undefined; first: readonly number[] | undefined; labels: readonly string[]; field: Field; onChange: SetValue }) {
  const shown = value ?? first;
  return (
    <>
      {labels.map((label, index) => (
        <NumberField key={label} label={`${field.label} ${label}`} value={shown === undefined ? undefined : toShown(shown[index]!, field.unit)} placeholder={label} unit={field.unit} step={field.step} min={field.min} max={field.max}
          onChange={(next, dragging) => {
            if (next === null) return onChange(undefined, null);
            const all = labels.map((_label, at) => (at === index ? fromShown(next, field.unit) : (shown?.[at] ?? fromShown(next, field.unit))));
            onChange(all, dragging ? field.key : null);
          }} />
      ))}
    </>
  );
}

/** A number, or two that something goes between. */
function Ramp({ value, field, onChange }: { value: unknown; field: Field; onChange: SetValue }) {
  const isRange = Array.isArray(value);
  const one = isRange ? (value[0] as number) : (value as number);
  return (
    <>
      <Numbers value={isRange ? (value as number[]) : [one]} first={undefined} labels={isRange ? ['from', 'to'] : ['']} field={field} onChange={(next, key) => onChange(next === undefined ? undefined : isRange ? next : (next as number[])[0], key)} />
      <Button small icon="range" flat on={isRange} title={isRange ? 'One value' : 'From one value to another'} onClick={() => onChange(isRange ? one : [one, one], null)} />
    </>
  );
}

function Colors({ value, field, onChange }: { value: unknown; field: Field; onChange: SetValue }) {
  const colors = value === undefined ? ['#FFFFFF'] : Array.isArray(value) ? (value as string[]) : [value as string];
  const set = (next: readonly string[], key: string | null): void => onChange(next.length === 1 ? next[0] : next, key);
  return (
    <div style="display: flex; flex-wrap: wrap; gap: 4px; align-items: center">
      {colors.map((each, index) => <input key={index} type="color" class="color" aria-label={`${field.label} ${index + 1}`} value={each} title="Alt+click takes it out" onClick={(event) => { if (event.altKey && colors.length > 1) { event.preventDefault(); set(colors.toSpliced(index, 1), null); } }} onInput={(event) => set(colors.with(index, event.currentTarget.value.toUpperCase()), field.key)} />)}
      <Button small flat icon="add" title="Add a color" onClick={() => set([...colors, colors.at(-1)!], null)} />
    </div>
  );
}

/** The categories of colliders that the project uses anywhere. */
export function categories(): string[] {
  const found = new Set(['Default']);
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (typeof value === 'object' && value !== null) {
      for (const [key, each] of Object.entries(value)) {
        if (key === 'category' && typeof each === 'string') found.add(each);
        else if (key === 'collidesWith' && Array.isArray(each)) each.forEach((name) => found.add(name as string));
        else collect(each);
      }
    }
  };
  const open = project.value!;
  for (const path of open.filesOfKind('scene', 'prefab')) {
    try { collect(open.scene(path).value.value.nodes); } catch { /* Shown where the file is opened. */ }
  }
  return [...found];
}

export interface FieldProps {
  readonly field: Field;
  /** What the file says. */
  readonly value: unknown;
  /** What a prefab says, or else the engine. */
  readonly first?: unknown;
  readonly onChange: SetValue;
  /** The image that parts, animations and edges are about, or the sound that has the regions. */
  readonly sheet?: string | undefined;
  /** What stands behind the field, such as the button for a key of the timeline. */
  readonly mark?: ComponentChildren;
}

export const sheetOf = (path: string | undefined): Partial<SheetFile> => {
  const open = project.value!;
  const sheet = path?.replace(/\.[^.]+$/, '.sheet');
  if (sheet === undefined || !open.paths.value.includes(sheet)) return {};
  try { return open.json<SheetFile>(sheet).value.value; } catch { return {}; }
};

export function FieldRow({ field, value, first = field.default, onChange, sheet, mark }: FieldProps) {
  const { kind, label, unit, min, max, step, key } = field;
  const choices = field.named === true ? field.choices!.map((each) => ({ value: each, label: wordsOf(each) })) : field.choices;
  const changed = value !== undefined && field.default !== undefined && !isEqual(value, field.default);
  const shown = value ?? first;
  const row = (children: ComponentChildren, wide = false) => (
    <Row label={wide ? undefined! : label} changed={changed} title={field.tip} onReset={() => onChange(undefined, null)} mark={mark}>{children}</Row>
  );
  const optional = (options: readonly Option[], none: string): Option[] => [{ value: '', label: none }, ...options];
  switch (kind) {
    case 'number':
      return row(<>
        {min !== undefined && max !== undefined && <input type="range" class="grow" aria-label={`${label}, slider`} min={toShown(min, unit)} max={toShown(max, unit)} step={step ?? 0.01} value={(shown as number | undefined) ?? min} onInput={(event) => onChange(event.currentTarget.valueAsNumber, key)} />}
        <span style={min !== undefined && max !== undefined ? 'width: 64px' : 'flex: 1; min-width: 0'}><NumberField label={label} changed={changed} value={shown === undefined ? undefined : toShown(shown as number, unit)} unit={unit} min={min} max={max} digits={field.digits} step={step ?? (unit === '°' ? 1 : 0.1)} placeholder="auto" onChange={(next, dragging) => onChange(next === null ? undefined : fromShown(next, unit), dragging ? key : null)} /></span>
      </>);
    case 'order': return row(<OrderField label={label} changed={changed} value={shown as number | undefined} onChange={(next, dragging) => onChange(next ?? undefined, dragging ? key : null)} />);
    case 'pair': return row(<Numbers value={pairOf(value)} first={pairOf(first)} labels={['X', 'Y']} field={field} onChange={onChange} />);
    case 'rect': {
      const rect = shown as { x: number; y: number; width: number; height: number } | undefined;
      return row(rect === undefined ? <Button small onClick={() => onChange({ x: -10, y: -10, width: 20, height: 20 }, null)}>Set</Button> : (
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 4px; flex: 1">
          {(['x', 'y', 'width', 'height'] as const).map((each) => <NumberField key={each} label={`${label} ${each}`} value={rect[each]} unit={unit} step={step} min={each === 'width' || each === 'height' ? 0.01 : undefined} onChange={(next, dragging) => onChange(next === null ? undefined : { ...rect, [each]: next }, dragging ? key : null)} />)}
        </div>
      ));
    }
    case 'edges': {
      const sides = ['left', 'top', 'right', 'bottom'] as const;
      const listOf = (edges: Edges | undefined): readonly number[] | undefined => edges && sides.map((side) => edges[side]);
      // A part of an image can have its own.
      const frame = active.value?.def.sprite?.frame;
      const own = typeof frame === 'string' ? sheetOf(sheet).slices?.[frame]?.edges : undefined;
      return row(<Numbers value={listOf(shown as Edges | undefined)} first={listOf(own) ?? [0, 0, 0, 0]} labels={sides} field={{ ...field, unit: undefined!, step: 1, min: 0 }}
        onChange={(next, how) => onChange(next === undefined ? undefined : Object.fromEntries(sides.map((side, index) => [side, (next as number[])[index]])), how)} />);
    }
    case 'boolean': return row(<Check value={(shown as boolean | undefined) ?? false} onChange={(next) => onChange(next === field.default && first === field.default ? undefined : next, null)} title={field.tip} />);
    case 'choice': return row(<Select label={label} changed={changed} value={(shown as string | undefined) ?? ''} options={field.default === undefined ? optional(choices!, 'auto') : choices!} onChange={(next) => onChange(next === '' || (next === field.default && first === field.default) ? undefined : next, null)} />);
    case 'loop': return row(<Select label={label} changed={changed} value={String(shown)} options={[{ value: 'true', label: 'Starts over' }, { value: 'pingPong', label: 'Goes back' }, { value: 'false', label: 'Stops' }]} onChange={(next) => onChange(next === 'pingPong' ? next : next === 'true', null)} />);
    case 'color': return row(<ColorField label={label} changed={changed} value={(shown as string | undefined) ?? '#FFFFFF'} onChange={(next, dragging) => onChange(next, dragging ? key : null)} />);
    case 'colors': return row(<Colors value={shown} field={field} onChange={onChange} />);
    case 'ramp': return row(<Ramp value={shown} field={field} onChange={onChange} />);
    case 'text': return row(<TextField label={label} changed={changed} value={(shown as string | undefined) ?? ''} onChange={(next) => onChange(next === '' ? undefined : next, null)} />);
    case 'multiline': return row(<TextField label={label} lines={2} value={(shown as string | undefined) ?? ''} onChange={(next) => onChange(next, null)} />);
    case 'file': {
      const live = field.accept!.includes('texture') && key !== 'normalMap';
      if (field.accept!.includes('color')) {
        const shown = value === undefined ? first : value;
        const isColor = typeof shown === 'string' && shown.startsWith('#');
        return row(<>
          <input type="color" class="color" aria-label={`${label}, color`} value={isColor ? shown : '#000000'} onInput={(event) => onChange(event.currentTarget.value.toUpperCase(), key)} />
          <FileField label={label} kinds={field.accept!} live={live} value={isColor || shown === null ? undefined : (shown as string | undefined)} onChange={(next) => onChange(next, null)} />
          {isColor && <Button small flat icon="close" title="Take it out" onClick={() => onChange(first === undefined ? undefined : null, null)} />}
        </>);
      }
      return row(<FileField label={label} changed={changed} kinds={field.accept!} live={live} value={shown as string | undefined} onChange={(next) => onChange(next, null)} />);
    }
    case 'font': {
      const fonts = project.value!.filesOfKind('font', 'bitmapFont');
      return row(<TextField label={label} list={[...fonts, 'sans-serif', 'serif', 'monospace']} placeholder={project.value!.settings.value.value.text?.font ?? 'sans-serif'} value={(shown as string | undefined) ?? ''} onChange={(next) => onChange(next === '' ? undefined : next, null)} />);
    }
    case 'node': {
      const nodes = scene.value?.nodes ?? [];
      const own = active.value?.id;
      const { part, near } = field;
      const names = !near || own === undefined
        ? [...walk(nodes)].map(({ node }) => pathOf(nodes, node.id))
        : [...walk(nodes)].filter(({ node }) => (part === undefined || node.def[part] !== undefined) && node.id !== own).map(({ node }) => nearName(nodes, own, node.id));
      return row(<TextField label={label} list={names} placeholder={part === undefined ? 'none' : 'the one above'} value={(shown as string | undefined) ?? ''} onChange={(next) => onChange(next === '' ? undefined : next, null)} />);
    }
    case 'layer': return row(<Select label={label} value={(shown as string | undefined) ?? ''} options={optional((project.value!.settings.value.value.layers ?? []).map(({ name }) => name), 'as the parent')} onChange={(next) => onChange(next === '' ? undefined : next, null)} />);
    case 'layers': {
      const known = (project.value!.settings.value.value.layers ?? []).map(({ name }) => name);
      const chosen = shown as readonly string[] | undefined;
      if (known.length === 0 && chosen === undefined) return row(<span class="mut">all, as the project has no layers</span>);
      return row(<div style="display: flex; flex-wrap: wrap; gap: 4px">
        <button type="button" class={`chip ${chosen === undefined ? 'on' : ''}`} onClick={() => onChange(chosen === undefined ? known : undefined, null)}>all</button>
        {known.map((name) => <button key={name} type="button" class={`chip ${chosen?.includes(name) ? 'on' : ''}`} onClick={() => onChange(chosen?.includes(name) ? chosen.filter((each) => each !== name) : known.filter((each) => each === name || chosen?.includes(each)), null)}>{name}</button>)}
      </div>);
    }
    case 'bus': return row(<Select label={label} value={(shown as string | undefined) ?? ''} options={optional([...new Set(['Music', 'SFX', ...Object.keys(project.value!.settings.value.value.audio?.buses ?? {})])], 'as the clip')} onChange={(next) => onChange(next === '' ? undefined : next, null)} />);
    case 'region': {
      const known = Object.keys(project.value!.settings.value.value.audio?.clips?.[sheet ?? '']?.regions ?? {});
      const name = shown as string | undefined;
      return row(<Select label={label} value={name ?? ''} options={[...optional(known, 'all of it'), ...(name === undefined || known.includes(name) ? [] : [{ value: name, label: `${name} (not there)` }])]} onChange={(next) => onChange(next === '' ? undefined : next, null)} />);
    }
    case 'animation': return row(<Select label={label} value={(shown as string | undefined) ?? ''} options={optional(Object.keys(sheetOf(sheet).animations ?? {}), 'none')} onChange={(next) => onChange(next === '' ? undefined : next, null)} />);
    case 'slice': {
      const slices = Object.keys(sheetOf(sheet).slices ?? {});
      if (typeof shown === 'object' && shown !== null) return row(<><span class="mono mut grow">rectangle</span><Button small onClick={() => onChange(undefined, null)}>All of it</Button></>);
      return row(<TextField label={label} list={slices} placeholder="all of it" value={shown === undefined ? '' : String(shown)} onChange={(next) => onChange(next === '' ? undefined : /^\d+$/.test(next) ? Number(next) : next, null)} />);
    }
    case 'category': return row(<TextField label={label} list={categories()} changed={changed} value={(shown as string | undefined) ?? 'Default'} onChange={(next) => onChange(next === '' || next === 'Default' ? undefined : next, null)} />);
    case 'categories': {
      const all = categories();
      const chosen = shown as readonly string[] | undefined;
      return row(<div style="display: flex; flex-wrap: wrap; gap: 4px">
        <button type="button" class={`chip ${chosen === undefined ? 'on' : ''}`} onClick={() => onChange(chosen === undefined ? all : undefined, null)}>all</button>
        {chosen !== undefined && all.map((name) => <button key={name} type="button" class={`chip ${chosen.includes(name) ? 'on' : ''}`} onClick={() => onChange(chosen.includes(name) ? chosen.filter((each) => each !== name) : [...chosen, name], null)}>{name}</button>)}
      </div>);
    }
  }
}

/** The field for something that a script exposes. */
export function fieldOf(name: string, options: FieldOptions, first: unknown): Field {
  const label = options.label ?? name;
  const shared = {
    key: name, label, default: first, ...(options.tooltip && { tip: options.tooltip }), ...(options.unit && { unit: options.unit }), ...(options.min !== undefined && { min: options.min }), ...(options.max !== undefined && { max: options.max }), ...(options.step !== undefined && { step: options.step }),
  };
  const files: Record<string, readonly string[]> = { prefab: ['prefab'], scene: ['scene'], texture: ['texture'], sound: ['sound'], shader: ['shader'] };
  if (options.choices) return { ...shared, kind: 'choice', choices: options.choices.map(String) };
  if (options.type !== undefined) {
    if (files[options.type]) return { ...shared, kind: 'file', accept: files[options.type]! };
    if (options.type === 'angle') return { ...shared, kind: 'number', unit: '°', step: options.step ?? 1 };
    if (options.type === 'point') return { ...shared, kind: 'pair' };
    if (options.type === 'animation') return { ...shared, kind: 'animation' };
    // The engine looks for the node from this one on. A script that gets the name mostly has the scene look for it.
    if (options.type === 'node') return { ...shared, kind: 'node', near: typeof first !== 'string' && options.byName !== true };
    return { ...shared, kind: options.type as 'font' | 'color' | 'multiline' };
  }
  if (typeof first === 'boolean') return { ...shared, kind: 'boolean' };
  if (typeof first === 'number') return { ...shared, kind: 'number', step: options.step ?? (Number.isInteger(first) && Math.abs(first) >= 10 ? 1 : 0.1) };
  if (Array.isArray(first) && first.length === 2 && first.every((each) => typeof each === 'number')) return { ...shared, kind: 'pair' };
  if (typeof first === 'string') {
    if (/^#[0-9a-f]{6}$/i.test(first)) return { ...shared, kind: 'color' };
    const kind = kindOf(first);
    if (first.includes('/') && ['prefab', 'scene', 'texture', 'sound', 'shader'].includes(kind)) return { ...shared, kind: 'file', accept: [kind] };
  }
  return { ...shared, kind: 'text' };
}
