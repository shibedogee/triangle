/** The Audio sheet: the sounds of the project, and the mixer that they play through. It is heard as the game will sound. */
import { effect, signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { type BusDef, type ClipDef, EFFECT_SETTINGS, type EffectDef, type MasterDef, type TempoChange } from 'triangle/editor';
import { addFiles, chooseFiles, listClip } from '../files.ts';
import { beat, busesOf, closeSound, followRegion, forgetLine, heard, holdLine, isOn, isOutdated, mixerOf, moveLine, placeOf, playClip, playing, tempoMapOf, toggleClip, whileOpen, withBeats } from '../play/clips.ts';
import { game } from '../play/play.ts';
import { withKey } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { COLORS, colorOf, regionsIn, withRegions } from '../project/regions.ts';
import { toWav } from '../project/wav.ts';
import { askName, attempt, chosenFile, confirm, project, toast, view } from '../state.ts';
import { Button, Check, NumberField, Row, Select, Split, useSize } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { openMenu } from '../ui/overlays.tsx';
import { rulerTimes } from '../ui/ruler.ts';
import { press } from '../ui/ways.tsx';
import { replaceFile } from '../remedies.ts';
import { fileMenu } from './files.tsx';
import { chosenOf, looping, mark, RegionLane, RegionSettings, useSound } from './regions.tsx';

type EffectKind = EffectDef['kind'];
const KINDS: Readonly<Record<EffectKind, string>> = { lowPass: 'Low-pass', highPass: 'High-pass', reverb: 'Reverb', delay: 'Delay', compressor: 'Compressor', limiter: 'Limiter' };
const UNITS: Readonly<Record<string, string>> = { cutoff: 'Hz', time: 's', threshold: 'dB', ceiling: 'dB', ratio: ': 1' };

const chosenBus = signal('SFX');
const soloed = signal<string | null>(null);

const toDb = (volume: number): number => (volume <= 0 ? -60 : Math.max(20 * Math.log10(volume), -60));
const fromDb = (db: number): number => (db <= -60 ? 0 : Math.min(Number((10 ** (db / 20)).toFixed(4)), 1));

export function AudioSheet() {
  const open = project.value!;
  useEffect(() => {
    // What is changed while a sound plays is heard at once.
    const end = effect(() => {
      void open.settings.value.value;
      void withBeats.value;
      const now = playing.peek();
      if (now === null) return;
      setTimeout(() => {
        if (playing.peek()?.voice !== now.voice) return;
        if (isOutdated(now)) void playClip(now.path, now.voice.loop, placeOf(now.path), now.region?.name);
        else followRegion(now);
      }, 250);
    });
    return () => { end(); closeSound(); };
  }, [open]);
  useEffect(() => {
    if (game.value === null) return;
    let next = 0;
    const step = (): void => { beat.value += 1; next = requestAnimationFrame(step); };
    step();
    return () => cancelAnimationFrame(next);
  }, [game.value]);
  const clips = open.filesOfKind('sound');
  const file = chosenFile.value !== null && clips.includes(chosenFile.value) ? chosenFile.value : (clips[0] ?? null);
  const change = (label: string, next: object, key: string | null = null): void => open.history.change(open.settings, label, { ...open.settings.value.peek(), audio: { ...open.settings.value.peek().audio, ...next } }, key);
  const { clips: listed = {} } = open.settings.value.value.audio ?? {};
  const buses = busesOf(open);
  const setBus = (name: string, next: BusDef & MasterDef, label = `Change ${name}`, key: string | null = null): void => change(label, { buses: { ...open.settings.value.peek().audio?.buses, [name]: next } }, key);
  const setClip = (next: ClipDef, key: string | null = null): void => {
    if (next.bpm !== undefined && tempoMapOf(next) === null) {
      return toast('info', 'The tempo stays as it was', 'With that, a tempo change would come before the one in front of it.', { label: 'Change it, and take those out', run: () => setClip(inOrder(next)) });
    }
    change(`Change ${nameOf(file!)}`, { clips: { ...listed, [file!]: next } }, key);
  };
  const bus = Object.hasOwn(buses, chosenBus.value) || chosenBus.value === 'Master' ? chosenBus.value : 'SFX';
  return (
    <div class="body">
      <div class="panel" style={`width: ${view.left.value || 264}px`}>
        <div class="head"><span class="grow">Clips</span><Button small flat icon="import" onClick={() => void chooseFiles({ accept: 'audio/*' }).then((files) => addFiles(files))}>Import…</Button></div>
        <div class="scroll" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (event.dataTransfer) void addFiles([...event.dataTransfer.files]); }}>
          {clips.map((path) => (
            <div key={path} class={`item ${path === file ? 'selected' : ''} ${listed[path] === undefined ? 'off' : ''}`} role="button" tabIndex={0} title={listed[path] === undefined ? 'The project file doesn’t list this sound, so games can’t play it' : path} onClick={() => { chosenFile.value = path; }} onContextMenu={(event) => { event.preventDefault(); fileMenu({ x: event.clientX, y: event.clientY }, path); }}>
              <button type="button" class="caret" style="width: 16px" aria-label={`${isOn(path) ? 'Pause' : 'Play'} ${nameOf(path)}`} onClick={(event) => { event.stopPropagation(); chosenFile.value = path; void attempt('Could not play it', () => toggleClip(path, path === file && looping.peek())); }}><Icon name={isOn(path) ? 'pause' : 'play'} /></button>
              <span class="grow cut">{nameOf(path)}</span>{listed[path] === undefined ? <Button small flat onClick={(event) => { event.stopPropagation(); listClip(path); }}>Add</Button> : <span class="mut">{listed[path]!.bus ?? 'SFX'}</span>}
            </div>
          ))}
          {clips.length === 0 && <div class="row mut">No sounds yet. Drop WAV, OGG or MP3 files here.</div>}
        </div>
      </div>
      <Split size={view.left} side="left" />
      <div class="main">
        {file !== null && <Clip key={file} path={file} def={listed[file] ?? {}} onChange={setClip} />}
        <div class="tool"><Icon name="bus" /><b>Mixer</b><span class="grow" />
          <Button small icon="add" onClick={() => void askName('New bus', 'Name', 'Ambience', 'Add', (text) => (text.trim() === '' ? 'It needs a name' : Object.hasOwn(buses, text.trim()) || text.trim() === 'Master' ? 'There is one with this name' : null)).then((name) => { if (name === null) return; setBus(name, {}, `Add ${name}`); chosenBus.value = name; })}>Bus</Button></div>
        <div style="flex: 1; overflow: auto; background: var(--app); padding: 14px; display: flex; gap: 10px; align-items: stretch; min-height: 300px">
          {['Master', ...Object.keys(buses).filter((name) => name !== 'Master')].map((name, index) => <Strip key={name} name={name} def={buses[name] ?? {}} color={name === 'Master' ? '#E6E8EE' : COLORS[(index - 1) % COLORS.length]!} chosen={bus === name} onChange={(next, key) => setBus(name, next, `Change ${name}`, key)} />)}
        </div>
      </div>
      <Split size={view.right} side="right" />
      <div class="panel" style={`width: ${view.right.value || 304}px`}>
        <div class="scroll">
          <Bus name={bus} def={buses[bus] ?? {}} buses={Object.keys(buses)} onChange={(next, key) => setBus(bus, next, `Change ${bus}`, key)}
            onRemove={bus === 'Master' || bus === 'Music' || bus === 'SFX' ? null : () => { void confirm(`Delete the bus ${bus}?`, 'Clips on it play on SFX afterwards.', 'Delete', true).then((yes) => { if (!yes) return; const { [bus]: _old, ...rest } = open.settings.value.peek().audio?.buses ?? {}; change(`Delete ${bus}`, { buses: rest, clips: Object.fromEntries(Object.entries(listed).map(([path, clip]) => [path, clip.bus === bus ? withKey(clip, 'bus', undefined) : clip])) }); }); }} />
          {file !== null && listed[file] !== undefined && (
            <>
              <div class="section">Clip · <span class="cut">{nameOf(file)}</span></div>
              <Row label="Bus"><Select label="Bus of the clip" value={listed[file]!.bus ?? 'SFX'} options={Object.keys(buses).filter((name) => name !== 'Master')} onChange={(name) => setClip(withKey(listed[file]!, 'bus', name === 'SFX' ? undefined : name))} /></Row>
              <Row label="Beats a minute" title="For music, so that it can change on a beat"><NumberField label="Beats per minute" step={1} min={1} placeholder="none" value={listed[file]!.bpm} onChange={(value, dragging) => setClip(withKey(value === null ? withKey(listed[file]!, 'tempoChanges', undefined) : listed[file]!, 'bpm', value ?? undefined), dragging ? 'bpm' : null)} /></Row>
              {listed[file]!.bpm !== undefined && <><Row label="Beats a bar"><NumberField label="Beats per bar" step={1} min={1} value={listed[file]!.beatsPerBar ?? 4} onChange={(value) => setClip(withKey(listed[file]!, 'beatsPerBar', value === null || value === 4 ? undefined : Math.round(value)))} /></Row><Row label="First beat"><NumberField label="First beat" unit="s" step={0.01} min={0} value={listed[file]!.firstBeat ?? 0} onChange={(value, dragging) => setClip(withKey(listed[file]!, 'firstBeat', value || undefined), dragging ? 'firstBeat' : null)} /></Row><TempoChanges def={listed[file]!} onChange={setClip} /></>}
              <RegionSettings path={file} def={listed[file]!} onChange={setClip} />
            </>
          )}
          <div class="row mut" style="padding-top: 12px">Browsers allow no sound before the first click or key press. The game waits for it by itself.</div>
        </div>
      </div>
    </div>
  );
}

