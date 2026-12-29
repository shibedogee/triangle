/** The project settings, which are all in project.triangle. */
import { useEffect, useState } from 'preact/hooks';
import { nameOfBinding } from 'triangle/editor';
import { asDrawOrder, type ProjectFile } from 'triangle/files';
import { withKey, withLayer } from '../project/nodes.ts';
import { rulesOf } from '../project/aspect.ts';
import { AUTOMATIC } from '../project/graphics.ts';
import { autosave } from '../autosave.ts';
import { hotReload } from '../play/play.ts';
import { nameOf } from '../project/project.ts';
import { switchGraphics } from '../shader/switching.ts';
import { askName, attempt, editEverywhere, project, revealedSetting, toast } from '../state.ts';
import { Button, Check, ColorField, Line, NumberField, OrderField, Select, showBriefly, TextField } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import type { IconName } from '../ui/icons.ts';
import { openMenu } from '../ui/overlays.tsx';
import { AspectSettings } from './aspect.tsx';

type Action = NonNullable<NonNullable<ProjectFile['input']>['actions']>[string];
type Binding = NonNullable<Extract<Action, { kind: 'button' }>['bindings']>[number];

const SECTIONS: readonly (readonly [string, IconName])[] = [['General', 'general'], ['Display', 'screen'], ['Rendering', 'shaders'], ['Physics', 'physics'], ['Input actions', 'gamepad'], ['Layers', 'layers'], ['Editor', 'editor']];

