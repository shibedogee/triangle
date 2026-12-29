/** Divides an image into pictures, and puts them together to animations. All of it is in the .sheet file beside the image. */
import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { pictureInGrid } from 'triangle/editor';
import { kindOf } from 'triangle/files';
import { sheetFor } from '../files.ts';
import { freeName } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { active, attempt, askName, chosenFile, editDef, project } from '../state.ts';
import { Button, Check, Empty, NumberField, Row, Select, TextField } from '../ui/controls.tsx';
import { openMenu } from '../ui/overlays.tsx';
import { chooseFile, FileField } from '../scene/fields.tsx';

interface Frame { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
type Picture = number | string | Frame;
interface Event { readonly frame: number; readonly play?: string; readonly call?: string; readonly event?: string }
interface Animation { readonly frames: readonly Picture[]; readonly fps?: number; readonly durations?: readonly number[]; readonly loop?: boolean | 'pingPong'; readonly events?: readonly Event[] }
interface Grid { readonly width: number; readonly height: number; readonly spacing?: number; readonly margin?: number }
interface Sheet { readonly format: 1; readonly grid?: Grid; readonly slices?: Readonly<Record<string, Frame>>; readonly animations?: Readonly<Record<string, Animation>> }

const chosenAnimation = signal<string | null>(null);

/** The image that is worked on: the chosen file, or that of the selected node. */
export function imageNow(): string | null {
  const open = project.value!;
  const file = chosenFile.value;
  const has = (path: string | undefined): path is string => path !== undefined && open.paths.value.includes(path);
  if (file !== null && kindOf(file) === 'texture' && has(file)) return file;
  if (file !== null && kindOf(file) === 'sheet' && has(file)) {
    const base = file.replace(/\.sheet$/, '');
    return open.paths.value.find((path) => kindOf(path) === 'texture' && path.replace(/\.[^.]+$/, '') === base) ?? null;
  }
  const texture = active.value?.def.sprite?.texture;
  return has(texture) ? texture : null;
}

export function AnimationDock() {
  const own = active.value?.def.sprite?.texture;
  const image = own !== undefined && project.value!.paths.value.includes(own) ? own : imageNow();
  return image === null ? <Empty title="No image"><span>Select a sprite, or choose an image in the file browser.</span></Empty> : <SheetEditor key={image} image={image} />;
}

/** Loads an image for canvases. */
export function useImage(path: string | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const url = path === undefined ? null : (project.value?.url(path) ?? null);
  useEffect(() => {
    setImage(null);
    if (url === null) return;
    const next = new Image();
    next.onload = () => setImage(next);
    next.src = url;
    return () => { next.onload = null; };
  }, [url]);
  return image;
}

export function SheetEditor({ image, tall = false }: { image: string; tall?: boolean }) {
  const open = project.value!;
  const path = image.replace(/\.[^.]+$/, '.sheet');
  const picture = useImage(image);
  if (!open.paths.value.includes(path)) {
    return <Empty title="One picture">{tall && picture && <img src={picture.src} alt={nameOf(image)} style={`image-rendering: pixelated; width: ${picture.width * Math.max(Math.min(Math.floor(560 / picture.width), Math.floor(360 / picture.height)), 1)}px; max-width: 100%; object-fit: contain`} />}<span>This image isn’t divided into parts yet.</span><Button kind="primary" onClick={() => void attempt('Could not make the sheet', () => sheetFor(image))}>Divide it, or add animations</Button></Empty>;
  }
  const doc = open.json<Sheet>(path);
  const sheet = doc.value.value;
  const { animations = {}, slices = {} } = sheet;
  const change = (label: string, next: Partial<Record<keyof Sheet, unknown>>, key: string | null = null): void => {
    const all = { ...doc.value.peek(), ...next };
    open.history.change(doc, label, Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as unknown as Sheet, key);
  };
  const name = chosenAnimation.value !== null && Object.hasOwn(animations, chosenAnimation.value) ? chosenAnimation.value : (Object.keys(animations)[0] ?? null);
  const animation = name === null ? null : animations[name]!;
  const setAnimation = (next: Animation | undefined, label = 'Change animation', key: string | null = null): void => {
    const { [name!]: _old, ...others } = animations;
    change(label, { animations: next === undefined ? others : { ...animations, [name!]: next } }, key);
  };
  const rectOf = (frame: Picture): Frame | null => {
    if (typeof frame === 'object') return frame;
    if (typeof frame === 'string') return slices[frame] ?? null;
    if (sheet.grid === undefined || picture === null) return null;
    try { return pictureInGrid(frame, sheet.grid, picture.width); } catch { return null; }
  };
  const addAnimation = async (): Promise<void> => {
    const wanted = await askName('New animation', 'Name, as scripts play it', freeName('walk', Object.keys(animations)), 'Add', (text) => (text.trim() === '' ? 'It needs a name' : Object.hasOwn(animations, text.trim()) ? 'There is one with this name' : null));
    if (wanted === null) return;
    change('Add animation', { animations: { ...animations, [wanted]: { frames: [sheet.grid ? 0 : { x: 0, y: 0, width: picture?.width ?? 1, height: picture?.height ?? 1 }], fps: 10 } } });
    chosenAnimation.value = wanted;
    const node = active.peek();
    if (node?.def.sprite?.texture === image && node.def.animator === undefined) editDef(node.id, 'Add Animator', (def) => ({ ...def, animator: { autoplay: wanted } }));
  };
  return (
    <div style={`display: flex; flex: 1; min-height: 0; ${tall ? 'flex-direction: column' : ''}`}>
      <div style={tall ? 'flex: 1; min-height: 160px; display: flex' : 'flex: 1.2; min-width: 0; display: flex'}>
        <SheetPicture sheet={sheet} picture={picture} rectOf={rectOf} used={animation?.frames ?? []} onPick={(frame) => { if (animation !== null) setAnimation({ ...animation, frames: [...animation.frames, frame] }, 'Add frame'); }} onSlice={(rect) => change('Add part', { slices: { ...slices, [freeName('part', Object.keys(slices))]: rect } })} />
        <div class="scroll" style="width: 220px; flex: none; border-left: 1px solid var(--line); padding: 6px 0">
          <Row label="Grid"><Check value={sheet.grid !== undefined} onChange={(value) => change('Change grid', { grid: value ? { width: Math.min(32, picture?.width ?? 32), height: Math.min(32, picture?.height ?? 32) } : undefined })}>Same size</Check></Row>
          {sheet.grid && (['width', 'height', 'spacing', 'margin'] as const).map((key) => <Row key={key} label={{ width: 'Width', height: 'Height', spacing: 'Gap', margin: 'Edge' }[key]}><NumberField label={`Grid ${key}`} unit="px" step={1} min={key === 'width' || key === 'height' ? 1 : 0} value={sheet.grid![key] ?? 0} onChange={(value) => change('Change grid', { grid: { ...sheet.grid!, [key]: Math.round(value ?? 0) || (key === 'width' || key === 'height' ? 1 : undefined) } }, 'grid')} /></Row>)}
          <div class="section">Parts</div>
          {Object.entries(slices).map(([slice, rect]) => (
            <div key={slice} class="row"><TextField label={`Name of ${slice}`} value={slice} onChange={(next) => { const wanted = next.trim(); if (wanted !== '' && !Object.hasOwn(slices, wanted)) change('Rename part', { slices: Object.fromEntries(Object.entries(slices).map(([each, value]) => [each === slice ? wanted : each, value])), animations: Object.fromEntries(Object.entries(animations).map(([each, value]) => [each, { ...value, frames: value.frames.map((frame) => (frame === slice ? wanted : frame)) }])) }); }} />
              <span class="mono mut small" title={`${rect.x}, ${rect.y}`}>{rect.width}×{rect.height}</span><Button small flat title="Take it out" onClick={() => { const { [slice]: _old, ...others } = slices; change('Remove part', { slices: Object.keys(others).length === 0 ? undefined : others }); }}>✕</Button></div>
          ))}
          <div class="row mut">Drag over the image with Shift for a new part.</div>
        </div>
      </div>
      <div style={`flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; border-left: 1px solid var(--line); ${tall ? 'border-top: 1px solid var(--line)' : ''}`}>
        <div class="row" style="flex: none; padding: 4px 10px; flex-wrap: wrap">
          <span style="width: 130px"><Select label="Animation" value={name ?? ''} options={Object.keys(animations)} onChange={(value) => { chosenAnimation.value = value; }} /></span>
          <Button small onClick={() => void addAnimation()}>+ Animation</Button>
          {animation !== null && name !== null && (
            <>
              <Button small flat title="More" onClick={(event) => openMenu(event.currentTarget, [
                { label: 'Rename…', run: () => void askName('Rename animation', 'Name', name, 'Rename', (text) => (text.trim() !== name && Object.hasOwn(animations, text.trim()) ? 'There is one with this name' : null)).then((next) => { if (next === null) return; change('Rename animation', { animations: Object.fromEntries(Object.entries(animations).map(([each, value]) => [each === name ? next : each, value])) }); chosenAnimation.value = next; }) },
                { label: 'Duplicate', run: () => { const next = freeName(name, Object.keys(animations)); change('Duplicate animation', { animations: { ...animations, [next]: animation } }); chosenAnimation.value = next; } },
                { label: 'All pictures of the grid', disabled: sheet.grid === undefined || picture === null, run: () => { const count = countOf(sheet.grid!, picture!); setAnimation({ ...animation, frames: Array.from({ length: count }, (_, index) => index) }); } },
                { label: 'Delete', danger: true, run: () => setAnimation(undefined, 'Delete animation') },
              ])}>⋯</Button>
              <span style="width: 70px"><NumberField label="Pictures per second" unit="fps" step={1} min={0.1} value={animation.fps ?? 10} onChange={(value, dragging) => setAnimation({ ...animation, fps: value ?? 10 }, 'Change speed', dragging ? 'fps' : null)} /></span>
              <span style="width: 96px"><Select label="After the last picture" value={String(animation.loop ?? true)} options={[{ value: 'true', label: 'Starts over' }, { value: 'pingPong', label: 'Goes back' }, { value: 'false', label: 'Stops' }]} onChange={(value) => setAnimation({ ...animation, loop: value === 'pingPong' ? value : value === 'true' })} /></span>
            </>
          )}
        </div>
        {animation === null ? <Empty title="No animations"><span>Add one, then click pictures to put them in a row.</span></Empty> : (
          <div class="scroll" style="padding: 8px 10px; display: flex; gap: 12px">
            <Preview key={name} animation={animation} picture={picture} rectOf={rectOf} />
            <div style="flex: 1; min-width: 0">
              <div style="display: flex; flex-wrap: wrap; gap: 4px" aria-label="Frames">
                {animation.frames.map((frame, index) => (
                  <span key={index} class="tile" style="width: 52px; cursor: grab" draggable title={`Frame ${index}: ${typeof frame === 'object' ? 'rectangle' : frame}. Drag to move it, click ✕ to take it out`}
                    onDragStart={(event) => event.dataTransfer!.setData('text/x-frame', String(index))} onDragOver={(event) => { if (event.dataTransfer!.types.includes('text/x-frame')) event.preventDefault(); }}
                    onDrop={(event) => { const from = Number(event.dataTransfer!.getData('text/x-frame')); event.preventDefault(); const frames = animation.frames.toSpliced(from, 1).toSpliced(index, 0, animation.frames[from]!); setAnimation({ ...animation, frames }, 'Move frame'); }}>
                    <span class="thumb" style="height: 44px"><Cut picture={picture} rect={rectOf(frame)} size={40} /></span>
                    <span style="display: flex; justify-content: space-between" class="mono small mut">{index}<button type="button" aria-label={`Take out frame ${index}`} style="border: 0; background: none; padding: 0; cursor: pointer; color: inherit" disabled={animation.frames.length === 1} onClick={() => setAnimation({ ...animation, frames: animation.frames.toSpliced(index, 1), ...(animation.events && { events: animation.events.filter((each) => each.frame !== index).map((each) => (each.frame > index ? { ...each, frame: each.frame - 1 } : each)) }) }, 'Remove frame')}>✕</button></span>
                  </span>
                ))}
              </div>
              <Events animation={animation} onChange={(events) => { const { events: _old, ...rest } = animation; setAnimation(events.length === 0 ? rest : { ...rest, events }, 'Change events'); }} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const countOf = ({ width, height, spacing = 0, margin = 0 }: Grid, picture: { width: number; height: number }): number =>
  Math.max(Math.floor((picture.width - 2 * margin + spacing) / (width + spacing)), 0) * Math.max(Math.floor((picture.height - 2 * margin + spacing) / (height + spacing)), 0);

function Events({ animation, onChange }: { animation: Animation; onChange: (events: readonly Event[]) => void }) {
  const { events = [], frames } = animation;
  return (
    <>
      <div class="section" style="padding: 0; margin-top: 10px"><span class="grow">Events</span>
        <Button small flat onClick={(event) => openMenu(event.currentTarget, [
          { label: 'Play a sound…', run: () => chooseFile('Sound', ['sound'], (play) => onChange([...events, { frame: 0, play }])) },
          { label: 'Call a method of the script', run: () => onChange([...events, { frame: 0, call: 'onStep' }]) }, { label: 'Tell listeners', run: () => onChange([...events, { frame: 0, event: 'step' }]) },
        ])}>+ Event</Button></div>
      {events.map((each, index) => {
        const set = (next: Event): void => onChange(events.with(index, next));
        return (
          <div key={index} class="row" style="padding: 0">
            <span class="mut">Frame</span><span style="width: 48px"><NumberField label="Frame of the event" step={1} min={0} max={frames.length - 1} value={each.frame} onChange={(value) => set({ ...each, frame: Math.round(value ?? 0) })} /></span>
            {each.play !== undefined ? <FileField label="Sound" kinds={['sound']} value={each.play} onChange={(play) => { if (play !== undefined) set({ frame: each.frame, play }); }} />
              : each.call !== undefined ? <><span class="mut">calls</span><TextField mono label="Method" value={each.call} onChange={(call) => set({ frame: each.frame, call })} /></>
                : <><span class="mut">tells</span><TextField mono label="Event" value={each.event ?? ''} onChange={(event) => set({ frame: each.frame, event })} /></>}
            <Button small flat title="Take it out" onClick={() => onChange(events.toSpliced(index, 1))}>✕</Button>
          </div>
        );
      })}
    </>
  );
}

export function Cut({ picture, rect, size }: { picture: HTMLImageElement | null; rect: Frame | null; size: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (element === null || picture === null || rect === null) return;
    const scale = Math.min(size / rect.width, size / rect.height);
    [element.width, element.height] = [Math.max(Math.round(rect.width * scale), 1), Math.max(Math.round(rect.height * scale), 1)];
    const context = element.getContext('2d')!;
    context.imageSmoothingEnabled = false;
    context.drawImage(picture, rect.x, rect.y, rect.width, rect.height, 0, 0, element.width, element.height);
  });
  return rect === null ? <span title="This picture isn’t in the image">?</span> : <canvas ref={canvas} width={1} height={1} />;
}

function Preview({ animation, picture, rectOf }: { animation: Animation; picture: HTMLImageElement | null; rectOf: (frame: Picture) => Frame | null }) {
  const [at, setAt] = useState(0);
  const [isPlaying, setPlaying] = useState(true);
  const { frames, fps = 10, durations, loop = true } = animation;
  const index = at % Math.max(frames.length, 1);
  const direction = useRef(1);
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setTimeout(() => {
      if (loop === 'pingPong' && frames.length > 1) {
        if (index + direction.current < 0 || index + direction.current >= frames.length) direction.current *= -1;
        setAt(index + direction.current);
      } else if (index + 1 >= frames.length && loop === false) setTimeout(() => setAt(0), 500);
      else setAt((index + 1) % frames.length);
    }, (durations?.[index] ?? 1 / fps) * 1000);
    return () => clearTimeout(timer);
  }, [at, isPlaying, animation]);
  return (
    <div style="width: 120px; flex: none; display: flex; flex-direction: column; gap: 6px">
      <span class="thumb" style="height: 120px"><Cut picture={picture} rect={rectOf(frames[index] ?? 0)} size={112} /></span>
      <div style="display: flex; gap: 6px; align-items: center"><Button small on={isPlaying} onClick={() => setPlaying(!isPlaying)}>{isPlaying ? 'Pause' : 'Play'}</Button><span class="mono mut">{index + 1}/{frames.length}</span></div>
    </div>
  );
}

function SheetPicture({ sheet, picture, rectOf, used, onPick, onSlice }: { sheet: Sheet; picture: HTMLImageElement | null; rectOf: (frame: Picture) => Frame | null; used: readonly Picture[]; onPick: (frame: Picture) => void; onSlice: (rect: Frame) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(2);
  const [area, setArea] = useState<Frame | null>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => { if (picture !== null) setScale(picture.width > 700 ? 1 : picture.width > 300 ? 2 : picture.width > 90 ? 3 : 5); }, [picture]);
  const count = sheet.grid && picture ? Math.min(countOf(sheet.grid, picture), 5000) : 0;
  useEffect(() => {
    const element = canvas.current;
    if (element === null || picture === null) return;
    [element.width, element.height] = [picture.width * scale, picture.height * scale];
    const context = element.getContext('2d')!;
    context.imageSmoothingEnabled = false;
    context.drawImage(picture, 0, 0, element.width, element.height);
    const outline = (rect: Frame, color: string): void => { context.strokeStyle = color; context.strokeRect(rect.x * scale + 0.5, rect.y * scale + 0.5, rect.width * scale - 1, rect.height * scale - 1); };
    for (let index = 0; index < count; index++) { const rect = rectOf(index); if (rect) outline(rect, 'rgb(255 255 255 / .22)'); }
    context.font = '11px Inter, sans-serif';
    for (const [name, rect] of Object.entries(sheet.slices ?? {})) { outline(rect, '#4cc9f0'); context.fillStyle = '#4cc9f0'; context.fillText(name, rect.x * scale + 3, rect.y * scale + 12); }
    for (const frame of used) { const rect = rectOf(frame); if (rect) outline(rect, '#ffb224'); }
    if (area) outline(area, '#5bd68a');
  });
  const at = (event: PointerEvent): { x: number; y: number } => { const { left, top } = canvas.current!.getBoundingClientRect(); return { x: Math.min(Math.max(Math.round((event.clientX - left) / scale), 0), picture!.width), y: Math.min(Math.max(Math.round((event.clientY - top) / scale), 0), picture!.height) }; };
  return (
    <div class="scroll" style="padding: 8px; background: var(--well); position: relative">
      <div style="position: sticky; left: 0; top: 0; z-index: 2; display: flex; gap: 4px; width: 60px"><Button small onClick={() => setScale(Math.max(scale / 2, 0.25))}>−</Button><Button small onClick={() => setScale(Math.min(scale * 2, 16))}>+</Button></div>
      <canvas ref={canvas} title="Click a picture to add it to the animation" style="margin-top: 6px; cursor: pointer; touch-action: none; background: repeating-conic-gradient(#1c1f26 0 25%, #252933 0 50%) 0 0 / 16px 16px"
        onPointerDown={(event) => {
          if (picture === null) return;
          const start = at(event);
          if (event.shiftKey) { from.current = start; event.currentTarget.setPointerCapture(event.pointerId); return; }
          const inside = (rect: Frame | null): boolean => rect !== null && start.x >= rect.x && start.y >= rect.y && start.x < rect.x + rect.width && start.y < rect.y + rect.height;
          const slice = Object.entries(sheet.slices ?? {}).find(([, rect]) => inside(rect))?.[0];
          if (slice !== undefined) return onPick(slice);
          for (let index = 0; index < count; index++) if (inside(rectOf(index))) return onPick(index);
        }}
        onPointerMove={(event) => { if (from.current === null) return; const now = at(event); setArea({ x: Math.min(from.current.x, now.x), y: Math.min(from.current.y, now.y), width: Math.abs(now.x - from.current.x), height: Math.abs(now.y - from.current.y) }); }}
        onPointerUp={() => { if (from.current !== null && area !== null && area.width > 1 && area.height > 1) onSlice(area); from.current = null; setArea(null); }} />
    </div>
  );
}
