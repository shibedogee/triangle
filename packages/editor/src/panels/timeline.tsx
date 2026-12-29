/** Animations of any property: tracks with keys, a playhead, and what the chosen key says. */
import { batch, signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { durationOf, Easing, kindOfTrack, type TimelineAnimation, type TimelineEvent, type TimelineTrack, type TimelineValue } from 'triangle/editor';
import { type Field, PARTS, typeOf } from '../parts.ts';
import { type EditNode, findNode, freeName, isEqual, nearName, walk } from '../project/nodes.ts';
import { active, askName, editDef, kept, project, select, written } from '../state.ts';
import { exposedOf } from '../scripts/build.ts';
import { animatables, readValue } from '../scene/animatable.ts';
import { chooseFile, fieldOf, FieldRow, FileField, type SetValue } from '../scene/fields.tsx';
import { inheritedDef } from '../scene/prefabs.ts';
import {
  addKey, animation, animationName, animations, chosen, EVENTS, hasKeyAt, isChosen, isPlaying, isRecording, isShown, owner, removeChosen,
  setAnimation, setAnimations, showAnimation, snapped, snapStep, targetOf, time, togglePlay, valueNow, wholeDef, withCopiedKeys, withMovedKeys, withTrackKey, withoutKeys,
} from '../scene/timeline.ts';
import { Button, Empty, NumberField, Row, Select, TextField, useSize } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { type Choice, openMenu, pick } from '../ui/overlays.tsx';

const NAMES = 190;
/** 1 shows the whole animation. */
const zoom = kept('timelineZoom', 1);
const width = signal(600);

export function TimelineDock() {
  const node = active.value;
  if (owner.value === null) {
    const inherited = node === null ? undefined : inheritedDef(node).timeline;
    return (
      <Empty title={inherited === undefined ? 'No timeline' : 'The timeline is in the prefab'}>
        <span>{inherited !== undefined ? 'Open the prefab to change its animations.' : node === null ? 'Select a node to animate it and those below it.' : 'A timeline changes places, colors, texts and more over time, of this node and of others.'}</span>
        {node !== null && inherited === undefined && <Button kind="primary" icon="timeline" onClick={() => { editDef(node.id, 'Add Timeline', (def) => ({ ...def, timeline: {} })); void newAnimation(); }}>Give {node.def.name} a timeline</Button>}
      </Empty>
    );
  }
  return (
    <div style="display: flex; flex: 1; min-height: 0">
      <div style="flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column">
        <Toolbar />
        {animation.value === null ? <Empty title="No animations"><span>Animations change properties of {owner.value.def.name} and of other nodes over time.</span><Button icon="add" kind="primary" onClick={() => void newAnimation()}>Animation</Button></Empty> : <Lanes animation={animation.value} />}
      </div>
      {animation.value !== null && <ChosenKey animation={animation.value} />}
    </div>
  );
}

const nameCheck = (own: string | null) => (text: string): string | null =>
  text.trim() === '' ? 'It needs a name' : text.trim() !== own && Object.hasOwn(animations.peek(), text.trim()) ? 'There is one with this name' : null;

async function newAnimation(): Promise<void> {
  const names = Object.keys(animations.peek());
  const wanted = await askName('New animation', 'Name, as scripts play it', freeName('move', names), 'Add', nameCheck(null));
  if (wanted === null) return;
  setAnimations('Add animation', (all) => ({ ...all, [wanted]: { duration: 1, tracks: [] } }));
  showAnimation(wanted);
}

function Toolbar() {
  const [name, shown] = [animationName.value, animation.value];
  const setAutoplay = (next: string | undefined): void => editDef(owner.peek()!.id, 'Change what starts by itself', (def) => { const { autoplay: _old, ...rest } = def.timeline!; return { ...def, timeline: next === undefined ? rest : { ...rest, autoplay: next } }; });
  const starts = owner.value!.def.timeline!.autoplay;
  const more = (button: Element): void => openMenu(button, [
    { label: 'Starts by itself', checked: starts === name, run: () => setAutoplay(starts === name ? undefined : name!) },
    { label: 'Rename…', icon: 'rename', run: () => void askName('Rename animation', 'Name', name!, 'Rename', nameCheck(name)).then((next) => {
      if (next === null || next === name) return;
      batch(() => {
        editDef(owner.peek()!.id, 'Rename animation', (def) => ({ ...def, timeline: { ...def.timeline, ...(starts === name && { autoplay: next }), animations: Object.fromEntries(Object.entries(def.timeline!.animations!).map(([each, value]) => [each === name ? next : each, value])) } }));
        showAnimation(next);
      });
    }) },
    { label: 'Duplicate', icon: 'duplicate', run: () => { const next = freeName(name!, Object.keys(animations.peek())); setAnimations('Duplicate animation', (all) => ({ ...all, [next]: all[name!]! })); showAnimation(next); } },
    null,
    { label: 'Delete', icon: 'delete', danger: true, run: () => batch(() => {
      if (starts === name) setAutoplay(undefined);
      setAnimations('Delete animation', (all) => { const { [name!]: _old, ...others } = all; return others; });
    }) },
  ]);
  const length = shown === null ? 0 : durationOf(shown);
  return (
    <div class="row" style="flex: none; padding: 4px 10px; flex-wrap: wrap; border-bottom: 1px solid var(--line)">
      <span class="cut mut" style="max-width: 120px"><a title="Select the node with this timeline" onClick={() => select([owner.peek()!.id])}>{owner.value!.def.name}</a></span>
      {name !== null && <span style="width: 120px"><Select label="Animation of the timeline" value={name} options={Object.keys(animations.value)} onChange={showAnimation} /></span>}
      {name !== null && <Button small flat icon="add" title="New animation" onClick={() => void newAnimation()} />}
      {shown !== null && (
        <>
          <Button small flat icon="more" title="More about this animation" onClick={(event) => more(event.currentTarget)} />
          <Button small flat icon="to-start" title="Back to the start" onClick={() => batch(() => { isPlaying.value = false; time.value = 0; })} />
          <Button small icon={isPlaying.value ? 'pause' : 'play'} on={isPlaying.value} title="Play it here (Space in the timeline)" onClick={togglePlay}>{isPlaying.value ? 'Pause' : 'Play'}</Button>
          <span style="width: 64px"><NumberField label="Time" unit="s" step={0.05} min={0} value={time.value} onChange={(value) => batch(() => { isPlaying.value = false; time.value = Math.min(value ?? 0, length); })} /></span>
          <span class="mut">of</span>
          <span style="width: 64px"><NumberField label="Duration" unit="s" step={0.1} min={0.01} value={length} onChange={(value, dragging) => setAnimation('Change duration', (each) => { const { duration: _old, ...rest } = each; return value === null ? rest : { ...rest, duration: value }; }, dragging ? 'timeline.duration' : null)} /></span>
          <span style="width: 96px"><Select label="At the end" value={String(shown.loop ?? false)} options={[{ value: 'false', label: 'Stops' }, { value: 'true', label: 'Starts over' }, { value: 'pingPong', label: 'Goes back' }]} onChange={(value) => setAnimation('Change loop', (each) => { const { loop: _old, ...rest } = each; return value === 'false' ? rest : { ...rest, loop: value === 'pingPong' ? value : true }; })} /></span>
          <Button small icon="record" on={isRecording.value} title="Each change in the scene and the inspector makes a key at the playhead, also for what has no track yet" onClick={() => { isRecording.value = !isRecording.value; }}>Record</Button>
          <Button small icon="add" onClick={() => void chooseTrack()}>Track</Button>
          <span class="grow" />
          <span class="row" style="padding: 0; flex: none">
            <span class="mut">Snap</span><span style="width: 58px"><NumberField label="Snap keys to" unit="s" step={0.01} min={0} value={snapStep.value} onChange={(value) => { snapStep.value = value ?? 0; }} /></span>
            <Button small flat icon="zoom-out" title="Show more of it" disabled={zoom.value <= 1} onClick={() => { zoom.value = Math.max(zoom.value / 1.5, 1); }} />
            <Button small flat icon="zoom-in" title="Look closer (Ctrl+wheel)" onClick={() => { zoom.value = Math.min(zoom.value * 1.5, 40); }} />
          </span>
        </>
      )}
    </div>
  );
}

/** Offers what can be animated about the selected node, the one with the timeline, and those below it. */
async function chooseTrack(): Promise<void> {
  const from = owner.peek()!;
  const near = [...new Set([active.peek(), from, ...[...walk(from.children)].map(({ node }) => node)])].filter((node): node is EditNode => node !== null).map((node) => findNode(written.peek()!.nodes, node.id)).filter((node) => node !== null).slice(0, 80);
  const lists = await Promise.all(near.map(async (node): Promise<Choice[]> => {
    const whole = wholeDef(node);
    const group = node.id === from.id ? `${node.def.name} (this timeline’s node)` : node.def.name;
    const has = (property: string): boolean => animation.peek()!.tracks.some((track) => track.property === property && targetOf(written.peek()!.nodes, from.id, track).node?.id === node.id);
    const known = animatables(whole).filter(({ property }) => !has(property)).flatMap((what): Choice[] => {
      const value = readValue(what, node.def, inheritedDef(node));
      const { part, field: { label } } = what;
      return value === undefined ? [] : [{ label, icon: part === null ? 'node' : PARTS[part].icon, about: part === null ? node.def.name : `${PARTS[part].label} of ${node.def.name}`, group, run: () => addKey(node.id, what, value) }];
    });
    const file = whole.script?.file;
    const fields = file === undefined ? [] : await exposedOf(file).catch(() => []);
    const own = fields.flatMap(({ name, options, first, read }): Choice[] => {
      const field = fieldOf(name, options, first);
      const value = read(whole.script!.props?.[name]) ?? first;
      const isPlain = ['number', 'string', 'boolean'].includes(typeof value) || (Array.isArray(value) && value.length === 2);
      if (has(name) || !isPlain || ['file', 'node', 'font', 'animation'].includes(field.kind)) return [];
      return [{ label: field.label, icon: 'node-script', about: `Script of ${node.def.name}`, group, run: () => addKey(node.id, { property: name, part: null, key: name, field }, value as TimelineValue) }];
    });
    return [...known, ...own];
  }));
  pick('Property to animate', [...lists.flat(), { label: 'Another property…', icon: 'rename', about: 'By the name that scripts have for it', group: 'Anything else', run: () => void otherTrack() }]);
}

/** For what the editor has no list of. */
async function otherTrack(): Promise<void> {
  const node = active.peek() ?? owner.peek()!;
  const property = await askName(`Property of ${node.def.name}`, 'As scripts write it after the node, such as body.angularVelocity', '', 'Next', (text) => (/^[\p{L}_$][\p{L}\d_$]*(\.[\p{L}_$][\p{L}\d_$]*)*$/u.test(text.trim()) ? null : 'This is no name of a property'));
  if (property === null) return;
  const value = await askName(property, 'Its value now: a number, "text", #RRGGBB, true, false or [x, y]', '0', 'Add', (text) => (readPlain(text) === null ? 'This is no value for a key' : null));
  if (value !== null) addKey(node.id, { property, part: null, key: property, field: { key: property, label: property, kind: 'text' } }, readPlain(value)!);
}

function readPlain(text: string): TimelineValue | null {
  const plain = text.trim();
  if (/^#[0-9a-f]{6}$/i.test(plain)) return plain.toUpperCase();
  try {
    const value = JSON.parse(plain) as unknown;
    if (['number', 'string', 'boolean'].includes(typeof value)) return value as TimelineValue;
    if (Array.isArray(value) && value.length === 2 && value.every((each) => typeof each === 'number')) return value as unknown as TimelineValue;
  } catch { /* Then it is none. */ }
  return null;
}

/** How the values of a track are shown and changed. */
function fieldFor(track: TimelineTrack, known: Field | undefined): Field {
  const shared = { key: 'value', label: 'Value' };
  if (known !== undefined) {
    const { default: _first, when: _when, tip: _tip, ...rest } = known;
    return { ...rest, ...shared };
  }
  const [{ value }] = track.keys as readonly [TimelineTrack['keys'][number]];
  if (typeof value === 'number') return { ...shared, kind: 'number' };
  if (typeof value === 'boolean') return { ...shared, kind: 'boolean' };
  if (typeof value === 'object') return { ...shared, kind: 'pair' };
  return { ...shared, kind: /^#[0-9a-f]{6}$/i.test(value) ? 'color' : 'text' };
}

const STEPS = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60];

function Lanes({ animation: shown }: { animation: TimelineAnimation }) {
  const size = useSize((wide) => { width.value = wide; });
  const scroller = useRef<HTMLDivElement>(null);
  const length = durationOf(shown);
  const last = Math.max(length, ...shown.tracks.map(({ keys }) => keys.at(-1)!.time), ...(shown.events ?? []).map((event) => event.time), 0.1);
  // Some room behind the end, for keys that shall go there.
  const scale = (Math.max(width.value - NAMES - 28, 80) / last) * zoom.value;
  const x = (seconds: number): number => 10 + seconds * scale;
  const total = NAMES + x(last) + 18;
  const step = STEPS.find((each) => each * scale >= 52) ?? 120;
  const ticks = Array.from({ length: Math.floor(last / step + 1e-6) + 1 }, (_, index) => index * step);
  const secondsAt = (event: MouseEvent, lane: Element): number => Math.max((event.clientX - lane.getBoundingClientRect().left - 10) / scale, 0);
  const scrub = (event: PointerEvent, lane: Element): void => batch(() => {
    isPlaying.value = false;
    const wanted = secondsAt(event, lane);
    time.value = Math.min(event.altKey ? wanted : snapped(wanted), length);
  });
  const nodes = written.value!.nodes;
  const from = owner.value!;
  const addEvent = (at: number, event: Omit<TimelineEvent, 'time'>): void => batch(() => {
    setAnimation('Add event', (each) => ({ ...each, events: [...(each.events ?? []), { time: at, ...event }].sort((a, b) => a.time - b.time) }));
    chosen.value = [{ track: EVENTS, time: at }];
  });
  const eventMenu = (at: { x: number; y: number } | Element, seconds: number): void => openMenu(at, [
    { label: 'Play a sound…', icon: 'audio', run: () => chooseFile('Sound', ['sound'], (play) => addEvent(seconds, { play })) },
    { label: 'Call a method of the script', icon: 'script', run: () => addEvent(seconds, { call: 'onStep' }) }, { label: 'Tell listeners', icon: 'event', run: () => addEvent(seconds, { event: 'step' }) },
  ]);
  /** What the mouse does between the keys of a lane. */
  const lane = (onNew: (seconds: number, event: MouseEvent) => void) => ({
    class: 'keys',
    onPointerDown: (event: PointerEvent & { currentTarget: Element }) => { if (event.target === event.currentTarget && event.button === 0) { chosen.value = []; scrub(event, event.currentTarget); } },
    onDblClick: (event: MouseEvent & { currentTarget: Element }) => { if (event.target === event.currentTarget) onNew(snapped(secondsAt(event, event.currentTarget)), event); },
  });
  return (
    <div ref={size} style="flex: 1; min-height: 0; display: flex">
      <div
        ref={scroller} class="scroll" onWheel={(event) => {
          if (!event.ctrlKey && !event.metaKey) return;
          event.preventDefault();
          zoom.value = Math.min(Math.max(zoom.value * (event.deltaY < 0 ? 1.2 : 1 / 1.2), 1), 40);
        }}
      >
        <div class="lanes" role="group" aria-label="Tracks" tabIndex={0} style={`width: ${total}px; min-height: 100%`} onKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement) return;
          const by = snapStep.value || 0.01;
          if (event.key === 'Delete' || event.key === 'Backspace') removeChosen();
          else if (event.key === ' ') togglePlay();
          else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') time.value = Math.min(snapped(time.value + (event.key === 'ArrowLeft' ? -by : by)), length);
          else if (event.key === 'Home') time.value = 0;
          else if (event.key === 'End') time.value = length;
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}>
          <div class="lane ruler">
            <span class="name mut">Seconds</span>
            <div class="keys" role="slider" aria-label="Playhead" aria-valuenow={time.value} aria-valuemin={0} aria-valuemax={length}
              onPointerDown={(event) => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); scrub(event, event.currentTarget); }}
              onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event, event.currentTarget); }}>
              {ticks.map((at) => <span key={at} class="tick" style={`left: ${x(at)}px`}>{Number(at.toFixed(2))}</span>)}
            </div>
          </div>
          <div class={`lane ${chosen.value.some(({ track }) => track === EVENTS) ? 'selected' : ''}`}>
            <span class="name mut"><Icon name="event" size={14} /><span class="grow">Events</span><Button small flat icon="add" title="Add an event at the playhead" onClick={(event) => eventMenu(event.currentTarget, snapped(time.peek()))} /></span>
            <div {...lane((at, event) => eventMenu({ x: event.clientX, y: event.clientY }, at))}>{[...new Set((shown.events ?? []).map((event) => event.time))].map((at) => <Key key={at} track={EVENTS} at={at} left={x(at)} scale={scale} />)}</div>
          </div>
          {shown.tracks.map((track, index) => {
            const { node, what } = targetOf(nodes, from.id, track);
            const label = what?.field.label ?? track.property;
            const isAt = hasKeyAt(track, time.value);
            const another = (): void => pick('Node to animate', [...walk(nodes)].map(({ node: each }) => ({ label: each.def.name, icon: typeOf(each.def).icon, about: each.id === from.id ? 'The node with the timeline' : '', run: () => setAnimation('Change node of track', (all) => ({ ...all, tracks: all.tracks.with(index, retarget(track, each, from)) })) })));
            return (
              <div key={`${track.node}:${track.property}`} class={`lane ${chosen.value.some((each) => each.track === index) ? 'selected' : ''}`}>
                <span class="name" title={node === null ? `There is no node ${track.node}. Click to choose another` : `${track.node ?? node.def.name}: ${track.property}`}>
                  <a class="cut grow" style={node === null ? 'color: var(--bad-text)' : 'color: inherit'} onClick={() => { if (node !== null) select([node.id]); else another(); }}><span class="mut">{node === null ? `${track.node}?` : node.def.name}</span> {label}</a>
                  <button type="button" class={`key-mark ${isAt ? 'on' : ''}`} aria-label={`Key for ${label} of ${track.node ?? from.def.name}`} title={isAt ? 'Take this key out' : 'Key at the playhead'} onClick={() => setAnimation(isAt ? 'Remove key' : 'Add key', (each) => (isAt ? withoutKeys(each, [{ track: index, time: time.peek() }]) : { ...each, tracks: each.tracks.with(index, withTrackKey(track, time.peek(), valueNow(track, time.peek()))) }))}><Icon name={isAt ? 'key' : 'key-empty'} size={14} /></button>
                  <Button small flat icon="more" title="More about this track" onClick={(event) => openMenu(event.currentTarget, [
                    { label: 'Choose all keys', icon: 'select-all', run: () => { chosen.value = track.keys.map((key) => ({ track: index, time: key.time })); } },
                    { label: 'Another node…', icon: 'node', run: another },
                    null, { label: 'Delete the track', icon: 'delete', danger: true, run: () => batch(() => { chosen.value = []; setAnimation('Delete track', (each) => ({ ...each, tracks: each.tracks.toSpliced(index, 1) })); }) },
                  ])} />
                </span>
                <div {...lane((at) => batch(() => { setAnimation('Add key', (each) => ({ ...each, tracks: each.tracks.with(index, withTrackKey(track, at, valueNow(track, at))) })); chosen.value = [{ track: index, time: at }]; time.value = Math.min(at, length); }))}>
                  {kindOfTrack(track) !== 'step' && track.keys.slice(1).map((key, before) => (isEqual(key.value, track.keys[before]!.value) || track.keys[before]!.ease === 'hold' ? null : <span key={`s${key.time}`} class="span" style={`left: ${x(track.keys[before]!.time)}px; width: ${(key.time - track.keys[before]!.time) * scale}px`} />))}
                  {track.keys.map((key) => <Key key={key.time} track={index} at={key.time} left={x(key.time)} scale={scale} />)}
                </div>
              </div>
            );
          })}
          {shown.tracks.length === 0 && <div class="row mut" style="position: sticky; left: 0; width: max-content">Add a track, press <Icon name="key-empty" size={12} /> beside a setting in the inspector, or turn on Record and change something in the scene.</div>}
          <span class="past" style={`left: ${NAMES + 1 + x(length)}px`} />
          <span class="playhead" style={`left: ${NAMES + x(time.value)}px`} />
        </div>
      </div>
    </div>
  );
}