export function SettingsSheet() {
  const open = project.value!;
  const { settings, history } = open;
  const file = settings.value.value;
  const set = <K extends keyof ProjectFile>(part: K, name: string | null, value: unknown, key: string | null = null): void => {
    const now = settings.value.peek();
    const next = name === null ? withKey(now, part, value) : withKey(now, part, withKey((now[part] ?? {}) as object, name, value));
    history.change(settings, `Change ${name ?? part}`, next, key);
  };
  const { width = 1280, height = 720, background = '#000000' } = file.display ?? {};
  const perMeter = file.world?.pixelsPerMeter ?? 32;
  const [gx, gy] = file.world?.gravity ?? [0, 9.81];
  const renderer = file.rendering?.renderer ?? 'auto';
  const { value: wanted } = revealedSetting;
  useEffect(() => {
    if (wanted === null) return;
    revealedSetting.value = null;
    showBriefly(document.getElementById(`settings-${wanted}`));
  }, [wanted]);
  return (
    <div class="body">
      <div class="panel" style="width: 220px"><div class="head">Project settings</div>
        {SECTIONS.map(([name, icon]) => <div key={name} class="item" role="link" tabIndex={0} onClick={() => document.getElementById(`settings-${name}`)?.scrollIntoView({ behavior: 'smooth' })} onKeyDown={(event) => { if (event.key === 'Enter') document.getElementById(`settings-${name}`)?.scrollIntoView(); }}><Icon name={icon} />{name}</div>)}
        <div class="row mut" style="padding-top: 12px">Kept in project.triangle. Undo works here too.</div></div>
      <div class="page">
        <h1 id="settings-General">General</h1>
        <Line label="Name"><TextField label="Name" value={file.name} onChange={(value) => set('name', null, value.trim() || file.name)} /></Line>
        <Line label="Version"><TextField label="Version" value={file.version ?? '1.0'} onChange={(value) => set('version', null, value.trim() || undefined)} /></Line>
        <Line label="Id for saved games" about="Keeps the saves of this game apart from others on the same site. Without one, they are lost when the name changes."><TextField label="Id" placeholder={file.name} value={file.id ?? ''} onChange={(value) => set('id', null, value.trim() || undefined)} /></Line>
        <Line label="First scene"><Select label="First scene" value={file.startScene} options={open.filesOfKind('scene')} onChange={(value) => set('startScene', null, value)} /></Line>
        <Line label="Font of texts" about="A font file of the project, or a font that every browser knows."><TextField label="Font" list={[...open.filesOfKind('font', 'bitmapFont'), 'sans-serif', 'serif', 'monospace']} placeholder="sans-serif" value={file.text?.font ?? ''} onChange={(value) => set('text', 'font', value.trim() || undefined)} /></Line>

        <h2 id="settings-Display">Display</h2>
        <AspectSettings file={file} onChange={(display, key = null) => set('display', null, display, key)} />
        <Line label="Pixels to a meter" about={`The camera shows ${Number((width / perMeter).toFixed(2))} × ${Number((height / perMeter).toFixed(2))} m at zoom 1.`}><NumberField label="Pixels per meter" unit="px" step={1} min={1} value={perMeter} onChange={(value) => set('world', 'pixelsPerMeter', value ?? 32, 'perMeter')} /></Line>
        <Line label="Background"><ColorField label="Background" value={background} onChange={(value, dragging) => set('display', 'background', value, dragging ? 'background' : null)} /></Line>

        <h2 id="settings-Rendering">Rendering</h2>
        <div role="radiogroup" aria-label="Graphics API" class="cards" style="max-width: 760px">
          {([['auto', 'Automatic', AUTOMATIC], ['webgpu', 'WebGPU only', 'Players without WebGPU see a message in place of the game.'], ['webgl2', 'WebGL2 only', 'Uses WebGL2 even where WebGPU is there.']] as const).map(([id, title, about]) => <button key={id} type="button" role="radio" aria-checked={renderer === id} class="card" style={`text-align: left; padding: 12px 14px; cursor: pointer; display: grid; gap: 4px; ${renderer === id ? 'border-color: var(--accent); background: var(--accent-wash)' : ''}`} onClick={() => void attempt('Could not switch the graphics', () => switchGraphics(open, id))}><b>{title}</b><span class="mut">{about}</span></button>)}
        </div>
        <PixelArt file={file} onChange={(label, next) => history.change(settings, label, next)} />

        <h2 id="settings-Physics">Physics</h2>
        <Line label="Gravity" about="X and Y, where Y points down."><NumberField label="Gravity X" unit="m/s²" value={gx} onChange={(value, dragging) => set('world', 'gravity', [value ?? 0, gy], dragging ? 'gravity' : null)} /><NumberField label="Gravity Y" unit="m/s²" value={gy} onChange={(value, dragging) => set('world', 'gravity', [gx, value ?? 9.81], dragging ? 'gravity' : null)} /></Line>
        <Line label="Sub-steps"><NumberField label="Sub-steps" step={1} min={1} max={16} value={file.world?.subSteps ?? 4} onChange={(value) => set('world', 'subSteps', Math.round(value ?? 4), 'subSteps')} /></Line>

        <div style="display: flex; align-items: center; gap: 12px"><h2 id="settings-Input actions">Input actions</h2>
          <Button small icon="add" onClick={(event) => openMenu(event.currentTarget, (['button', 'axis'] as const).map((kind) => ({ label: kind === 'button' ? 'Button: pressed or not' : 'Axis: from -1 to 1', run: () => void askName('New action', 'Name, as scripts ask for it', kind === 'button' ? 'fire' : 'move_y', 'Add', (text) => (text.trim() === '' ? 'It needs a name' : file.input?.actions?.[text.trim()] ? 'There is one with this name' : null)).then((name) => { if (name !== null) set('input', 'actions', { ...file.input?.actions, [name]: { kind } }); }) })))}>Action</Button></div>
        {Object.entries(file.input?.actions ?? {}).map(([name, action]) => <ActionRow key={name} name={name} action={action} onChange={(next) => set('input', 'actions', next === null ? withKey(file.input!.actions!, name, undefined) : { ...file.input!.actions, [name]: next })} onRename={(next) => set('input', 'actions', Object.fromEntries(Object.entries(file.input!.actions!).map(([each, value]) => [each === name ? next : each, value])))} taken={Object.keys(file.input!.actions!)} />)}
        {Object.keys(file.input?.actions ?? {}).length === 0 && <span class="mut">Scripts ask for actions such as “jump” instead of keys, so players can use any of the bindings.</span>}

        <LayerList />

        <h2 id="settings-Editor">Editor</h2>
        <Line label="Autosave" about="Ctrl+S still saves at once."><Check value={autosave.value} onChange={(value) => { autosave.value = value; }}>Save changes by themselves</Check></Line>
        <Line label="While playing"><Check value={hotReload.value} onChange={(value) => { hotReload.value = value; }}>Put scripts into the running game on Ctrl+S</Check></Line>
      </div>
    </div>
  );
}

