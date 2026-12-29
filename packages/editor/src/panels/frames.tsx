/** The frames of an animation in a row, what is chosen about them, and how it looks when it plays. */
import { batch, signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { AnimationDef } from 'triangle/files';
import { type AnimationEvent, fpsOf, inserted, moved, type Rect, removed, type Changed, type Step, stepsOf, turnedAround } from '../project/sheet.ts';
import { active, kept } from '../state.ts';
import { Button, NumberField, show, TextField, useSize } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { openMenu } from '../ui/overlays.tsx';
import { chooseFile, FileField } from '../scene/fields.tsx';
import type { OpenSheet } from './animation.tsx';

/** The numbers of the frames that are chosen. Shift takes all from the first of them on, and what is new goes behind them. */
export const chosenFrames = signal<readonly number[]>([]);
/** The frame that the preview shows. */
export const now = signal(0);
export const isPlaying = signal(true);
const isOnion = kept('onionSkin', false);
/** Frames that were copied, and the image that they are from. */
let clip: { readonly image: string; readonly steps: readonly Step[] } | null = null;

export interface FramesProps {
  readonly tools: OpenSheet;
  readonly name: string;
  readonly animation: AnimationDef;
  readonly setSteps: (label: string, steps: readonly Step[], chosen: readonly number[], key?: string | null) => void;
  /** Called instead of taking out the only frame. */
  readonly onEmpty: () => void;
}

export function showFrame(index: number): void {
  batch(() => { isPlaying.value = false; now.value = index; });
}

/** What was chosen before an undo can be gone. */
const chosenIn = ({ frames }: AnimationDef): number[] => chosenFrames.value.filter((index) => index < frames.length);
const count = (chosen: readonly number[]): string => (chosen.length === 1 ? 'frame' : `${chosen.length} frames`);

/** What can be done with the chosen frames, from the keyboard, the menu and the buttons. */
function actions({ tools, animation, setSteps, onEmpty }: FramesProps) {
  const steps = stepsOf(animation);
  const chosen = chosenIn(animation);
  const sorted = chosen.toSorted((a, b) => a - b);
  const apply = (label: string, next: Changed): void => setSteps(label, next.steps, next.chosen);
  const take = (list: readonly number[]): void => {
    const next = removed(steps, list);
    if (next === null) onEmpty(); else apply(`Delete ${count(list)}`, next);
  };
  const copy = (): void => { clip = { image: tools.image, steps: sorted.map((index) => steps[index]!) }; };
  return {
    steps, chosen, take,
    remove: () => take(chosen),
    copy,
    cut: () => { copy(); take(chosen); },
    canPaste: clip?.image === tools.image,
    paste: () => { if (clip?.image === tools.image) apply(`Paste ${count(clip.steps.map((_, index) => index))}`, inserted(steps, sorted.length === 0 ? steps.length : sorted.at(-1)! + 1, clip.steps)); },
    duplicate: () => apply(`Duplicate ${count(chosen)}`, inserted(steps, sorted.at(-1)! + 1, sorted.map((index) => steps[index]!))),
    move: (to: number, asCopy = false) => apply(`${asCopy ? 'Copy' : 'Move'} ${count(chosen)}`, asCopy ? inserted(steps, to, sorted.map((index) => steps[index]!)) : moved(steps, chosen, to)),
    turnAround: () => apply('Reverse frames', turnedAround(steps, chosen)),
    all: () => { chosenFrames.value = steps.map((_, index) => index); },
    setLength: (length: number, key: string | null = null) => setSteps('Change length', steps.map((step, index) => (chosen.includes(index) ? { ...step, length } : step)), chosen, key),
  };
}

/** True if the key did something. */
export function frameKeys(event: KeyboardEvent, props: FramesProps): boolean {
  const { chosen, steps, ...can } = actions(props);
  const has = chosen.length > 0;
  const last = steps.length - 1;
  if (event.ctrlKey || event.metaKey) {
    switch (event.key.toLowerCase()) {
      case 'a': can.all(); return true;
      case 'c': if (has) can.copy(); return has;
      case 'x': if (has) can.cut(); return has;
      case 'd': if (has) can.duplicate(); return has;
      case 'v': if (can.canPaste) can.paste(); return can.canPaste;
      default: return false;
    }
  }
  const go = (to: number): true => {
    const index = Math.min(Math.max(to, 0), last);
    if (event.shiftKey && has) choose(index, { shiftKey: true });
    else chosenFrames.value = [index];
    showFrame(index);
    return true;
  };
  const at = chosen.at(-1) ?? now.peek();
  const by = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
  switch (event.key) {
    case 'Delete': case 'Backspace': if (has) can.remove(); return true;
    case ' ': isPlaying.value = !isPlaying.peek(); return true;
    case 'Escape': chosenFrames.value = []; return has;
    case 'Home': return go(0);
    case 'End': return go(last);
    case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
      if (!event.altKey) return go(at + by);
      const [least, most] = [Math.min(...chosen), Math.max(...chosen)];
      if (has && (by < 0 ? least > 0 : most < last)) can.move(by < 0 ? least - 1 : most + 2);
      return true;
    }
    default: return false;
  }
}

