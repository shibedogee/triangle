/** Regions of a clip: the lane above its sound wave, where they are marked and moved, and their settings beside it. */
import { signal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import type { ClipDef, RegionSpan } from 'triangle/editor';
import { isRegionOn, placeOf, playing, tempoMapOf, toggleRegion } from '../play/clips.ts';
import { addRegion, colorOf, renamed, renameInNodes, type Regions, rowsOf, SHORTEST, snapped, tidy, withRegions } from '../project/regions.ts';
import { betterEnd, seamOf, type Sound, withoutPause } from '../project/seam.ts';
import { withKey } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { attempt, project, toast } from '../state.ts';
import { Button, ColorField, NumberField, Row, TextField } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { openMenu } from '../ui/overlays.tsx';

/** The region whose settings are shown. */
export const chosenRegion = signal<{ readonly clip: string; readonly name: string } | null>(null);
/** Whether what is played here begins again at its end. */
export const looping = signal(false);
/** The clip that is shown, once it was read. */
export const shownSound = signal<{ readonly clip: string; readonly sound: Sound } | null>(null);

type Change = (next: ClipDef, key?: string | null) => void;

interface Props {
  readonly path: string;
  readonly def: ClipDef;
  readonly onChange: Change;
}

const NONE: Regions = {};

/** The name of the chosen region of a clip, if it has it. */
export const chosenOf = (path: string, { regions = NONE }: ClipDef): string | null => {
  const chosen = chosenRegion.value;
  return chosen?.clip === path && Object.hasOwn(regions, chosen.name) ? chosen.name : null;
};

const play = (path: string, name: string, from?: number): void => void attempt('Could not play it', () => toggleRegion(path, name, looping.peek(), from));

function remove({ path, def, onChange }: Props, name: string): void {
  if (isRegionOn(path, name)) play(path, name);
  onChange(withRegions(def, withKey(def.regions!, name, undefined)));
}

/** Marks a part of the clip, and lets its name be typed. */
export function mark({ path, def, onChange }: Props, span: RegionSpan): void {
  const added = addRegion(def, span);
  onChange(added.def);
  chosenRegion.value = { clip: path, name: added.name };
  nameIt();
}

const nameIt = (): void => void requestAnimationFrame(() => {
  const field = document.querySelector<HTMLInputElement>('.region-settings input');
  field?.focus();
  field?.select();
});

const menuOf = (props: Props, name: string) => [
  { label: isRegionOn(props.path, name) ? 'Pause' : 'Play', icon: 'play' as const, run: () => play(props.path, name) },
  { label: 'Rename', icon: 'rename' as const, run: () => { chosenRegion.value = { clip: props.path, name }; nameIt(); } },
  null,
  { label: 'Delete', icon: 'delete' as const, danger: true, run: () => remove(props, name) },
];

// The lane

/** Pixels from which on something is close enough to go there, and that the mouse can move in a click. */
const [CLOSE, CLICK] = [6, 3];
const ROW = 20;

/** What is dragged: an end, all of a region, or one that is new. `by` is how far beside its start it was taken. */
interface Drag {
  readonly kind: 'from' | 'to' | 'all' | 'new';
  readonly x: number;
  readonly at: number;
  /** Empty until a new one is more than a click. */
  name: string;
  readonly span: RegionSpan;
  moved: boolean;
}

export function RegionLane({ path, def, onChange, duration, width }: Props & { readonly duration: number; readonly width: number }) {
  const { regions = NONE } = def;
  const lane = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  /** The region that was pressed last. The lane hears of a double click on it, as it catches the mouse. */
  const pressed = useRef('');
  const { rows, count } = rowsOf(regions);
  const chosen = chosenOf(path, def);
  const inside = (time: number): number => Math.min(Math.max(time, 0), duration);
  const timeAt = (x: number): number => { const { left, width } = lane.current!.getBoundingClientRect(); return ((x - left) / width) * duration; };
  /** To the beats, the ends of the others, and the line. */
  const snap = (time: number, own: string, isFree: boolean): number => {
    if (isFree) return time;
    const tempo = tempoMapOf(def);
    const beats = tempo === null ? [] : [-1, 0, 1].map((by) => tempo.timeOf(Math.round(tempo.beatAt(time)) + by));
    const others = Object.entries(regions).flatMap(([name, { from, to }]) => (name === own ? [] : [from, to]));
    return snapped(time, [0, duration, placeOf(path), ...beats, ...others].filter((each) => each >= 0 && each <= duration), (CLOSE / width) * duration);
  };
  const set = (name: string, span: RegionSpan, key: string | null): void => onChange({ ...def, regions: { ...regions, [name]: { ...regions[name]!, ...tidy(span) } } }, key);
  /** All of it, as far as there is room. */
  const move = ({ from, to }: RegionSpan, by: number): RegionSpan => { const most = Math.min(Math.max(by, -from), duration - to); return { from: from + most, to: to + most }; };

  const follow = (now: Drag, event: PointerEvent): void => {
    if (!(now.moved ||= Math.abs(event.clientX - now.x) > CLICK)) return;
    const time = inside(timeAt(event.clientX));
    const { from, to } = now.span;
    const at = snap(time, now.name, event.altKey);
    if (now.kind === 'new') {
      const start = snap(now.at, now.name, event.altKey);
      if (Math.abs(at - start) < SHORTEST) return;
      const span = { from: Math.min(start, at), to: Math.max(start, at) };
      if (now.name !== '') return set(now.name, span, 'region');
      const added = addRegion(def, span);
      now.name = added.name;
      onChange(added.def, 'region');
      chosenRegion.value = { clip: path, name: added.name };
    } else if (now.kind === 'all') {
      const free = move(now.span, timeAt(event.clientX) - now.at);
      // Whichever of its ends is close to something goes there.
      const [first, last] = [snap(free.from, now.name, event.altKey) - free.from, snap(free.to, now.name, event.altKey) - free.to];
      set(now.name, move(free, first === 0 || (last !== 0 && Math.abs(last) < Math.abs(first)) ? last : first), 'region');
    } else set(now.name, now.kind === 'from' ? { from: Math.min(at, to - SHORTEST), to } : { from, to: Math.max(at, from + SHORTEST) }, 'region');
  };

  return (
    <div ref={lane} class="regions" role="group" aria-label={`Regions of ${nameOf(path)}`} style={`height: ${Math.max(count, 1) * ROW + 4}px`}
      title={count === 0 ? 'Drag here to mark a region, a part of the sound with a name' : undefined}
      onPointerDown={(event) => {
        if (event.button !== 0 || duration === 0) return;
        event.stopPropagation();
        const target = event.target as HTMLElement;
        const { name = '' } = target.closest<HTMLElement>('.region')?.dataset ?? {};
        const kind = name === '' ? 'new' : target.matches('.end') ? (target.dataset.end as 'from' | 'to') : 'all';
        pressed.current = name;
        lane.current!.setPointerCapture(event.pointerId);
        drag.current = { kind, name, x: event.clientX, at: inside(timeAt(event.clientX)), span: regions[name] ?? { from: 0, to: 0 }, moved: false };
        chosenRegion.value = name === '' ? null : { clip: path, name };
      }}
      onPointerMove={(event) => { if (drag.current !== null) follow(drag.current, event); }}
      onLostPointerCapture={() => {
        const now = drag.current;
        drag.current = null;
        if (now === null || !now.moved) return;
        project.peek()!.history.seal();
        if (now.kind === 'new' && now.name !== '') nameIt();
      }}
      onDblClick={() => { if (pressed.current !== '') play(path, pressed.current); }}
    >
      {count === 0 && <span class="hint">Drag here to mark a region</span>}
      {Object.keys(regions).map((name) => <Bar key={name} name={name} path={path} def={def} onChange={onChange} duration={duration} row={rows.get(name)!} isChosen={name === chosen} onMove={(by) => set(name, move(regions[name]!, by), 'region keys')} />)}
    </div>
  );
}

/** One region. It lights up while the line is in it. */
function Bar({ name, path, def, onChange, duration, row, isChosen, onMove }: Props & { readonly name: string; readonly duration: number; readonly row: number; readonly isChosen: boolean; readonly onMove: (by: number) => void }) {
  const { from, to, event: told } = def.regions![name]!;
  const place = placeOf(path);
  const isHeard = playing.value?.path === path && place >= from && place < to;
  const props = { path, def, onChange };
  return (
    <div class={`region ${isChosen ? 'selected' : ''} ${isHeard ? 'on' : ''}`} data-name={name} role="button" tabIndex={0} aria-pressed={isChosen} aria-label={`Region ${name}, from ${from.toFixed(2)} to ${to.toFixed(2)} seconds`}
      title={`${name}\n${from.toFixed(3)} to ${to.toFixed(3)} s${told === undefined ? '' : `\nEvent: ${told}`}\n\nDrag it or its ends (Alt: without snapping). Double-click plays it.`}
      style={`--of: ${colorOf(def.regions!, name)}; left: ${(from / duration) * 100}%; width: ${((Math.min(to, duration) - from) / duration) * 100}%; top: ${row * ROW + 2}px`}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); chosenRegion.value = { clip: path, name }; openMenu({ x: event.clientX, y: event.clientY }, menuOf(props, name)); }}
      onFocus={() => { chosenRegion.value = { clip: path, name }; }}
      onKeyDown={(event) => {
        const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (event.ctrlKey || event.metaKey || !(by !== undefined || [' ', 'Enter', 'Delete', 'Backspace', 'F2'].includes(event.key))) return;
        event.preventDefault();
        event.stopPropagation();
        if (by !== undefined) onMove(by * (event.shiftKey ? 0.1 : 0.01));
        else if (event.key === 'F2') nameIt();
        else if (event.key === ' ' || event.key === 'Enter') play(path, name);
        else remove(props, name);
      }}
    >
      <span class="end" data-end="from" /><span class="cut">{name}</span>{told !== undefined && <Icon name="event" />}<span class="end" data-end="to" />
    </div>
  );
}