function Strip({ name, def, color, chosen, onChange }: { name: string; def: BusDef & MasterDef; color: string; chosen: boolean; onChange: (next: BusDef & MasterDef, key: string | null) => void }) {
  void beat.value;
  const [level, setLevel] = useState(0);
  useEffect(() => { let isOver = false; void heard().then((audio) => audio?.bus(name).level ?? 0).catch(() => 0 /* The bus is newer than the game that runs. */).then((next) => { if (!isOver) setLevel(next); }); return () => { isOver = true; }; }, [beat.value, playing.value, game.value]);
  const db = toDb(def.volume ?? 1);
  return (
    <div class="card" style={`width: 118px; flex: none; padding: 10px; display: flex; flex-direction: column; gap: 8px; ${chosen ? 'border-color: var(--accent)' : ''}`} onClick={() => { chosenBus.value = name; }}>
      <b class="cut" style={`color: ${color}`}>{name}</b>
      <div style="min-height: 44px; display: flex; flex-direction: column; gap: 3px">{(def.effects ?? []).map((each, index) => <span key={index} class="chip" style="cursor: default">{KINDS[each.kind]}</span>)}{(def.effects ?? []).length === 0 && <span class="mut">No effects</span>}{name === 'Master' && <LimiterLight />}</div>
      <div style="flex: 1; min-height: 120px; display: flex; justify-content: center; gap: 12px">
        <input type="range" aria-label={`Volume of ${name}`} min={-60} max={0} step={0.5} value={db} style="writing-mode: vertical-lr; direction: rtl; width: 20px; height: 100%" onInput={(event) => onChange(withKey(def, 'volume', event.currentTarget.valueAsNumber === 0 ? undefined : fromDb(event.currentTarget.valueAsNumber)), `volume ${name}`)} onDblClick={() => onChange(withKey(def, 'volume', undefined), null)} />
        <span style="width: 8px; background: var(--well); border-radius: 3px; position: relative; overflow: hidden"><span style={`position: absolute; left: 0; right: 0; bottom: 0; height: ${Math.min(level * 100, 100)}%; background: ${level > 0.95 ? 'var(--bad)' : 'var(--good)'}`} /></span>
      </div>
      <span class="mono" style="text-align: center">{db <= -60 ? '−∞' : db.toFixed(1)} dB</span>
      {name !== 'Master' && <div style="display: flex; gap: 4px; justify-content: center"><Button small icon="solo" on={soloed.value === name} title="Hear only this one, here in the editor" onClick={(event) => { event.stopPropagation(); soloed.value = soloed.value === name ? null : name; whileOpen((audio) => { for (const other of Object.keys(mixerOf(project.peek()!).buses)) audio.bus(other).muted = soloed.value !== null && soloed.value !== other; }); }}>Solo</Button></div>}
    </div>
  );
}