/** Shift takes all up to where one was before, and Ctrl one more or less. */
function choose(index: number, { shiftKey, ctrlKey = false, metaKey = false }: { shiftKey: boolean; ctrlKey?: boolean; metaKey?: boolean }): void {
  const before = chosenFrames.peek();
  const from = before[0];
  if (shiftKey && from !== undefined) chosenFrames.value = Array.from({ length: Math.abs(index - from) + 1 }, (_, step) => from + (index < from ? -step : step));
  else if (ctrlKey || metaKey) chosenFrames.value = before.includes(index) ? before.filter((each) => each !== index) : [...before, index];
  else chosenFrames.value = [index];
}

export function Frames(props: FramesProps) {
  const { tools, animation } = props;
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<number | null>(null);
  const can = actions(props);
  const { steps, chosen } = can;
  const usual = 1 / fpsOf(animation);
  const isLong = (length: number): boolean => Math.abs(length - usual) > 1e-4;
  const [first] = chosen;
  const length = first !== undefined && chosen.every((index) => Math.abs(steps[index]!.length - steps[first]!.length) < 1e-4) ? steps[first]!.length : undefined;
  const isDragged = useRef(false);
  /** Moves the chosen frames with the mouse, or copies of them with Alt. */
  const drag = ({ clientX, clientY, pointerId }: PointerEvent): void => {
    let to: number | null = null;
    isDragged.current = false;
    const move = (event: PointerEvent): void => {
      if (event.pointerId !== pointerId || (!isDragged.current && Math.hypot(event.clientX - clientX, event.clientY - clientY) < 5)) return;
      isDragged.current = true;
      const under = document.elementFromPoint(event.clientX, event.clientY);
      const tile = under?.closest<HTMLElement>('[data-frame]');
      if (tile && list.current!.contains(tile)) {
        const { left, width } = tile.getBoundingClientRect();
        to = Number(tile.dataset.frame) + (event.clientX > left + width / 2 ? 1 : 0);
        tile.scrollIntoView({ block: 'nearest' });
      } else to = list.current!.contains(under) ? steps.length : null;
      setPlace(to);
    };
    const end = (event: PointerEvent): void => {
      if (event.pointerId !== pointerId) return;
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      setPlace(null);
      if (event.type === 'pointerup' && isDragged.current && to !== null) actions(props).move(to, event.altKey);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  };
  const menu = (event: MouseEvent): void => {
    const now = actions(props);
    const has = now.chosen.length > 0;
    openMenu({ x: event.clientX, y: event.clientY }, [
      { label: 'Cut', icon: 'cut', key: 'Ctrl+X', disabled: !has, run: now.cut }, { label: 'Copy', icon: 'copy', key: 'Ctrl+C', disabled: !has, run: now.copy },
      { label: 'Paste behind', icon: 'paste', key: 'Ctrl+V', disabled: !now.canPaste, run: now.paste }, { label: 'Duplicate', icon: 'duplicate', key: 'Ctrl+D', disabled: !has, run: now.duplicate }, null,
      { label: 'Move to the start', icon: 'to-start', disabled: !has, run: () => now.move(0) }, { label: 'Move to the end', icon: 'step', disabled: !has, run: () => now.move(steps.length) },
      { label: 'Reverse the order', icon: 'ping-pong', disabled: now.chosen.length < 2, run: now.turnAround }, null,
      { label: 'Choose all', icon: 'select-all', key: 'Ctrl+A', run: now.all }, null,
      { label: now.chosen.length > 1 ? `Delete ${now.chosen.length} frames` : 'Delete', key: 'Delete', danger: true, disabled: !has, run: now.remove },
    ]);
  };
  return (
    <>
      <div class="row frame-bar">
        {chosen.length === 0
          ? <span class="mut" style="white-space: normal; flex: 1 1 180px">Click a frame to choose it, Shift for a row, Ctrl for single ones. Drag to move, with Alt to copy. Right-click for more.</span>
          : (
            <>
              <span class="mono">{chosen.length === 1 ? `Frame ${first}` : `${chosen.length} frames`}</span>
              <span class="mut">Length</span>
              <span style="width: 70px"><NumberField label="Length of the chosen frames" unit="s" step={0.01} min={0.001} value={length} placeholder="mixed" onChange={(value, dragging) => can.setLength(value ?? usual, dragging ? 'frame length' : null)} /></span>
              {chosen.some((index) => isLong(steps[index]!.length)) && <Button small flat icon="reset" title={`As long as the speed says, ${show(usual)} s`} onClick={() => can.setLength(usual)} />}
              <Button small icon="duplicate" title="Duplicate (Ctrl+D)" onClick={can.duplicate}>Duplicate</Button>
              <Button small kind="danger" icon="delete" title="Delete (Delete)" onClick={can.remove}>Delete</Button>
            </>
          )}
        <span class="mut" style="margin-left: auto">{steps.length} frame{steps.length === 1 ? '' : 's'}, {Number(steps.reduce((sum, step) => sum + step.length, 0).toFixed(2))} s</span>
      </div>
      <div
        ref={list} class={`frames ${place === null ? '' : 'dragging'}`} role="listbox" aria-label="Frames" aria-multiselectable="true" tabIndex={0}
        onPointerDown={(event) => { if (event.target === event.currentTarget) chosenFrames.value = []; }}
        onContextMenu={(event) => { event.preventDefault(); if (event.target === event.currentTarget) menu(event); }}
      >
        {steps.map(({ picture, length: seconds, events }, index) => (
          <Frame
            key={index} index={index} picture={tools.picture} rect={tools.rectOf(picture)} seconds={seconds} isLong={isLong(seconds)} events={events.length} isChosen={chosen.includes(index)}
            mark={place === index ? 'before' : place === steps.length && index === steps.length - 1 ? 'after' : ''}
            onDown={(event) => {
              const isPlain = event.button !== 0 || (!event.shiftKey && !event.ctrlKey && !event.metaKey);
              // Several that are chosen can be dragged by any of them. A click without that chooses the one.
              if (!isPlain) choose(index, event);
              else if (!chosen.includes(index)) choose(index, { shiftKey: false });
              showFrame(index);
              if (event.button === 0) drag(event);
            }}
            onClick={(event) => { list.current!.focus({ preventScroll: true }); if (!isDragged.current && !event.shiftKey && !event.ctrlKey && !event.metaKey) { choose(index, event); showFrame(index); } }}
            onMenu={menu} onRemove={() => { can.take([index]); list.current?.focus({ preventScroll: true }); }}
          />
        ))}
      </div>
    </>
  );
}

interface FrameProps {
  readonly index: number; readonly picture: HTMLImageElement; readonly rect: Rect | null; readonly seconds: number; readonly isLong: boolean; readonly events: number; readonly isChosen: boolean; readonly mark: string;
  readonly onDown: (event: PointerEvent) => void; readonly onClick: (event: MouseEvent) => void; readonly onMenu: (event: MouseEvent) => void; readonly onRemove: () => void;
}

function Frame({ index, picture, rect, seconds, isLong, events, isChosen, mark, onDown, onClick, onMenu, onRemove }: FrameProps) {
  const tile = useRef<HTMLDivElement>(null);
  const isNow = now.value === index;
  useEffect(() => { if (isNow && isChosen) tile.current!.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [isNow, isChosen]);
  return (
    <div
      ref={tile} class={`frame ${isChosen ? 'selected' : ''} ${isNow ? 'now' : ''} ${mark}`} role="option" aria-selected={isChosen} aria-label={`Frame ${index}`} data-frame={index}
      title={`Frame ${index}, ${show(seconds)} s${events > 0 ? `, ${events} event${events > 1 ? 's' : ''}` : ''}${rect === null ? '. This picture isn’t in the image any more' : ''}`}
      onPointerDown={onDown} onClick={onClick} onContextMenu={(event) => { event.preventDefault(); onMenu(event); }}
    >
      <span class="thumb"><Cut picture={picture} rect={rect} size={52} /></span>
      <span class="mono small about"><span>{index}{events > 0 && <Icon name="event" size={10} />}</span><span class={isLong ? 'long' : ''}>{show(seconds)} s</span></span>
      <button type="button" class="out" tabIndex={-1} aria-label={`Delete frame ${index}`} title="Delete this frame" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onRemove(); }}><Icon name="close" size={12} /></button>
    </div>
  );
}