function retarget({ node: _old, ...track }: TimelineTrack, to: EditNode, from: EditNode): TimelineTrack {
  return to.id === from.id ? track : { node: nearName(written.peek()!.nodes, from.id, to.id), ...track };
}

/** Moves the chosen keys with the mouse. The page is told and not the key, which is another one at each new time. */
function dragKeys(event: PointerEvent, at: number, scale: number): void {
  const start = animation.peek()!;
  const list = chosen.peek();
  const first = Math.min(...list.map((each) => each.time));
  const { clientX, pointerId } = event;
  let by = 0;
  const move = (next: PointerEvent): void => {
    if (next.pointerId !== pointerId || (by === 0 && Math.abs(next.clientX - clientX) < 4)) return;
    const wanted = at + (next.clientX - clientX) / scale;
    const now = Math.max((next.altKey ? Number(wanted.toFixed(3)) : snapped(wanted)) - at, -first);
    if (now === by) return;
    by = now;
    batch(() => {
      setAnimation('Move keys', () => withMovedKeys(start, list, by), 'timeline.keys');
      chosen.value = list.map((each) => ({ ...each, time: Number((each.time + by).toFixed(4)) }));
    });
  };
  const end = (last: PointerEvent): void => {
    if (last.pointerId !== pointerId) return;
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    project.peek()?.history.seal();
    // A click shows how the scene is at the key.
    if (by === 0 && !last.shiftKey) time.value = Math.min(at, durationOf(start));
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
}

function Key({ track, at, left, scale }: { track: number; at: number; left: number; scale: number }) {
  const isOn = isChosen(chosen.value, track, at);
  const choose = (): void => { if (!isOn) chosen.value = [{ track, time: at }]; };
  return (
    <button
      type="button" class={`key ${track === EVENTS ? 'event' : ''} ${isOn ? 'selected' : ''}`} style={`left: ${left}px`} aria-label={`${track === EVENTS ? 'Event' : 'Key'} at ${at} s`} title={`${at} s. Drag to move it, Shift+click for more than one`} aria-pressed={isOn}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        isPlaying.value = false;
        if (event.shiftKey) chosen.value = isOn ? chosen.value.filter((each) => !isChosen([each], track, at)) : [...chosen.value, { track, time: at }];
        else choose();
        if (isChosen(chosen.value, track, at)) dragKeys(event, at, scale);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        choose();
        openMenu({ x: event.clientX, y: event.clientY }, [
          { label: 'Copy to the playhead', icon: 'copy', run: () => setAnimation('Copy keys', (each) => withCopiedKeys(each, chosen.peek(), time.peek())) },
          { label: 'Delete', icon: 'delete', key: 'Delete', danger: true, run: () => void removeChosen() },
        ]);
      }}
    />
  );
}