/** How long the light stays on, in milliseconds. A loud moment is too short to see. */
const AFTERGLOW = 700;

/** Lights up while the master's limiter turns the sound down. */
function LimiterLight() {
  void beat.value;
  const [shown, setShown] = useState({ takes: 0, until: 0 });
  useEffect(() => {
    let isOver = false;
    void heard().then((audio) => {
      const takes = audio?.master.reduction ?? 0;
      const now = performance.now();
      if (!isOver) setShown((last) => (takes > last.takes ? { takes, until: now + AFTERGLOW } : audio !== null && now < last.until ? last : { takes, until: now + AFTERGLOW }));
    });
    return () => { isOver = true; };
  }, [beat.value, playing.value, game.value]);
  // Less can't be heard.
  const isOn = shown.takes > 0.1;
  return <span class={`chip ${isOn ? 'on' : ''}`} role="status" aria-label="Limiter" style="cursor: default" title="Turns the sound down where it would be louder than the ceiling, so that it doesn’t crackle. It lights up while it does.">{isOn ? `Limiter −${shown.takes.toFixed(1)}` : 'Limiter'}</span>;
}

/** One setting of an effect. Undefined is the usual value. */
function Setting({ kind, name, value, onChange }: { kind: EffectKind; name: string; value: number | undefined; onChange: (next: number | undefined, dragging: boolean) => void }) {
  const [usual, min, max] = EFFECT_SETTINGS[kind][name]!;
  const now = value ?? usual;
  const isWide = name === 'cutoff';
  const set = (next: number, dragging: boolean): void => onChange(next === usual ? undefined : next, dragging);
  return (
    <Row label={`${name[0]!.toUpperCase()}${name.slice(1)}`}>
      <input type="range" class="grow" aria-label={`${KINDS[kind]} ${name}`} min={isWide ? Math.log10(min) : min} max={isWide ? Math.log10(max) : max} step="any" value={isWide ? Math.log10(now) : now} onInput={(event) => set(isWide ? Math.round(10 ** event.currentTarget.valueAsNumber) : Number(event.currentTarget.valueAsNumber.toFixed(3)), true)} />
      <span style="width: 82px"><NumberField label={name} unit={UNITS[name]} min={min} max={max} step={max > 100 ? 10 : max > 2 ? 0.5 : 0.01} value={now} onChange={(next, dragging) => set(next ?? usual, dragging)} /></span>
    </Row>
  );
}