// The settings

export function RegionSettings(props: Props) {
  const { path, def } = props;
  const { regions = NONE } = def;
  const names = Object.keys(regions);
  const chosen = chosenOf(path, def);
  const sound = shownSound.value?.clip === path ? shownSound.value.sound : null;
  const duration = (sound?.channels[0]?.length ?? 0) / (sound?.rate ?? 1);
  /** From the line on, as long as there is room. */
  const add = (): void => { const from = Math.min(placeOf(path), duration / 2); mark(props, { from, to: Math.min(from + 2, duration) }); };
  return (
    <>
      <div class="section"><span class="grow">Regions</span><Button small flat icon="add" disabled={sound === null} title="Marks a part of the sound, from the line on" onClick={add}>Region</Button></div>
      {names.map((name) => (
        <div key={name} class={`item ${name === chosen ? 'selected' : ''}`} role="button" tabIndex={0} aria-pressed={name === chosen} onClick={() => { chosenRegion.value = { clip: path, name }; }}
          onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); chosenRegion.value = { clip: path, name }; } }}
          onContextMenu={(event) => { event.preventDefault(); openMenu({ x: event.clientX, y: event.clientY }, menuOf(props, name)); }}>
          <button type="button" class="caret" style="width: 16px" aria-label={`${isRegionOn(path, name) ? 'Pause' : 'Play'} the region ${name}`} onClick={(event) => { event.stopPropagation(); chosenRegion.value = { clip: path, name }; play(path, name); }}><Icon name={isRegionOn(path, name) ? 'pause' : 'play'} /></button>
          <span class="dot" style={`background: ${colorOf(regions, name)}`} /><span class="grow cut">{name}</span>{regions[name]!.event !== undefined && <Icon name="event" />}
          <span class="mono mut">{regions[name]!.from.toFixed(2)}–{regions[name]!.to.toFixed(2)}</span>
        </div>
      ))}
      {names.length === 0 && <div class="row mut">None. Drag over the sound wave, or in the lane above it, to mark a part. Scripts play it by its name.</div>}
      {chosen !== null && <Settings key={path} {...props} name={chosen} duration={duration} sound={sound} />}
    </>
  );
}

