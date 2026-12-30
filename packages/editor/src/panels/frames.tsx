/** The animations of an image: their frames in a row with what happens at each, and how one looks when it plays. */
import { batch } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { AnimationDef, SheetFile } from 'triangle/files';
import { brief } from '../brief.ts';
import { freeName, withKey } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { type AnimationEvent, type Changed, fpsOf, inserted, moved, type Picture, type Rect, removed, rowsOf, type Step, stepsOf, turnedAround, withFps, withSteps } from '../project/sheet.ts';
import { active, ask, askName, confirm, editDef, editEverywhere, kept } from '../state.ts';
import { Button, Check, NumberField, useSize } from '../ui/controls.tsx';
import { type MenuEntry, openMenu } from '../ui/overlays.tsx';
import { chooseFile } from '../scene/fields.tsx';
import { animationOf, chosenAnimation, chosenFrames, chosenPictures, isPlaying, now, type OpenSheet } from './open-sheet.ts';
import { cutEvenly, taker } from './slice.tsx';

const isOnion = kept('onionSkin', false);
/** Frames that were copied, and the image that they are from. */
let clip: { readonly image: string; readonly steps: readonly Step[] } | null = null;

export function showFrame(index: number): void {
  batch(() => { isPlaying.value = false; now.value = index; });
}

// What can be done with animations

/** Nodes that start with animations of this image start with another or none, in all scenes and prefabs. It is one step with what `also` changes. */
export function followNames(image: string, label: string, next: (name: string) => string | undefined, also: () => void): void {
  editEverywhere(label, (def) => {
    const { animator, sprite } = def;
    if (sprite?.texture !== image || animator?.autoplay === undefined || animator.source !== undefined || next(animator.autoplay) === animator.autoplay) return def;
    return { ...def, animator: withKey(animator, 'autoplay', next(animator.autoplay)) };
  }, also);
}

function animationsOf(tools: OpenSheet) {
  const { image, sheet, change, picture, pictures } = tools;
  const { animations = {} } = sheet;
  const names = Object.keys(animations);
  const { name = null, animation = null } = animationOf(tools) ?? {};
  const setAll = (label: string, next: NonNullable<SheetFile['animations']>): void => { const { animations: _all, ...rest } = sheet; change(label, Object.keys(next).length === 0 ? rest : { ...rest, animations: next }); };
  const set = (next: AnimationDef, label = 'Change animation', key: string | null = null): void => change(label, { ...sheet, animations: { ...animations, [name!]: next } }, key);
  const check = (own: string | null) => (text: string): string | null => (text.trim() === '' ? 'It needs a name' : text.trim() !== own && Object.hasOwn(animations, text.trim()) ? 'There is one with this name' : null);
  const add = async (frames: readonly Picture[]): Promise<void> => {
    const wanted = await askName('New animation', 'Name, as scripts play it', freeName(names.length === 0 ? 'idle' : 'walk', names), 'Add', check(null));
    if (wanted === null) return;
    batch(() => {
      const node = active.peek();
      if (node?.def.sprite?.texture === image && node.def.animator === undefined) editDef(node.id, 'Add Animator', (def) => ({ ...def, animator: { autoplay: wanted } }));
      change('Add animation', { ...sheet, animations: { ...animations, [wanted]: { frames, fps: 10 } } });
      chosenAnimation.value = wanted;
      chosenFrames.value = [];
      isPlaying.value = true;
    });
  };
  const setSteps = (label: string, steps: readonly Step[], chosen: readonly number[], key: string | null = null): void => batch(() => {
    set(withSteps(animation!, steps), label, key);
    chosenFrames.value = chosen;
    if (chosen.length > 0) showFrame(chosen.at(-1)!);
  });
  const rows = rowsOf(pictures);
  const whole: Rect = { x: 0, y: 0, width: picture.width, height: picture.height };
  const all = pictures.map((each) => each.picture);
  return {
    names, name, animation, set, setSteps, add,
    remove: (own: string): void => {
      const { [own]: _old, ...others } = animations;
      batch(() => { followNames(image, 'Delete animation', (each) => (each === own ? undefined : each), () => setAll('Delete animation', others)); chosenFrames.value = []; });
    },
    rename: async (own: string): Promise<void> => {
      const next = await askName('Rename animation', 'Name', own, 'Rename', check(own));
      if (next === null || next === own) return;
      batch(() => {
        followNames(image, 'Rename animation', (each) => (each === own ? next : each), () => setAll('Rename animation', Object.fromEntries(Object.entries(animations).map(([each, value]) => [each === own ? next : each, value]))));
        chosenAnimation.value = next;
      });
    },
    duplicate: (own: string): void => batch(() => { const next = freeName(own, names); setAll('Duplicate animation', { ...animations, [next]: animations[own]! }); chosenAnimation.value = next; }),
    useAll: (own: string): void => batch(() => { chosenAnimation.value = own; const length = 1 / fpsOf(animations[own]!); chosenFrames.value = []; setAll('Use all frames', { ...animations, [own]: withSteps(animations[own]!, all.map((each) => ({ picture: each, length, events: [] }))) }); }),
    pingPong: (own: string): void => { const { loop, ...rest } = animations[own]!; setAll('Change loop', { ...animations, [own]: loop === 'pingPong' ? rest : { ...rest, loop: 'pingPong' } }); },
    all,
    /** What a new one can be made of. */
    ways: (): readonly MenuEntry[] => (all.length === 0
      ? [{ label: 'With all of the image as one frame', run: () => void add([whole]) }, { label: 'Slice the image first', run: () => cutEvenly(tools) }]
      : [
        ...(chosenPictures.peek().length > 0 ? [{ label: chosenPictures.peek().length === 1 ? 'With the chosen frame' : `With the ${chosenPictures.peek().length} chosen frames`, run: () => void add(chosenPictures.peek()) }, null] : []),
        { label: `With all ${all.length} frames`, run: () => void add(all) },
        ...(rows.length > 1 ? rows.slice(0, 16).map((row, index): MenuEntry => ({ label: `With row ${index + 1} (${row.length} frame${row.length === 1 ? '' : 's'})`, run: () => void add(row.map((each) => each.picture)) })) : []),
        { label: 'With the first frame only', run: () => void add([rows[0]![0]!.picture]) },
      ]),
  };
}
type Animations = ReturnType<typeof animationsOf>;