function Bus({ name, def, buses, onChange, onRemove }: { name: string; def: BusDef & MasterDef; buses: readonly string[]; onChange: (next: BusDef & MasterDef, key: string | null) => void; onRemove: (() => void) | null }) {
  const { effects = [], duck } = def;
  const setEffect = (index: number, next: EffectDef, key: string | null): void => onChange({ ...def, effects: effects.with(index, next) }, key);
  const setEffects = (next: readonly EffectDef[]): void => onChange(next.length === 0 ? withKey(def, 'effects', undefined) : { ...def, effects: next }, null);
  return (
    <>
      <div class="head"><span class="grow">Bus · {name}</span>{onRemove && <Button small flat icon="delete" onClick={onRemove}>Delete</Button>}</div>
      <Row label="Volume"><NumberField label="Volume" unit="dB" step={0.5} min={-60} max={0} value={toDb(def.volume ?? 1)} onChange={(value, dragging) => onChange(withKey(def, 'volume', value === null || value === 0 ? undefined : fromDb(value)), dragging ? 'volume' : null)} /></Row>
      {name !== 'Master' && <Row label="Max voices" title="One more ends the least important sound, or else the oldest"><NumberField label="Max voices" step={1} min={1} value={def.maxVoices ?? 16} onChange={(value) => onChange(withKey(def, 'maxVoices', value === null || value === 16 ? undefined : Math.round(value)), 'voices')} /></Row>}
      <div class="section"><span class="grow">Effects, the top one first</span><Button small flat icon="add" onClick={(event) => openMenu(event.currentTarget, (Object.keys(KINDS) as EffectKind[]).map((kind) => ({ label: KINDS[kind], icon: 'effect' as const, run: () => setEffects([...effects, { kind } as EffectDef]) })))}>Effect</Button></div>
      {effects.map((each, index) => (
        <div key={index}>
          <div class="row"><b class="grow">{KINDS[each.kind]}</b><Button small flat icon="up" title="Up" disabled={index === 0} onClick={() => setEffects(effects.toSpliced(index, 1).toSpliced(index - 1, 0, each))} /><Button small flat icon="close" title="Take it out" onClick={() => setEffects(effects.toSpliced(index, 1))} /></div>
          {Object.keys(EFFECT_SETTINGS[each.kind]).map((key) => <Setting key={key} kind={each.kind} name={key} value={(each as unknown as Record<string, number>)[key]} onChange={(next, dragging) => setEffect(index, withKey(each, key, next), dragging ? `${index}.${key}` : null)} />)}
        </div>
      ))}
      {effects.length === 0 && <div class="row mut">None.</div>}
      {name === 'Master' && (
        <>
          <div class="section">Limiter, always the last</div>
          <Setting kind="limiter" name="ceiling" value={def.ceiling} onChange={(next, dragging) => onChange(withKey(def, 'ceiling', next), dragging ? 'ceiling' : null)} />
          <div class="row mut">The game never gets louder than this. Loud sounds at the same time would crackle otherwise.</div>
        </>
      )}
      {name !== 'Master' && (
        <>
          <div class="section">Ducking</div>
          <Row label="Quieter while"><Select label="The bus that it makes room for" value={duck?.by ?? ''} options={[{ value: '', label: 'never' }, ...buses.filter((each) => each !== name && each !== 'Master').map((each) => ({ value: each, label: `${each} plays` }))]} onChange={(by) => onChange(withKey(def, 'duck', by === '' ? undefined : { ...duck, by }), null)} /></Row>
          {duck && ([['db', 'By', 9, 'dB', 0.5], ['attack', 'Goes down in', 0.05, 's', 0.01], ['release', 'Comes back in', 0.4, 's', 0.05]] as const).map(([key, label, usual, unit, step]) => <Row key={key} label={label}><NumberField label={label} unit={unit} step={step} min={0} value={duck[key] ?? usual} onChange={(value, dragging) => onChange({ ...def, duck: withKey(duck, key, value ?? undefined) }, dragging ? key : null)} /></Row>)}
        </>
      )}
    </>
  );
}