/** All events that regions of the project have. */
const eventsOf = (): readonly string[] => [...new Set(Object.values(project.value!.settings.value.value.audio?.clips ?? {}).flatMap(({ regions = NONE }) => Object.values(regions).flatMap(({ event }) => event ?? [])))].sort();

function Settings({ path, def, onChange, name, duration, sound }: Props & { readonly name: string; readonly duration: number; readonly sound: Sound | null }) {
  const regions = def.regions!;
  const region = regions[name]!;
  const set = (key: string, value: unknown, drag: string | null = null): void => onChange({ ...def, regions: { ...regions, [name]: withKey(region, key, value) } }, drag);
  const rename = (text: string): void => {
    const next = text.trim();
    if (next === '' || next === name) return;
    if (Object.hasOwn(regions, next)) return toast('info', `This sound has a region “${next}” already`);
    const open = project.peek()!;
    open.history.together(() => {
      onChange({ ...def, regions: renamed(regions, name, next) });
      renameInNodes(open, path, name, next);
      chosenRegion.value = { clip: path, name: next };
    });
  };
  const time = (key: 'from' | 'to', label: string, min: number, max: number) => (
    <NumberField label={`${label} of the region`} unit="s" step={0.01} min={min} max={max} value={region[key]} onChange={(value, dragging) => { if (value !== null) set(key, Number(value.toFixed(5)), dragging ? `region ${key}` : null); }} />
  );
  return (
    <div class="region-settings">
      <div class="section"><span class="dot" style={`background: ${colorOf(regions, name)}`} /><span class="grow cut">{name}</span><Button small flat icon="delete" onClick={() => remove({ path, def, onChange }, name)}>Delete</Button></div>
      <Row label="Name" title="What scripts call it"><TextField label="Name of the region" value={name} onChange={rename} /></Row>
      <Row label="Color"><ColorField label="Color of the region" value={colorOf(regions, name)} onChange={(color, dragging) => set('color', color, dragging ? 'region color' : null)} /></Row>
      <Row label="Start, end">{time('from', 'Start', 0, region.to - SHORTEST)}{time('to', 'End', region.from + SHORTEST, Math.max(duration, region.from + SHORTEST))}</Row>
      <Row label="Event" title="Scripts hear of it with Events.on"><TextField label="Event of the region" placeholder="none" list={eventsOf()} value={region.event ?? ''} onChange={(text) => set('event', text.trim() || undefined)} /></Row>
      {region.event !== undefined && <div class="row mut" style="display: block; padding-top: 4px">Scripts listen with <span class="mono">Events.on('{region.event}', …)</span>. It is sent when the sound comes into the region, and when it leaves it.</div>}
      {sound !== null && <SeamNote path={path} name={name} region={region} sound={sound} onChange={(span) => onChange({ ...def, regions: { ...regions, [name]: { ...region, ...tidy(span) } } })} />}
    </div>
  );
}