export function Cut({ picture, rect, size }: { picture: HTMLImageElement | null; rect: Rect | null; size: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (element === null || picture === null || rect === null) return;
    const scale = Math.min(size / rect.width, size / rect.height);
    [element.width, element.height] = [Math.max(Math.round(rect.width * scale), 1), Math.max(Math.round(rect.height * scale), 1)];
    const context = element.getContext('2d')!;
    context.imageSmoothingEnabled = false;
    context.drawImage(picture, rect.x, rect.y, rect.width, rect.height, 0, 0, element.width, element.height);
  }, [picture, rect?.x, rect?.y, rect?.width, rect?.height, size]);
  return rect === null ? <span title="This picture isn’t in the image">?</span> : <canvas ref={canvas} width={1} height={1} />;
}

/** Plays the animation as the game does, with all frames in the same scale and place. */
export function Preview({ tools, animation, name }: FramesProps) {
  const { image, picture, rectOf } = tools;
  const [box, setBox] = useState({ width: 1, height: 1 });
  const size = useSize((width, height) => setBox({ width: Math.max(Math.floor(width), 1), height: Math.max(Math.floor(height), 1) }));
  const canvas = useRef<HTMLCanvasElement>(null);
  const way = useRef(1);
  const steps = stepsOf(animation);
  const { loop = true } = animation;
  const last = steps.length - 1;
  const index = Math.min(now.value, last);
  const step = (by: number): void => { way.current = 1; showFrame((index + by + steps.length) % steps.length); };

  const [isWaiting, setWaiting] = useState(false);
  useEffect(() => {
    setWaiting(false);
    if (!isPlaying.value || last === 0) return;
    // One that stops is shown again after a while.
    const next = (): void => {
      if (loop === 'pingPong') {
        if (index + way.current < 0 || index + way.current > last) way.current *= -1;
        now.value = index + way.current;
      } else if (index < last || loop !== false) now.value = index < last ? index + 1 : 0;
      else { setWaiting(true); timer = setTimeout(() => { now.value = 0; }, 700); }
    };
    let timer = setTimeout(next, steps[index]!.length * 1000);
    return () => clearTimeout(timer);
  }, [index, isPlaying.value, animation]);

  // Where the image is held, as in the scene.
  const sprite = active.value?.def.sprite;
  const [ax, ay] = (sprite?.texture === image ? sprite.anchor : undefined) ?? [0.5, 0.5];
  const before = loop === false || loop === 'pingPong' ? index - 1 : (index + last) % steps.length;
  useLayoutEffect(() => {
    const element = canvas.current!;
    [element.width, element.height] = [box.width, box.height];
    const context = element.getContext('2d')!;
    context.imageSmoothingEnabled = false;
    const rects = steps.map((each) => rectOf(each.picture));
    const known = rects.filter((rect) => rect !== null);
    if (known.length === 0) return;
    const edge = (run: (rect: Rect) => number): number => Math.max(...known.map(run));
    const [left, right, top, bottom] = [edge(({ width }) => ax * width), edge(({ width }) => (1 - ax) * width), edge(({ height }) => ay * height), edge(({ height }) => (1 - ay) * height)];
    const fit = Math.min((box.width - 8) / (left + right), (box.height - 8) / (top + bottom));
    const scale = fit >= 1 ? Math.floor(fit) : Math.max(fit, 0.01);
    const [x, y] = [box.width / 2 + ((left - right) / 2) * scale, box.height / 2 + ((top - bottom) / 2) * scale];
    const draw = (rect: Rect | null | undefined, alpha: number): void => {
      if (!rect) return;
      context.globalAlpha = alpha;
      context.drawImage(picture, rect.x, rect.y, rect.width, rect.height, Math.round(x - ax * rect.width * scale), Math.round(y - ay * rect.height * scale), Math.round(rect.width * scale), Math.round(rect.height * scale));
    };
    if (isOnion.value && steps.length > 1) draw(rects[before], 0.35);
    draw(rects[index], 1);
  });
  return (
    <div class="preview">
      <div ref={size} class="checkers"><canvas ref={canvas} role="img" aria-label={`Preview of ${name}`} width={1} height={1} /></div>
      <div class="row controls">
        <Button small icon="previous" title="The frame before (←)" onClick={() => step(-1)} />
        <Button small icon={isPlaying.value ? 'pause' : 'play'} on={isPlaying.value} title="Play or pause (Space)" onClick={() => { isPlaying.value = !isPlaying.value; }}>{isPlaying.value ? 'Pause' : 'Play'}</Button>
        <Button small icon="next" title="The next frame (→)" onClick={() => step(1)} />
        <span class="mut">{isWaiting ? 'End' : `Frame ${index}`}</span>
        <span class="grow" />
        <Button small icon="onion" on={isOnion.value} title="Onion skin: shows the frame before faintly behind this one" onClick={() => { isOnion.value = !isOnion.value; }}>Onion</Button>
      </div>
    </div>
  );
}