// One clip

/** The clip with its tempo changes one after the other. Those that come before the one in front of them even then go. */
function inOrder(def: ClipDef): ClipDef {
  const changes = [...(def.tempoChanges ?? [])];
  if (changes.every(({ beat }) => beat !== undefined)) changes.sort((a, b) => a.beat! - b.beat!);
  else if (changes.every(({ time }) => time !== undefined)) changes.sort((a, b) => a.time! - b.time!);
  const kept = changes.reduce<readonly TempoChange[]>((list, change) => (tempoMapOf({ ...def, tempoChanges: [...list, change] }) === null ? list : [...list, change]), []);
  return withKey(def, 'tempoChanges', kept.length === 0 ? undefined : kept);
}

/** The places where the music gets faster or slower. */
function TempoChanges({ def, onChange }: { def: ClipDef; onChange: (next: ClipDef, key: string | null) => void }) {
  const { tempoChanges: changes = [] } = def;
  const map = tempoMapOf(def);
  if (map === null) return <div class="note bad">The tempo changes of this clip in the project file aren’t in their order. <a onClick={() => onChange(inOrder(def), null)}>Put them in order</a></div>;
  const set = (next: readonly TempoChange[], key: string | null = null): void => onChange(withKey(def, 'tempoChanges', next.length === 0 ? undefined : next), key);
  const last = changes.at(-1);
  const beatOf = (change: TempoChange): number => change.beat ?? map.beatAt(change.time);
  const timeOf = (change: TempoChange): number => change.time ?? map.timeOf(change.beat);
  /** They stay in their order, so none goes past its neighbors. */
  const limits = (index: number, place: (change: TempoChange) => number, first: number) => ({ min: index === 0 ? first : place(changes[index - 1]!), max: index + 1 < changes.length ? place(changes[index + 1]!) : Infinity });
  return (
    <>
      <div class="section"><span class="grow">Tempo changes</span><Button small flat icon="add" title="Where the music gets faster or slower" onClick={() => set([...changes, { beat: last === undefined ? 4 * (def.beatsPerBar ?? 4) : Math.round(beatOf(last)) + 4 * map.beatsPerBarAt(beatOf(last)), bpm: last?.bpm ?? def.bpm! }])}>Change</Button></div>
      {changes.map((change, index) => (
        <div key={index} class="row" role="group" aria-label={`Tempo change ${index + 1}`}>
          {change.beat === undefined
            ? <NumberField label="From this time on" unit="s" step={0.01} {...limits(index, timeOf, def.firstBeat ?? 0)} value={change.time} onChange={(time, dragging) => { if (time !== null) set(changes.with(index, { ...change, time }), dragging ? `change ${index}` : null); }} />
            : <NumberField label="From this beat on" unit="beat" step={1} {...limits(index, beatOf, 0)} value={change.beat} onChange={(beat, dragging) => { if (beat !== null) set(changes.with(index, { ...change, beat }), dragging ? `change ${index}` : null); }} />}
          <NumberField label="Beats per minute from there on" unit="bpm" step={1} min={1} value={change.bpm} onChange={(bpm, dragging) => { if (bpm !== null) set(changes.with(index, { ...change, bpm }), dragging ? `change ${index}` : null); }} />
          <NumberField label="Beats per bar from there on" unit="/ bar" step={1} min={1} placeholder="same" value={change.beatsPerBar} onChange={(beats) => set(changes.with(index, withKey(change, 'beatsPerBar', beats === null ? undefined : Math.round(beats))))} />
          <Button small flat icon="close" title="Take it out" onClick={() => set(changes.toSpliced(index, 1))} />
        </div>
      ))}
      {changes.length === 0 && <div class="row mut">None. The tempo stays the same.</div>}
    </>
  );
}