/** Says what is heard where the region begins again, and changes that. */
function SeamNote({ path, name, region: { from, to }, sound, onChange }: { readonly path: string; readonly name: string; readonly region: RegionSpan; readonly sound: Sound; readonly onChange: (span: RegionSpan) => void }) {
  const seam = useMemo(() => seamOf(sound, from, to), [sound, from, to]);
  const better = useMemo((): { readonly label: string; readonly span: RegionSpan } | null => {
    if (seam?.kind === 'click') {
      const end = betterEnd(sound, from, to);
      return end === null ? null : { label: `Move the end by ${((end - to) * 1000).toFixed(1).replace('-', '−')} ms`, span: { from, to: end } };
    }
    const span = seam?.kind === 'pause' ? withoutPause(sound, from, to) : null;
    return span && { label: 'Cut off the silence', span };
  }, [seam]);
  const [text, tip] = seam === null ? ['Repeats without a jump.', 'Neither a click nor a pause is heard where it begins again, and it doesn’t get louder or quieter there.']
    : seam.kind === 'click' ? ['Clicks when it repeats.', `From its last sample to its first, the wave jumps ${seam.amount.toFixed(0)} times as far as it usually goes from one sample to the next there.`]
    : seam.kind === 'pause' ? [`Has a pause of ${seam.amount.toFixed(2)} s when it repeats.`, 'Its end and its start are quieter than −60 dB.']
    : [`Gets ${Math.abs(seam.amount).toFixed(0)} dB ${seam.amount > 0 ? 'louder' : 'quieter'} when it repeats.`, 'The last tenth of a second compared with the first.'];
  return (
    <div class="row seam" title={tip}>
      <Icon name={seam === null ? 'loop' : 'info'} /><span class="grow">{text}</span>
      <span class="ways">
        {better !== null && <button type="button" onClick={() => onChange(better.span)}>{better.label}</button>}
        <button type="button" onClick={() => { looping.value = true; if (isRegionOn(path, name)) play(path, name); play(path, name, Math.max(from, to - 1)); }}>Hear it</button>
      </span>
    </div>
  );
}

/** Shows a clip that was read to all who look at `shownSound`, until another one is shown. */
export function useSound(path: string, buffer: AudioBuffer | null): void {
  useEffect(() => {
    if (buffer === null) return;
    const shown = { clip: path, sound: { channels: Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index)), rate: buffer.sampleRate } };
    shownSound.value = shown;
    return () => { if (shownSound.peek() === shown) shownSound.value = null; };
  }, [path, buffer]);
}