/** The switch for pixel art, and its three parts. Each of them can be set by itself, and then the switch doesn't matter to it. */
function PixelArt({ file, onChange }: { file: ProjectFile; onChange: (label: string, next: ProjectFile) => void }) {
  const { pixelArt = false, textureFilter = 'nearest', snapToPixels = pixelArt } = file.rendering ?? {};
  const { width, height, wholeScale } = rulesOf(file);
  type Part = 'display' | 'rendering';
  const change = (part: Part, name: string, value: unknown, from = file): ProjectFile => withKey(from, part, withKey((from[part] ?? {}) as object, name, value) as never);
  const turn = (isOn: boolean): void => {
    let next = change('rendering', 'pixelArt', isOn || undefined);
    // The parts go along, also those that were set by themselves before.
    for (const [part, name] of [['rendering', 'textureFilter'], ['rendering', 'snapToPixels'], ['display', 'wholeScale']] as const) next = change(part, name, undefined, next);
    onChange(isOn ? 'Turn pixel art on' : 'Turn pixel art off', next);
  };
  /** Says nothing in the file where a part is as the switch has it. */
  const own = (value: boolean): boolean | undefined => (value === pixelArt ? undefined : value);
  return (
    <>
      <Line label="Pixel art" about="Sharp pixels that all have the same size and never lie between two pixels of the screen. Movement and physics are as smooth as before, as only the picture snaps."><Check value={pixelArt} onChange={turn}>Draw the game as pixel art</Check></Line>
      {pixelArt && Math.min(width, height) > 400 && <Line label=""><span class="mut">Pixel art looks best with a small resolution, such as 320 × 180 px. This game has {width} × {height} px, so its pixels are hardly larger than those of the screen.</span></Line>}
      <Line label="Texture filter"><Select label="Texture filter" value={textureFilter} options={[{ value: 'nearest', label: 'Nearest (sharp pixels)' }, { value: 'linear', label: 'Linear (smooth)' }]} onChange={(value) => onChange('Change textureFilter', change('rendering', 'textureFilter', value === 'nearest' ? undefined : value))} /></Line>
      <Line label="Places"><Check value={snapToPixels} onChange={(value) => onChange('Change snapToPixels', change('rendering', 'snapToPixels', own(value)))}>Draw everything on whole pixels</Check></Line>
      <Line label="Scaling" about="What is left of the screen is black, or shows more of the world with “Adaptive”."><Check value={wholeScale === true} onChange={(value) => onChange('Change wholeScale', change('display', 'wholeScale', own(value)))}>Only by whole numbers, such as 2× and 3×</Check></Line>
    </>
  );
}

const iconOf = (binding: Binding): IconName => (typeof binding === 'string' || 'key' in binding ? 'keyboard' : 'gamepadAxis' in binding ? 'stick' : 'gamepadButton' in binding ? 'gamepad' : 'mouse' in binding ? 'mouse' : 'pointer');
const read = (binding: Binding): string => nameOfBinding(typeof binding === 'string' ? { key: binding } : binding, null);

function ActionRow({ name, action, onChange, onRename, taken }: { name: string; action: Action; onChange: (next: Action | null) => void; onRename: (name: string) => void; taken: readonly string[] }) {
  const sides = action.kind === 'button' ? (['bindings'] as const) : (['negative', 'positive', 'analog'] as const);
  const titles = { bindings: '', negative: 'to −1', positive: 'to 1', analog: 'any value' };
  return (
    <div class="card" style="padding: 10px 14px; display: grid; gap: 6px; max-width: 760px; overflow: visible">
      <div style="display: flex; gap: 10px; align-items: center"><span style="width: 170px"><TextField mono label="Name of the action" value={name} onChange={(next) => { const wanted = next.trim(); if (wanted !== '' && !taken.includes(wanted)) onRename(wanted); }} /></span><span class="mut grow">{action.kind === 'button' ? 'Button' : 'Axis'}</span><Button small flat icon="close" title="Take the action out" onClick={() => onChange(null)} /></div>
      {sides.map((side) => {
        const list = ((action as unknown as Record<string, readonly Binding[] | undefined>)[side] ?? []);
        const set = (next: readonly Binding[]): void => onChange(withKey(action, side, next.length === 0 ? undefined : next));
        return (
          <div key={side} style="display: flex; flex-wrap: wrap; gap: 5px; align-items: center">
            {titles[side] !== '' && <span class="mut" style="width: 70px">{titles[side]}</span>}
            {list.map((each, index) => <button key={index} type="button" class="chip" title="Click to take it out" onClick={() => set(list.toSpliced(index, 1))}><Icon name={iconOf(each)} size={14} />{read(each)}<Icon name="close" size={10} /></button>)}
            <AddBinding analog={side === 'analog'} onAdd={(binding) => { if (!list.some((each) => JSON.stringify(each) === JSON.stringify(binding))) set([...list, binding]); }} />
          </div>
        );
      })}
    </div>
  );
}