interface LineProps {
  readonly path: string;
  /** Seconds of the whole clip. */
  readonly duration: number;
}

/** What follows the line while a clip plays is by itself, so that the sound wave isn't drawn each time. */
const ClipLine = ({ path, duration }: LineProps) => <span class="playhead" style={`left: ${Math.min(placeOf(path) / duration, 1) * 100}%`} />;

function ClipTime({ path, duration }: LineProps) {
  const length = duration.toFixed(2);
  return <span class="mono" style="flex: none; white-space: pre">{Math.min(placeOf(path), duration).toFixed(2).padStart(length.length)} / {length} s</span>;
}

/** The times above the sound wave. `width` is in pixels. */
function ClipRuler({ path, duration, width }: LineProps & { readonly width: number }) {
  const time = Number(Math.min(placeOf(path), duration).toFixed(2));
  const scale = width / duration;
  return (
    <div class="ruler" role="slider" tabIndex={0} aria-label={`Place in ${nameOf(path)}`} aria-valuenow={time} aria-valuemin={0} aria-valuemax={Number(duration.toFixed(2))} aria-valuetext={`${time} of ${duration.toFixed(2)} seconds`} title="Drag to move along the sound (arrow keys), and press Space to play from there">
      {/* None at the very end, where there is no room for it. */}
      {width > 0 && rulerTimes(duration - 28 / scale, scale).map((at) => <span key={at} class="tick" style={`left: ${at * scale}px`}>{at}</span>)}
    </div>
  );
}

/** Pixels that the mouse can move in a click. */
const CLICK = 3;
/** Where keys move the line to, in parts of the clip. */
const KEYS: Readonly<Record<string, number>> = { ArrowLeft: -0.01, ArrowRight: 0.01, PageDown: -0.1, PageUp: 0.1, Home: -1, End: 1 };