export function Events({ animation, onChange }: { animation: AnimationDef; onChange: (events: readonly AnimationEvent[]) => void }) {
  const { events = [], frames } = animation;
  const add = (event: Omit<AnimationEvent, 'frame'>): void => onChange([...events, { frame: chosenIn(animation).at(-1) ?? 0, ...event }]);
  return (
    <>
      <div class="section" style="padding: 0; margin-top: 10px"><span class="grow">Events</span>
        <Button small flat icon="add" title="Something that happens at the chosen frame" onClick={(event) => openMenu(event.currentTarget, [
          { label: 'Play a sound…', icon: 'audio', run: () => chooseFile('Sound', ['sound'], (play) => add({ play })) },
          { label: 'Call a method of the script', icon: 'script', run: () => add({ call: 'onStep' }) }, { label: 'Tell listeners', icon: 'event', run: () => add({ event: 'step' }) },
        ])}>Event</Button></div>
      {events.map((each, index) => {
        const set = (next: AnimationEvent): void => onChange(events.with(index, next));
        return (
          <div key={index} class="row" style="padding: 0">
            <span class="mut">Frame</span><span style="width: 48px"><NumberField label="Frame of the event" step={1} min={0} max={frames.length - 1} value={each.frame} onChange={(value) => set({ ...each, frame: Math.round(value ?? 0) })} /></span>
            {each.play !== undefined ? <FileField label="Sound" kinds={['sound']} value={each.play} onChange={(play) => { if (play !== undefined) set({ frame: each.frame, play }); }} />
              : each.call !== undefined ? <><span class="mut">calls</span><TextField mono label="Method" value={each.call} onChange={(call) => set({ frame: each.frame, call })} /></>
                : <><span class="mut">tells</span><TextField mono label="Event" value={each.event ?? ''} onChange={(event) => set({ frame: each.frame, event })} /></>}
            <Button small flat icon="close" title="Take it out" onClick={() => onChange(events.toSpliced(index, 1))} />
          </div>
        );
      })}
    </>
  );
}