const EASES = Object.keys(Easing);
const EASE_LABELS: Readonly<Record<string, string>> = { linear: 'evenly', hold: 'not until the next' };

/** What the key or event says that was chosen last. */
function ChosenKey({ animation: shown }: { animation: TimelineAnimation }) {
  const now = chosen.value.at(-1);
  if (now === undefined || !isShown.value) return null;
  const count = chosen.value.length;
  const seconds = (
    <Row label="Time"><NumberField label="Time of the key" unit="s" step={snapStep.value || 0.01} min={0} value={now.time} onChange={(value, dragging) => {
      const by = Math.max((value ?? 0) - now.time, -Math.min(...chosen.value.map((each) => each.time)));
      batch(() => { setAnimation('Move keys', (each) => withMovedKeys(each, chosen.peek(), by), dragging ? 'timeline.time' : null); chosen.value = chosen.value.map((each) => ({ ...each, time: Number((each.time + by).toFixed(4)) })); });
    }} /></Row>
  );
  const head = (title: string) => <div class="head" style="border: 0"><span class="grow">{count > 1 ? `${count} keys` : title}</span><Button small flat icon="close" title="Take it out (Delete)" onClick={() => void removeChosen()} /></div>;
  const box = 'width: 250px; flex: none; border-left: 1px solid var(--line)';
  if (now.track === EVENTS) {
    const events = shown.events ?? [];
    return (
      <div class="scroll" style={`${box}; flex: none`}>
        {head('Event')}{seconds}
        {events.map((each, index) => Math.abs(each.time - now.time) < 1e-4 && <EventRow key={index} event={each} onChange={(next) => setAnimation('Change event', (all) => ({ ...all, events: next === null ? all.events!.toSpliced(index, 1) : all.events!.with(index, next) }), null)} />)}
      </div>
    );
  }
  const track = shown.tracks[now.track];
  const index = track?.keys.findIndex((key) => Math.abs(key.time - now.time) < 1e-4) ?? -1;
  if (track === undefined || index < 0) return null;
  const key = track.keys[index]!;
  const { what, node } = targetOf(written.value!.nodes, owner.value!.id, track);
  const whole = node === null ? null : wholeDef(node);
  const ease = (each: string): { value: string; label: string } => ({ value: each, label: EASE_LABELS[each] ?? each });
  return (
    <div class="scroll" style={`${box}; flex: none`}>
      {head(what?.field.label ?? track.property)}{seconds}
      <KeyValue track={track} value={key.value} known={what?.field} sheet={whole?.sprite?.texture} script={what === null ? whole?.script?.file : undefined} onChange={(value, drag) => { if (value !== undefined) setAnimation('Change key', (each) => ({ ...each, tracks: each.tracks.with(now.track, withTrackKey(each.tracks[now.track]!, now.time, value as TimelineValue)) }), drag && 'timeline.value'); }} />
      {kindOfTrack(track) !== 'step' && (
        <>
          <Row label="Goes on" title="How it changes from here to the next key"><Select label="Goes on" value={key.ease ?? 'linear'} options={[ease('linear'), ease('hold'), ...EASES.filter((each) => each !== 'linear').map(ease)]} onChange={(value) => {
            const list = chosen.peek();
            setAnimation('Change easing', (each) => ({ ...each, tracks: each.tracks.map((one, at) => ({ ...one, keys: one.keys.map((other) => {
              if (!isChosen(list, at, other.time)) return other;
              const { ease: _old, ...rest } = other;
              return value === 'linear' ? rest : { ...rest, ease: value as NonNullable<typeof key.ease> };
            }) })) }));
          }} /></Row>
          <EaseCurve ease={key.ease ?? 'linear'} />
        </>
      )}
    </div>
  );
}