function Clip({ path, def, onChange }: { path: string; def: ClipDef; onChange: (next: ClipDef, key?: string | null) => void }) {
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState<{ from: number; to: number } | null>(null);
  const [width, setWidth] = useState(0);
  const area = useSize(setWidth);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** Of the line if there is a `letGo`, which is `by` seconds beside the mouse. Else of a part, once it is more than a click. */
  const drag = useRef<{ readonly at: number; readonly x: number; readonly by: number; readonly letGo: ReturnType<typeof holdLine> | null; isPart: boolean } | null>(null);
  const open = project.value!;
  const bytes = open.bytes(path);
  const duration = buffer?.duration ?? 0;
  useEffect(() => {
    if (bytes === null) return;
    let isOver = false;
    // Only reads the file, so it needs no click first.
    new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes.slice().buffer).then((next) => { if (!isOver) setBuffer(next); }, () => { if (!isOver) setFailed(true); });
    return () => { isOver = true; };
  }, [bytes]);
  useEffect(() => () => { drag.current?.letGo?.(false); looping.value = false; }, []);
  useSound(path, buffer);
  useEffect(() => {
    const element = canvas.current;
    if (element === null || buffer === null) return;
    const [width, height] = [element.clientWidth, element.clientHeight];
    [element.width, element.height] = [width * devicePixelRatio, height * devicePixelRatio];
    const context = element.getContext('2d')!;
    context.scale(devicePixelRatio, devicePixelRatio);
    const data = buffer.getChannelData(0);
    const step = Math.max(data.length / width, 1);
    if (range) { context.fillStyle = 'rgb(76 201 240 / .16)'; context.fillRect((range.from / buffer.duration) * width, 0, ((range.to - range.from) / buffer.duration) * width, height); }
    context.fillStyle = '#6B7385';
    for (let x = 0; x < width; x++) {
      let [low, high] = [0, 0];
      for (let index = Math.floor(x * step); index < (x + 1) * step; index += Math.max(Math.floor(step / 40), 1)) { const value = data[index] ?? 0; if (value < low) low = value; if (value > high) high = value; }
      context.fillRect(x, height / 2 - high * height * 0.47, 1, Math.max((high - low) * height * 0.47, 1));
    }
    const map = tempoMapOf(def);
    if (map !== null) {
      const lines = (times: readonly number[], color: string, wide = 1): void => { context.fillStyle = color; for (const time of times) context.fillRect((time / buffer.duration) * width, 0, wide, height); };
      const beats = map.beatsBetween(0, buffer.duration, 1);
      const bars = map.barsBetween(0, buffer.duration);
      // Closer than this they are only a haze.
      if (width / beats.length > 4) lines(beats.map((each) => map.timeOf(each)), 'rgb(183 156 255 / .3)');
      if (width / bars.length > 4) lines(bars.map((each) => map.timeOfBar(each)), 'rgb(183 156 255 / .8)');
      lines((def.tempoChanges ?? []).map((each) => each.time ?? map.timeOf(each.beat)), '#4CC9F0', 2);
    }
  });
  const chosen = chosenOf(path, def);
  const shown = chosen === null || buffer === null ? null : def.regions![chosen]!;
  const inside = (time: number): number => Math.min(Math.max(time, 0), duration);
  const place = (event: PointerEvent): number => { const { left, width } = area.current!.getBoundingClientRect(); return inside(((event.clientX - left) / width) * duration); };
  const toggle = (): void => void attempt('Could not play it', () => toggleClip(path, looping.peek()));
  const markRange = (): void => { mark({ path, def, onChange }, range!); setRange(null); };
  /** `kept` is the part of the clip that is left. */
  const change = async (what: string, edit: (channels: Float32Array<ArrayBuffer>[]) => Float32Array<ArrayBuffer>[], kept = { from: 0, to: duration }): Promise<void> => {
    const wav = path.replace(/\.\w+$/, '.wav');
    if (!(await confirm(`${what} ${nameOf(path)}?`, wav === path ? 'This writes the file anew. It can’t be undone.' : `The result is written to ${wav}, which is larger. ${nameOf(path)} stays as it is.`, what))) return;
    const channels = edit(Array.from({ length: buffer!.numberOfChannels }, (_, index) => buffer!.getChannelData(index).slice()));
    await open.write(wav, toWav(channels, buffer!.sampleRate));
    listClip(wav);
    if (def.regions !== undefined) {
      const { audio } = open.settings.value.peek();
      const next = withRegions(audio!.clips![wav]!, regionsIn(def.regions, kept));
      open.history.change(open.settings, `${what} ${nameOf(path)}`, { ...open.settings.value.peek(), audio: { ...audio, clips: { ...audio!.clips, [wav]: next } } });
    }
    chosenFile.value = wav;
    setRange(null);
    forgetLine();
  };
  return (
    <div class="panel" style="flex: none">
      <div class="tool">
        <b class="cut">{nameOf(path)}</b>{buffer && <><ClipTime path={path} duration={duration} /><span class="mono mut cut" style="flex: 0 1 auto">· {buffer.numberOfChannels === 1 ? 'mono' : 'stereo'} · {((bytes?.length ?? 0) / 1024).toFixed(0)} KB</span></>}
        <span class="grow" />
        {isOn(path) ? <Button small icon="pause" title="The line stays where it is (Space)" onClick={toggle}>Pause</Button> : <Button small kind="primary" icon="play" title="Plays from the line on (Space)" onClick={toggle}>Preview</Button>}
        <Check value={looping.value} onChange={(next) => { looping.value = next; if (playing.peek()?.path === path) playing.peek()!.voice.loop = next; }}>Loop</Check>
        {def.bpm !== undefined && <Check value={withBeats.value} onChange={(next) => { withBeats.value = next; }}>Hear beats</Check>}
        <Button small icon="trim" disabled={buffer === null || range === null} title="Drag over the picture to choose a part" onClick={() => void change('Trim', (channels) => channels.map((data) => data.slice(Math.floor(range!.from * buffer!.sampleRate), Math.ceil(range!.to * buffer!.sampleRate))), range!)}>Trim to selection</Button>
        <Button small icon="normalize" disabled={buffer === null} title="As loud as it can be" onClick={() => void change('Normalize', (channels) => { const top = Math.max(...channels.map((data) => data.reduce((most, value) => Math.max(most, Math.abs(value)), 0))); return top === 0 ? channels : channels.map((data) => data.map((value) => (value / top) * 0.98)); })}>Normalize</Button>
      </div>
      {failed ? <div class="note bad" style="margin: 12px">The browser can’t read this sound. <a onClick={() => void press(replaceFile(path))}>Choose another file…</a></div> : (
        <div class="wave" tabIndex={-1}
          onPointerDown={(event) => {
            if (event.button !== 0 || buffer === null) return;
            const target = event.target as Element;
            const at = place(event);
            const by = target.matches('.playhead') ? placeOf(path) - at : 0;
            const isOfLine = target.matches('.playhead, .ruler');
            target.setPointerCapture(event.pointerId);
            drag.current = { at, x: event.clientX, by, letGo: isOfLine ? holdLine(path) : null, isPart: false };
            if (isOfLine) moveLine(path, inside(at + by));
            else setRange(null);
          }}
          onPointerMove={(event) => {
            const now = drag.current;
            if (now === null) return;
            const at = place(event);
            if (now.letGo !== null) moveLine(path, inside(at + now.by));
            else if ((now.isPart ||= Math.abs(event.clientX - now.x) > CLICK)) setRange(at === now.at ? null : { from: Math.min(now.at, at), to: Math.max(now.at, at) });
          }}
          onPointerUp={() => { const now = drag.current; if (now !== null && now.letGo === null && !now.isPart) moveLine(path, now.at); }}
          onLostPointerCapture={() => { drag.current?.letGo?.(looping.peek() || placeOf(path) < duration); drag.current = null; }}
          onKeyDown={(event) => {
            const part = KEYS[event.key];
            const isMark = event.key.toLowerCase() === 'm' && range !== null;
            if (buffer === null || event.ctrlKey || event.metaKey || event.altKey || (event.key !== ' ' && part === undefined && !isMark)) return;
            event.preventDefault();
            event.stopPropagation();
            if (isMark) markRange();
            else if (part === undefined) toggle();
            else moveLine(path, inside(placeOf(path) + part * (event.shiftKey ? 10 : 1) * duration));
          }}
        >
          <div ref={area}>
            {buffer ? <ClipRuler path={path} duration={duration} width={width} /> : <div class="ruler" />}
            <RegionLane path={path} def={def} onChange={onChange} duration={duration} width={width} />
            <div class="picture">
              <canvas ref={canvas} role="img" aria-label={`The sound wave of ${nameOf(path)}`} />
              {shown !== null && <span class="tint" style={`--of: ${colorOf(def.regions!, chosen!)}; left: ${(shown.from / duration) * 100}%; width: ${((shown.to - shown.from) / duration) * 100}%`} />}
              {range !== null && <span class="pick" style={`left: clamp(62px, ${((range.from + range.to) / 2 / duration) * 100}%, calc(100% - 62px))`}><Button small kind="primary" icon="add" title="Gives this part a name, so that scripts can play it (M)" onPointerDown={(event) => event.stopPropagation()} onClick={markRange}>Mark region</Button></span>}
            </div>
            {buffer && <ClipLine path={path} duration={duration} />}
          </div>
        </div>
      )}
    </div>
  );
}