/** What was chosen before an undo can be gone. */
const chosenIn = ({ frames }: AnimationDef): number[] => chosenFrames.value.filter((index) => index < frames.length);
const count = (chosen: readonly number[]): string => (chosen.length === 1 ? 'frame' : `${chosen.length} frames`);

/** What can be done with the chosen frames, from the keyboard, the menu and the mouse. */
function actions({ image }: OpenSheet, { animation, name, setSteps, remove }: Animations) {
  const steps = stepsOf(animation!);
  const chosen = chosenIn(animation!);
  const sorted = chosen.toSorted((a, b) => a - b);
  const apply = (label: string, next: Changed): void => setSteps(label, next.steps, next.chosen);
  const take = (list: readonly number[]): void => {
    const next = removed(steps, list);
    if (next !== null) return apply(`Delete ${count(list)}`, next);
    // An animation has at least one frame. So without the last one, there is none.
    void confirm(`Delete “${name}”?`, 'This will delete the animation.', 'Delete', true).then((yes) => { if (yes) remove(name!); });
  };
  const copy = (): void => { clip = { image, steps: sorted.map((index) => steps[index]!) }; };
  return {
    steps, chosen,
    remove: () => take(chosen),
    copy,
    cut: () => { copy(); take(chosen); },
    canPaste: clip?.image === image,
    paste: () => { if (clip?.image === image) apply(`Paste ${count(clip.steps.map((_, index) => index))}`, inserted(steps, sorted.length === 0 ? steps.length : sorted.at(-1)! + 1, clip.steps)); },
    duplicate: () => apply(`Duplicate ${count(chosen)}`, inserted(steps, sorted.at(-1)! + 1, sorted.map((index) => steps[index]!))),
    move: (to: number, asCopy = false) => apply(`${asCopy ? 'Copy' : 'Move'} ${count(chosen)}`, asCopy ? inserted(steps, to, sorted.map((index) => steps[index]!)) : moved(steps, chosen, to)),
    turnAround: () => apply('Reverse frames', turnedAround(steps, chosen)),
    all: () => { chosenFrames.value = steps.map((_, index) => index); },
    /** Puts pictures at a place, or after the frame that was chosen last. */
    add: (list: readonly Picture[], at: number | null) => {
      const length = 1 / fpsOf(animation!);
      apply(list.length === 1 ? 'Add frame' : `Add ${list.length} frames`, inserted(steps, at ?? (sorted.length === 0 ? steps.length : sorted.at(-1)! + 1), list.map((picture) => ({ picture, length, events: [] }))));
    },
    setLength: (list: readonly number[], length: number, key: string | null = null) => setSteps('Change length', steps.map((step, index) => (list.includes(index) ? { ...step, length } : step)), chosen, key),
  };
}
type Actions = ReturnType<typeof actions>;