function KeyValue({ track, value, known, sheet, script, onChange }: { track: TimelineTrack; value: TimelineValue; known: Field | undefined; sheet: string | undefined; script: string | undefined; onChange: SetValue }) {
  const [own, setOwn] = useState<Field | undefined>(undefined);
  const { property } = track;
  useEffect(() => {
    setOwn(undefined);
    if (script === undefined) return;
    let isOver = false;
    exposedOf(script).then((fields) => {
      const found = fields.find(({ name }) => name === property);
      if (!isOver && found !== undefined) setOwn(fieldOf(found.name, found.options, found.first));
    }, () => { /* The inspector says what is wrong with the script. */ });
    return () => { isOver = true; };
  }, [script, property]);
  return <FieldRow field={fieldFor(track, known ?? own)} value={value} sheet={sheet} onChange={onChange} />;
}

function EaseCurve({ ease }: { ease: string }) {
  if (ease === 'hold') return null;
  const curve = Easing[ease as keyof typeof Easing];
  const points = Array.from({ length: 41 }, (_, index) => `${(index / 40) * 80 + 4},${(1 - curve(index / 40)) * 34 + 11}`).join(' ');
  return <div class="row" style="padding-left: 106px"><svg width="88" height="56" role="img" aria-label={`The curve ${ease}`} style="background: var(--well); border: 1px solid var(--line); border-radius: 4px"><polyline points={points} fill="none" stroke="var(--accent)" stroke-width="1.5" /></svg></div>;
}

function EventRow({ event, onChange }: { event: TimelineEvent; onChange: (next: TimelineEvent | null) => void }) {
  const { time: at } = event;
  return (
    <div class="row">
      {event.play !== undefined ? <FileField label="Sound" kinds={['sound']} value={event.play} onChange={(play) => onChange(play === undefined ? null : { time: at, play })} />
        : event.call !== undefined ? <><span class="mut" title="A method of the script of the node with the timeline">calls</span><TextField mono label="Method" value={event.call} onChange={(call) => onChange(call.trim() === '' ? null : { time: at, call: call.trim() })} /></>
          : <><span class="mut" title="For timeline.onEvent in scripts">tells</span><TextField mono label="Event" value={event.event ?? ''} onChange={(name) => onChange(name.trim() === '' ? null : { time: at, event: name.trim() })} /></>}
    </div>
  );
}