/** Waits for a key, a mouse button or a gamepad. */
function AddBinding({ analog, onAdd }: { analog: boolean; onAdd: (binding: Binding) => void }) {
  const [isWaiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!isWaiting) return;
    const done = (binding: Binding | null): void => { setWaiting(false); if (binding !== null) onAdd(binding); };
    const key = (event: KeyboardEvent): void => { event.preventDefault(); event.stopImmediatePropagation(); done(event.code); };
    const mouse = (event: PointerEvent): void => { event.preventDefault(); event.stopImmediatePropagation(); done({ mouse: event.button } as Binding); };
    const pads = setInterval(() => {
      for (const pad of navigator.getGamepads?.() ?? []) {
        const button = pad?.buttons.findIndex(({ pressed }) => pressed) ?? -1;
        if (button >= 0) return done({ gamepadButton: button } as Binding);
      }
    }, 50);
    addEventListener('keydown', key, true);
    addEventListener('pointerdown', mouse, true);
    return () => { clearInterval(pads); removeEventListener('keydown', key, true); removeEventListener('pointerdown', mouse, true); };
  }, [isWaiting]);
  if (analog) return <Button small flat icon="add" onClick={(event) => openMenu(event.currentTarget, [0, 1, 2, 3].map((axis) => ({ label: read({ gamepadAxis: axis } as Binding), run: () => onAdd({ gamepadAxis: axis } as Binding) })))}>Stick</Button>;
  return (
    <>
      <Button small icon={isWaiting ? 'keyboard' : 'add'} on={isWaiting} onClick={() => setWaiting(true)}>{isWaiting ? 'Press a key or button…' : 'Key'}</Button>
      <Button small flat icon="unfold" title="Others" onClick={(event) => openMenu(event.currentTarget, [
        ...['left', 'right'].map((side) => ({ label: `Tap on the ${side} half`, icon: 'pointer' as const, run: () => onAdd({ touch: side } as Binding) })), null,
        ...[0, 1, 2, 3, 9, 12, 13, 14, 15].map((button) => ({ label: `Gamepad: ${read({ gamepadButton: button } as Binding)}`, icon: 'gamepad' as const, run: () => onAdd({ gamepadButton: button } as Binding) })),
      ])} />
    </>
  );
}

function LayerList() {
  const { settings, history } = project.value!;
  const layers = settings.value.value.layers ?? [];
  const set = (label: string, next: NonNullable<ProjectFile['layers']>, key: string | null = null): void => history.change(settings, label, { ...settings.value.peek(), layers: next }, key);
  /** A game doesn't start with nodes on a layer that isn't there. */
  const remove = (name: string, index: number): void => {
    const changed = editEverywhere('Remove layer', (def) => withLayer(def, name, undefined), () => set('Remove layer', layers.toSpliced(index, 1)));
    if (changed.length > 0) toast('info', `The nodes on ${name} are on the layer of their parents now`, `Changed in ${changed.map(nameOf).join(', ')}.`, { label: 'Undo', run: () => { history.undo(); } });
  };
  return (
    <>
      <div style="display: flex; align-items: center; gap: 12px"><h2 id="settings-Layers">Layers</h2><Button small icon="add" onClick={() => void askName('New layer', 'Name', 'Effects', 'Add', (text) => (text.trim() === '' ? 'It needs a name' : layers.some(({ name }) => name === text.trim()) ? 'There is one with this name' : null)).then((name) => { if (name !== null) set('Add layer', [...layers, { name, z: asDrawOrder(Math.max(0, ...layers.map(({ z }) => z)) + 10) }]); })}>Layer</Button></div>
      <span class="mut">Nodes on a layer with a higher draw order are drawn over those on lower ones. Scripts call it z.</span>
      {layers.map((layer, index) => (
        <div key={index} style="display: flex; gap: 8px; align-items: center; max-width: 560px">
          <TextField label="Name of the layer" value={layer.name} onChange={(value) => {
            const name = value.trim();
            if (name === '' || layers.some((each) => each.name === name)) return;
            editEverywhere('Rename layer', (def) => withLayer(def, layer.name, name), () => set('Rename layer', layers.with(index, { ...layer, name })));
          }} />
          <span style="flex: none; width: 90px"><OrderField label="Draw order of the layer" value={layer.z} onChange={(value, dragging) => set('Change layer', layers.with(index, { ...layer, z: value ?? 0 }), dragging ? `layer ${index}` : null)} /></span>
          <span style="flex: none; width: 190px"><Select label="Order in the layer" value={layer.sortBy ?? 'z'} options={[{ value: 'z', label: 'By draw order' }, { value: 'y', label: 'Lower ones in front' }]} onChange={(value) => set('Change layer', layers.with(index, withKey(layer, 'sortBy', value === 'y' ? 'y' : undefined)))} /></span>
          <Button small flat icon="close" title="Take it out" onClick={() => remove(layer.name, index)} />
        </div>
      ))}
    </>
  );
}