/** Shift takes all up to where one was before, and Ctrl one more or less. */
function choose(index: number, { shiftKey, ctrlKey = false, metaKey = false }: { shiftKey: boolean; ctrlKey?: boolean; metaKey?: boolean }): void {
  const before = chosenFrames.peek();
  const from = before[0];
  batch(() => {
    chosenPictures.value = [];
    if (shiftKey && from !== undefined) chosenFrames.value = Array.from({ length: Math.abs(index - from) + 1 }, (_, step) => from + (index < from ? -step : step));
    else if (ctrlKey || metaKey) chosenFrames.value = before.includes(index) ? before.filter((each) => each !== index) : [...before, index];
    else chosenFrames.value = [index];
  });
}

/** True if the key did something. */
function frameKeys(event: KeyboardEvent, can: Actions): boolean {
  const { chosen, steps } = can;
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
    choose(index, { shiftKey: event.shiftKey && has });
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

// The panel

/** The list of animations and the frames of one of them. */
export function AnimationPanel({ tools, children }: { tools: OpenSheet; children?: preact.ComponentChildren }) {
  const all = animationsOf(tools);
  const { names, name, animation, ways } = all;
  const { animations = {} } = tools.sheet;
  const last = names.length === 0 ? null : name;
  useEffect(() => { now.value = 0; }, [last]);
  /** To the frame before or after the one that is shown, and around at the ends. */
  const step = (by: number): void => {
    const index = (now.peek() + by + animation!.frames.length) % animation!.frames.length;
    choose(index, { shiftKey: false });
    showFrame(index);
  };
  const menu = (at: Element | { x: number; y: number }, own: string): void => openMenu(at, [
    { label: 'Rename…', icon: 'rename', key: 'F2', run: () => void all.rename(own) }, { label: 'Duplicate', icon: 'duplicate', run: () => all.duplicate(own) },
    { label: `Use all ${all.all.length} frames of the image`, icon: 'select-all', disabled: all.all.length === 0, run: () => all.useAll(own) },
    { label: 'Loop back and forth', icon: 'ping-pong', checked: animations[own]!.loop === 'pingPong', run: () => all.pingPong(own) },
    null, { label: 'Delete', icon: 'delete', key: 'Delete', danger: true, run: () => all.remove(own) },
  ]);
  return (
    <div class="panel animating" role="group" aria-label="Animation editor">
      <div class="head">
        <span class="title grow cut">Animation · {nameOf(tools.image).replace(/\.[^.]+$/, '')}</span>
        {animation !== null && (
          <>
            <Button small icon="previous" title="The frame before (←)" onClick={() => step(-1)} />
            <Button small icon={isPlaying.value ? 'pause' : 'play'} title={`${isPlaying.value ? 'Pause' : 'Play'} (Space)`} onClick={() => { isPlaying.value = !isPlaying.value; }}>{isPlaying.value ? 'Pause' : 'Play'}</Button>
            <Button small icon="next" title="The next frame (→)" onClick={() => step(1)} />
            <Check value={animation.loop !== false} title={animation.loop === 'pingPong' ? 'It goes back and forth' : 'Starts over after the last frame. Right-click the animation to have it go back and forth'} onChange={(value) => { const { loop: _old, ...rest } = animation; all.set(value ? rest : { ...rest, loop: false }, 'Change loop'); }}>Loop</Check>
            <span style="width: 64px"><NumberField label="Frames per second" unit="fps" step={1} min={0.1} value={fpsOf(animation)} onChange={(value, dragging) => all.set(withFps(animation, value ?? 10), 'Change speed', dragging ? 'fps' : null)} /></span>
          </>
        )}
        {children}
      </div>
      <div class="strips">
        <div class="names" role="listbox" aria-label="Animations">
          {names.map((own) => (
            <div key={own} class={`item file ${own === name ? 'open' : ''}`} role="option" aria-selected={own === name} aria-label={own} tabIndex={0} title={animations[own]!.loop === 'pingPong' ? `${own}, goes back and forth` : own}
              onClick={() => batch(() => { if (own !== name) { chosenAnimation.value = own; chosenFrames.value = []; } })} onDblClick={() => void all.rename(own)}
              onContextMenu={(event) => { event.preventDefault(); chosenAnimation.value = own; menu({ x: event.clientX, y: event.clientY }, own); }}
              onKeyDown={(event) => {
                const does = { Enter: () => { chosenAnimation.value = own; }, F2: () => void all.rename(own), Delete: () => all.remove(own) }[event.key];
                if (does === undefined) return;
                event.preventDefault(); event.stopPropagation(); does();
              }}>
              <span class="grow cut">{own}</span><span class="mono mut small">{animations[own]!.frames.length} f</span>
            </div>
          ))}
          <div class="row"><Button small icon="add" kind={names.length === 0 && all.all.length > 0 ? 'primary' : undefined} title="New animation" onClick={(event) => openMenu(event.currentTarget, ways())}>Animation</Button></div>
        </div>
        {animation === null
          ? <NoFrames tools={tools} all={all} />
          : <Strip key={name} tools={tools} all={all} />}
      </div>
    </div>
  );
}

/** Takes frames that are dragged there, too, and makes the first animation of them. */
function NoFrames({ tools, all }: { tools: OpenSheet; all: Animations }) {
  const area = useRef<HTMLDivElement>(null);
  useTaker((event) => (area.current!.contains(document.elementFromPoint(event.clientX, event.clientY)) ? 0 : null), (pictures) => void all.add(pictures));
  return <div ref={area} class="film mut">{tools.pictures.length === 0 ? 'No animations. Slice the image into frames first.' : 'No animations. Drag frames from the sheet above to here to make one of them.'}</div>;
}

function useTaker(place: NonNullable<typeof taker.place>, take: NonNullable<typeof taker.take>): void {
  // After what was there before has let go of it.
  useLayoutEffect(() => {
    Object.assign(taker, { place, take });
    return () => { Object.assign(taker, { place: null, take: null }); };
  });
}

/** How wide a frame is that is shown as long as most, with the space behind it. */
const WIDE = 92;
const GAP = 4;
const seconds = (value: number): string => `${Number(value.toFixed(3))}`;

function Strip({ tools, all }: { tools: OpenSheet; all: Animations }) {
  const animation = all.animation!;
  const can = actions(tools, all);
  const { steps, chosen } = can;
  const usual = 1 / fpsOf(animation);
  const list = useRef<HTMLDivElement>(null);
  /** Before which frame the ones that are dragged would go. */
  const [place, setPlace] = useState<number | null>(null);
  const isDragged = useRef(false);
  const latest = useRef(can);
  latest.current = can;
  const widths = steps.map(({ length }) => Math.min(Math.max((length / usual) * WIDE, 40), WIDE * 12));
  const lefts = widths.map((_, index) => widths.slice(0, index).reduce((sum, each) => sum + each, 0));
  const starts = steps.map((_, index) => steps.slice(0, index).reduce((sum, { length }) => sum + length, 0));
  const digits = starts.every((each) => Math.abs(each * 10 - Math.round(each * 10)) < 1e-6) ? 1 : 2;
  const index = Math.min(now.value, steps.length - 1);
  const end = lefts.at(-1)! + widths.at(-1)!;
  useEffect(() => { if (!isPlaying.value) list.current?.querySelector(`[data-frame="${index}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [index]);

  /** The frame below the mouse, and whether it is in its second half. */
  const at = (event: MouseEvent): number | null => {
    const { left, top, bottom } = list.current!.getBoundingClientRect();
    const area = list.current!.closest('.film')!.getBoundingClientRect();
    if (event.clientX < area.left || event.clientX > area.right || event.clientY < Math.min(area.top, top) || event.clientY > Math.max(area.bottom, bottom)) return null;
    const x = event.clientX - left;
    const found = lefts.findIndex((from, each) => x < from + widths[each]! / 2);
    return found < 0 ? steps.length : found;
  };
  const frameUnder = (event: MouseEvent): number => {
    const x = event.clientX - list.current!.getBoundingClientRect().left;
    const found = lefts.findIndex((from, each) => x < from + widths[each]!);
    return found < 0 ? steps.length - 1 : found;
  };
  useTaker((event) => { const to = at(event); setPlace(to); return to; }, (pictures, to) => { setPlace(null); can.add(pictures, to); });

  /** Follows the mouse until the button is up again. */
  const follow = ({ clientX, clientY, pointerId }: PointerEvent, move: (event: PointerEvent) => void, done: (event: PointerEvent) => void): void => {
    let isMoved = false;
    const go = (event: PointerEvent): void => {
      if (event.pointerId !== pointerId || (!isMoved && Math.hypot(event.clientX - clientX, event.clientY - clientY) < 4)) return;
      isMoved = isDragged.current = true;
      move(event);
    };
    const stop = (event: PointerEvent): void => {
      if (event.pointerId !== pointerId) return;
      removeEventListener('pointermove', go);
      removeEventListener('pointerup', stop);
      removeEventListener('pointercancel', stop);
      if (isMoved && event.type === 'pointerup') done(event);
      setPlace(null);
    };
    isDragged.current = false;
    addEventListener('pointermove', go);
    addEventListener('pointerup', stop);
    addEventListener('pointercancel', stop);
  };
  /** Moves the chosen frames, or copies of them with Alt. */
  const drag = (event: PointerEvent): void => follow(event, (next) => setPlace(at(next)), (next) => { const to = at(next); if (to !== null) latest.current.move(to, next.altKey); });
  /** Makes a frame longer or shorter, in steps of 10 ms. */
  const stretch = (event: PointerEvent, own: number): void => {
    const from = steps[own]!.length;
    follow(event, (next) => {
      const length = Math.max(Math.round((from + ((next.clientX - event.clientX) / WIDE) * usual) * 100) / 100, 0.01);
      latest.current.setLength([own], Math.abs(length - usual) < usual * 0.06 ? usual : length, 'frame length');
    }, () => {});
  };
  const menu = (event: MouseEvent): void => {
    const can = latest.current;
    const has = chosenFrames.peek().length > 0;
    // It opens before the frame that was clicked is drawn as chosen.
    const later = (run: (can: Actions) => void) => (): void => run(latest.current);
    openMenu({ x: event.clientX, y: event.clientY }, [
      { label: 'How long it shows…', icon: 'tempo', disabled: !has, run: later((now) => void askLength(now)) }, null,
      { label: 'Cut', icon: 'cut', key: 'Ctrl+X', disabled: !has, run: later((now) => now.cut()) }, { label: 'Copy', icon: 'copy', key: 'Ctrl+C', disabled: !has, run: later((now) => now.copy()) },
      { label: 'Paste behind', icon: 'paste', key: 'Ctrl+V', disabled: !can.canPaste, run: later((now) => now.paste()) }, { label: 'Duplicate', icon: 'duplicate', key: 'Ctrl+D', disabled: !has, run: later((now) => now.duplicate()) }, null,
      { label: 'Move to the start', icon: 'to-start', disabled: !has, run: later((now) => now.move(0)) }, { label: 'Move to the end', icon: 'step', disabled: !has, run: later((now) => now.move(steps.length)) },
      { label: 'Reverse the order', icon: 'ping-pong', disabled: chosenFrames.peek().length < 2, run: later((now) => now.turnAround()) }, null,
      { label: 'Choose all', icon: 'select-all', key: 'Ctrl+A', run: later((now) => now.all()) }, null,
      { label: chosenFrames.peek().length > 1 ? `Delete ${chosenFrames.peek().length} frames` : 'Delete', icon: 'delete', key: 'Delete', danger: true, disabled: !has, run: later((now) => now.remove()) },
    ]);
  };
  const askLength = async (now: Actions): Promise<void> => {
    const usually = Math.round((now.steps[now.chosen[0]!]?.length ?? usual) * 1000);
    const answer = await ask({ title: now.chosen.length === 1 ? `How long frame ${now.chosen[0]} shows` : `How long each of the ${now.chosen.length} frames shows`, input: { label: 'Milliseconds', value: String(usually), check: (text) => (Number(text) > 0 ? null : 'A number above 0') }, buttons: [{ label: 'Change', value: 'yes', kind: 'primary' }] });
    if (answer != null) latest.current.setLength(now.chosen, Number(answer.value) / 1000);
  };
  /** The chosen pictures of the image, or else the one that comes after the last frame. */
  const more = (): void => {
    const picked = chosenPictures.peek().filter((each) => tools.rectOf(each) !== null);
    const after = all.all[(all.all.findIndex((each) => each === steps.at(-1)!.picture) + 1) % Math.max(all.all.length, 1)] ?? steps.at(-1)!.picture;
    can.add(picked.length > 0 ? picked : [after], steps.length);
  };
  const setEvents = (events: readonly AnimationEvent[]): void => { const { events: _old, ...rest } = animation; all.set(events.length === 0 ? rest : { ...rest, events }, 'Change events'); };
  return (
    <div class="film" onKeyDown={(event) => {
      const target = event.target as HTMLElement;
      if (target.closest('.row.events') || (target.tagName === 'BUTTON' && [' ', 'Enter'].includes(event.key)) || !frameKeys(event, can)) return;
      event.preventDefault();
      event.stopPropagation();
    }}>
      <div class="scroll">
        <div class="length" style={`width: ${end + 48}px`}>
          <div class="mono mut times" onPointerDown={(event) => { showFrame(frameUnder(event)); follow(event, (next) => showFrame(frameUnder(next)), () => {}); }}>
            {starts.map((start, each) => <span key={each} style={`width: ${widths[each]}px`}>{start.toFixed(digits)} s</span>)}
          </div>
          <div ref={list} class={`frames ${place === null ? '' : 'dragging'}`} role="listbox" aria-label="Frames" aria-multiselectable="true" tabIndex={0} onContextMenu={(event) => { event.preventDefault(); if (event.target === event.currentTarget) menu(event); }}>
            {steps.map(({ picture, length }, own) => {
              const rect = tools.rectOf(picture);
              const label = typeof picture === 'number' ? String(picture) : typeof picture === 'string' ? picture : '';
              return (
                <div
                  key={own} class={`frame ${chosen.includes(own) || (chosen.length === 0 && own === index && !isPlaying.value) ? 'selected' : ''}`} role="option" aria-selected={chosen.includes(own)} aria-label={`Frame ${own}`} data-frame={own} style={`width: ${widths[own]! - GAP}px`}
                  title={`${label === '' ? 'A piece of the image' : label}, ${seconds(length * 1000)} ms${rect === null ? '. This picture isn’t in the image any more' : ''}`}
                  onPointerDown={(event) => {
                    if ((event.target as Element).closest('.edge')) return;
                    // Several that are chosen can be dragged by any of them. A click without that chooses the one.
                    if (event.button === 0 && (event.shiftKey || event.ctrlKey || event.metaKey)) choose(own, event);
                    else if (!chosenFrames.peek().includes(own)) choose(own, { shiftKey: false });
                    showFrame(own);
                    if (event.button === 0) drag(event);
                  }}
                  onClick={(event) => { list.current!.focus({ preventScroll: true }); if (!isDragged.current && !event.shiftKey && !event.ctrlKey && !event.metaKey) choose(own, event); }}
                  onContextMenu={(event) => { event.preventDefault(); menu(event); }}
                >
                  <Cut picture={tools.picture} rect={rect} width={widths[own]! - GAP - 8} height={64} />
                  <span class="mono about"><span class="cut">{label}</span><span class="mut">{seconds(length * 1000)}ms</span></span>
                  <span class="edge" title="Drag to change how long it shows" onPointerDown={(event) => { event.preventDefault(); stretch(event, own); }} />
                </div>
              );
            })}
            <Button class="add" icon="add" title="Add frame (the one that is chosen in the image, or the next)" onClick={more} />
            {place !== null && <span class="mark" style={`left: ${(lefts[place] ?? end) - GAP / 2 - 1}px`} />}
          </div>
          <Events animation={animation} lefts={lefts} under={frameUnder} onChange={setEvents} />
          <span class="head-line" style={`left: ${lefts[index]!}px`} />
        </div>
      </div>
      <div class="mut">Drag frames from the sheet above to add them. Drag a frame edge to change how long it shows. Right-click the events row to add a sound or a script call.</div>
    </div>
  );
}

export function Cut({ picture, rect, width, height }: { picture: HTMLImageElement | null; rect: Rect | null; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (element === null || picture === null || rect === null) return;
    const scale = Math.min(width / rect.width, height / rect.height);
    [element.width, element.height] = [Math.max(Math.round(rect.width * scale), 1), Math.max(Math.round(rect.height * scale), 1)];
    const context = element.getContext('2d')!;
    context.imageSmoothingEnabled = false;
    context.drawImage(picture, rect.x, rect.y, rect.width, rect.height, 0, 0, element.width, element.height);
  }, [picture, rect?.x, rect?.y, rect?.width, rect?.height, width, height]);
  return rect === null ? <span class="gone">?</span> : <canvas ref={canvas} width={1} height={1} />;
}

// What happens at a frame

const wordsOf = ({ play, call, event }: AnimationEvent): string => (play !== undefined ? `play ${brief(nameOf(play), 24)}` : call !== undefined ? `call ${call}()` : `tell ${event ?? ''}`);
const kindOfEvent = ({ play, call }: AnimationEvent): string => (play !== undefined ? 'play' : call !== undefined ? 'call' : 'tell');

/** Words of about the same width as the browser writes them. */
const widthOf = (each: AnimationEvent): number => wordsOf(each).length * 7 + 18;

function Events({ animation, lefts, under, onChange }: { animation: AnimationDef; lefts: readonly number[]; under: (event: MouseEvent) => number; onChange: (events: readonly AnimationEvent[]) => void }) {
  const { events = [], frames } = animation;
  /** Those that would lie over each other go below each other. */
  const lanes: number[] = [];
  const places = new Map<number, number>();
  for (const [index, each] of [...events.entries()].sort(([, a], [, b]) => a.frame - b.frame)) {
    const left = lefts[Math.min(each.frame, frames.length - 1)]!;
    const found = lanes.findIndex((end) => end <= left);
    const lane = found < 0 ? lanes.length : found;
    lanes[lane] = left + widthOf(each) + 4;
    places.set(index, lane);
  }
  const add = (event: AnimationEvent): void => onChange([...events, event]);
  const isName = (text: string): string | null => (/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(text.trim()) ? null : 'A name as in code, such as onStep');
  const askCall = (value: string): Promise<string | null> => askName('Call a method of the script', 'Method of the node’s script', value, 'Call it', isName);
  const askEvent = (value: string): Promise<string | null> => askName('Tell listeners', 'What scripts hear with onEvent', value, 'Tell it');
  const adding = (frame: number): readonly MenuEntry[] => [
    { heading: `At frame ${frame}` },
    { label: 'Play a sound…', icon: 'audio', run: () => chooseFile('Sound', ['sound'], (play) => add({ frame, play })) },
    { label: 'Call a method of the script…', icon: 'script', run: () => void askCall('onStep').then((call) => { if (call !== null) add({ frame, call }); }) },
    { label: 'Tell listeners…', icon: 'event', run: () => void askEvent('step').then((event) => { if (event !== null) add({ frame, event }); }) },
  ];
  const edit = (index: number): void => {
    const { frame, play, call, event } = events[index]!;
    const set = (next: AnimationEvent): void => onChange(events.with(index, next));
    if (play !== undefined) chooseFile('Sound', ['sound'], (next) => set({ frame, play: next }));
    else if (call !== undefined) void askCall(call).then((next) => { if (next !== null) set({ frame, call: next }); });
    else void askEvent(event ?? '').then((next) => { if (next !== null) set({ frame, event: next }); });
  };
  const remove = (index: number): void => onChange(events.toSpliced(index, 1));
  return (
    <div class="row events" role="group" aria-label="Events" tabIndex={0} style={`height: ${Math.max(lanes.length, 1) * 20 + 4}px`}
      onContextMenu={(event) => { if (event.target instanceof HTMLButtonElement) return; event.preventDefault(); const frame = under(event); showFrame(frame); openMenu({ x: event.clientX, y: event.clientY }, adding(frame)); }}
      onKeyDown={(event) => { if (event.target !== event.currentTarget || event.key !== 'Enter') return; event.preventDefault(); event.stopPropagation(); openMenu(event.currentTarget, adding(now.peek())); }}>
      {!events.some((each) => (lefts[each.frame] ?? 0) < 58) && <span class="mut">Events</span>}
      {events.map((each, index) => (
        <button
          key={index} type="button" class={`mono step-event ${kindOfEvent(each)}`} title={`${wordsOf(each)} at frame ${each.frame}. Double-click to change it, drag it to another frame`} style={`left: ${lefts[Math.min(each.frame, frames.length - 1)]! + 8}px; top: ${places.get(index)! * 20 + 2}px`}
          onDblClick={() => edit(index)} onKeyDown={(event) => { const does = { Enter: edit, Delete: remove, Backspace: remove }[event.key]; if (does === undefined) return; event.preventDefault(); event.stopPropagation(); does(index); }}
          onContextMenu={(event) => { event.preventDefault(); openMenu({ x: event.clientX, y: event.clientY }, [{ label: 'Change…', icon: 'rename', run: () => edit(index) }, { label: 'Delete', icon: 'delete', key: 'Delete', danger: true, run: () => remove(index) }]); }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const button = event.currentTarget;
            button.setPointerCapture(event.pointerId);
            let to = each.frame;
            const move = (next: PointerEvent): void => { if (Math.abs(next.clientX - event.clientX) > 4) { to = under(next); button.style.left = `${lefts[to]! + 8}px`; } };
            button.addEventListener('pointermove', move);
            button.addEventListener('lostpointercapture', () => { button.removeEventListener('pointermove', move); if (to !== each.frame) onChange(events.with(index, { ...each, frame: to })); }, { once: true });
          }}
        >{wordsOf(each)}</button>
      ))}
    </div>
  );
}

// How it looks

/** Plays the animation as the game does, with all frames in the same scale and place. */
export function Preview({ tools, anchor, smooth = false, background }: { tools: OpenSheet; anchor: readonly [number, number]; smooth?: boolean; background: string }) {
  const { name, animation } = animationOf(tools)!;
  const { picture, rectOf } = tools;
  const [box, setBox] = useState({ width: 1, height: 1 });
  const size = useSize((width, height) => setBox({ width: Math.max(Math.floor(width), 1), height: Math.max(Math.floor(height), 1) }));
  const canvas = useRef<HTMLCanvasElement>(null);
  const way = useRef(1);
  const steps = stepsOf(animation);
  const { loop = true } = animation;
  const last = steps.length - 1;
  const index = Math.min(now.value, last);

  useEffect(() => {
    if (!isPlaying.value || last === 0) return;
    // One that stops is shown again after a while.
    const next = (): void => {
      if (loop === 'pingPong') {
        if (index + way.current < 0 || index + way.current > last) way.current *= -1;
        now.value = index + way.current;
      } else if (index < last || loop !== false) now.value = index < last ? index + 1 : 0;
      else timer = setTimeout(() => { now.value = 0; }, 700);
    };
    let timer = setTimeout(next, steps[index]!.length * 1000);
    return () => clearTimeout(timer);
  }, [index, isPlaying.value, animation]);

  const [ax, ay] = anchor;
  const before = loop === false || loop === 'pingPong' ? index - 1 : (index + last) % steps.length;
  useLayoutEffect(() => {
    const element = canvas.current!;
    [element.width, element.height] = [box.width, box.height];
    const context = element.getContext('2d')!;
    context.imageSmoothingEnabled = smooth;
    const rects = steps.map((each) => rectOf(each.picture));
    const known = rects.filter((rect) => rect !== null);
    if (known.length === 0) return;
    const edge = (run: (rect: Rect) => number): number => Math.max(...known.map(run));
    const [left, right, top, bottom] = [edge(({ width }) => ax * width), edge(({ width }) => (1 - ax) * width), edge(({ height }) => ay * height), edge(({ height }) => (1 - ay) * height)];
    const fit = Math.min((box.width - 8) / (left + right), (box.height - 24) / (top + bottom));
    const scale = fit >= 1 ? Math.floor(fit) : Math.max(fit, 0.01);
    const [x, y] = [box.width / 2 + ((left - right) / 2) * scale, box.height / 2 + ((top - bottom) / 2) * scale];
    const draw = (rect: Rect | null | undefined, alpha: number): void => {
      if (!rect) return;
      context.globalAlpha = alpha;
      // Cut out first, since smoothing would mix in the pixels of the frame beside it.
      const cut = new OffscreenCanvas(rect.width, rect.height);
      cut.getContext('2d')!.drawImage(picture, -rect.x, -rect.y);
      context.drawImage(cut, Math.round(x - ax * rect.width * scale), Math.round(y - ay * rect.height * scale), Math.round(rect.width * scale), Math.round(rect.height * scale));
    };
    if (isOnion.value && steps.length > 1) draw(rects[before], 0.35);
    draw(rects[index], 1);
  });
  return (
    <div ref={size} class="preview" style={`background: ${background}`} title={`Frame ${index}`}>
      <canvas ref={canvas} role="img" aria-label={`Preview of ${name}`} width={1} height={1} />
      <Button small flat icon="onion" on={isOnion.value} title="Onion skin: shows the frame before faintly behind this one" onClick={() => { isOnion.value = !isOnion.value; }} />
    </div>
  );
}
