/** The Audio sheet: the sounds of the project, and the mixer that they play through. It is heard as the game will sound. */
import { effect, signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { type AudioSystem, type BusDef, type ClipDef, createAudio, EFFECT_SETTINGS, type EffectDef, type MasterDef, type MixerDef, type Tempo, type TempoChange, TempoMap, tempoOf, type Voice } from 'triangle/editor';
import { addFiles, chooseFiles, listClip } from '../files.ts';
import { game, state } from '../play/play.ts';
import { withKey } from '../project/nodes.ts';
import { nameOf, type OpenProject } from '../project/project.ts';
import { toWav } from '../project/wav.ts';
import { askName, attempt, chosenFile, confirm, project, toast, view } from '../state.ts';
import { Button, Check, NumberField, Row, Select, Split } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { openMenu } from '../ui/overlays.tsx';
import { press } from '../ui/ways.tsx';
import { replaceFile } from '../remedies.ts';
import { fileMenu } from './files.tsx';

type EffectKind = EffectDef['kind'];
const KINDS: Readonly<Record<EffectKind, string>> = { lowPass: 'Low-pass', highPass: 'High-pass', reverb: 'Reverb', delay: 'Delay', compressor: 'Compressor', limiter: 'Limiter' };
const UNITS: Readonly<Record<string, string>> = { cutoff: 'Hz', time: 's', threshold: 'dB', ceiling: 'dB', ratio: ': 1' };
const COLORS = ['#FFB224', '#B79CFF', '#4CC9F0', '#7BC96F', '#E97B5A', '#C9CEDA'];

const chosenBus = signal('SFX');
/** `beats` is the tempo that beats along, if one does. */
const playing = signal<{ readonly path: string; readonly voice: Pick<Voice, 'playing' | 'time' | 'stop'>; readonly beats: string | null } | null>(null);
/** Whether clips that have a tempo are played with a sound on each beat. */
const withBeats = signal(false);
/** Counts pictures while something plays, for the meters. */
const beat = signal(0);
const soloed = signal<string | null>(null);

// The engine's own sound, with the mixer of the project

let system: { readonly made: Promise<AudioSystem>; readonly key: string } | null = null;

/** As the project file has them, with the master among them if it was changed. */
function busesOf(open: OpenProject): Record<string, BusDef & MasterDef> {
  return { Music: {}, SFX: {}, ...open.settings.value.value.audio?.buses };
}

function mixerOf(open: OpenProject): MixerDef {
  const { Master: master = {}, ...buses } = busesOf(open);
  return { clips: {}, buses, master };
}

/** A new one is made after the mixer has changed, so that effects are heard as they are set. */
function sound(): Promise<AudioSystem> {
  const open = project.peek()!;
  const mixer = mixerOf(open);
  const key = JSON.stringify(mixer);
  if (system?.key === key) return system.made;
  void system?.made.then((old) => old.destroy());
  const made = createAudio({ mixer, loadFile: async (path) => (path.startsWith(BEATS) ? beatsAsSound(path) : (open.bytes(path) ?? new Uint8Array()).slice().buffer) });
  system = { made, key };
  return made;
}

function closeSound(): void {
  playing.value = null;
  void system?.made.then((old) => old.destroy());
  system = null;
}

/** The name of a clip that is made here begins with this. What to make follows. */
const BEATS = 'beats:';
const BEATS_RATE = 24_000;

/** Null if the clip has no tempo, or one that can't be. */
function tempoMapOf(def: ClipDef): TempoMap | null {
  try {
    const tempo = tempoOf(def);
    return tempo && new TempoMap(tempo);
  } catch {
    return null;
  }
}

/** The tempo to beat along with, or null if the clip has none or nobody wants to hear it. */
const tempoToHear = (path: string): string | null => {
  const def = project.peek()!.settings.value.peek().audio?.clips?.[path] ?? {};
  return withBeats.peek() && tempoMapOf(def) !== null ? JSON.stringify(tempoOf(def)) : null;
};

/** A short sound on each beat, and a higher one where a bar begins. */
function beatsAsSound(name: string): ArrayBuffer {
  const { seconds, ...rest } = JSON.parse(name.slice(BEATS.length)) as Tempo & { readonly seconds: number };
  const tempo = new TempoMap(rest);
  // Not longer than the clip, which could repeat.
  const samples = new Float32Array(Math.floor(seconds * BEATS_RATE));
  const bars = new Set(tempo.barsBetween(0, seconds).map((bar) => Math.round(tempo.timeOfBar(bar) * BEATS_RATE)));
  for (const beat of tempo.beatsBetween(0, seconds, 1)) {
    const start = Math.round(tempo.timeOf(beat) * BEATS_RATE);
    const pitch = bars.has(start) ? 1760 : 1175;
    for (let index = 0; index < BEATS_RATE * 0.05; index++) {
      const time = index / BEATS_RATE;
      if (start + index < samples.length) samples[start + index] = 0.5 * Math.sin(2 * Math.PI * pitch * time) * Math.min(time * 1000, 1) * Math.exp(-time * 90);
    }
  }
  return toWav([samples], BEATS_RATE).buffer;
}

export async function playClip(path: string, loop = false, from = 0): Promise<void> {
  const open = project.peek()!;
  const audio = await sound();
  playing.peek()?.voice.stop();
  const bus = open.settings.value.peek().audio?.clips?.[path]?.bus ?? 'SFX';
  await audio.load(path);
  const beats = tempoToHear(path);
  let voice: NonNullable<typeof playing.value>['voice'];
  if (beats === null) voice = audio.play(path, { bus, loop, from });
  else {
    const alone = audio.playSynced([path], { paused: true });
    const clip = BEATS + JSON.stringify({ ...JSON.parse(beats), seconds: alone.duration });
    alone.stop();
    await audio.load(clip);
    voice = audio.playSynced([{ clip: path, bus }, { clip, bus: 'SFX' }], { from, loop });
  }
  playing.value = { path, voice, beats };
  const step = (ms = performance.now()): void => {
    if (playing.peek()?.voice !== voice) return;
    audio.beginFrame(ms);
    audio.update({ x: 0, y: 0 });
    beat.value += 1;
    if (voice.playing) requestAnimationFrame(step);
    else playing.value = null;
  };
  requestAnimationFrame(step);
}

/** What the meters show: the clip that is played here, or else the game that runs. */
async function heard(): Promise<Pick<AudioSystem, 'bus' | 'master'> | null> {
  if (playing.peek() !== null && system !== null) return system.made;
  return state.peek() === 'running' ? game.peek()!.audio : null;
}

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
      if (now === null || system === null) return;
      setTimeout(() => {
        if (playing.peek()?.voice !== now.voice) return;
        const isNewMixer = system?.key !== JSON.stringify(mixerOf(open));
        if (isNewMixer || tempoToHear(now.path) !== now.beats) void playClip(now.path, true, isNewMixer ? 0 : Math.max(now.voice.time, 0));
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
              <button type="button" class="caret" style="width: 16px" aria-label={`Play ${nameOf(path)}`} onClick={(event) => { event.stopPropagation(); chosenFile.value = path; if (playing.value?.path === path) { playing.value.voice.stop(); playing.value = null; } else void attempt('Could not play it', () => playClip(path)); }}><Icon name={playing.value?.path === path ? 'stop' : 'play'} /></button>
              <span class="grow cut">{nameOf(path)}</span>{listed[path] === undefined ? <Button small flat onClick={(event) => { event.stopPropagation(); listClip(path); }}>Add</Button> : <span class="mut">{listed[path]!.bus ?? 'SFX'}</span>}
            </div>
          ))}
          {clips.length === 0 && <div class="row mut">No sounds yet. Drop WAV, OGG or MP3 files here.</div>}
        </div>
      </div>
      <Split size={view.left} side="left" />
      <div class="main">
        {file !== null && <Clip key={file} path={file} def={listed[file] ?? {}} />}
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
  const setLive = (run: (audio: AudioSystem) => void): void => void system?.made.then(run);
  return (
    <div class="card" style={`width: 118px; flex: none; padding: 10px; display: flex; flex-direction: column; gap: 8px; ${chosen ? 'border-color: var(--accent)' : ''}`} onClick={() => { chosenBus.value = name; }}>
      <b class="cut" style={`color: ${color}`}>{name}</b>
      <div style="min-height: 44px; display: flex; flex-direction: column; gap: 3px">{(def.effects ?? []).map((each, index) => <span key={index} class="chip" style="cursor: default">{KINDS[each.kind]}</span>)}{(def.effects ?? []).length === 0 && <span class="mut">No effects</span>}{name === 'Master' && <LimiterLight />}</div>
      <div style="flex: 1; min-height: 120px; display: flex; justify-content: center; gap: 12px">
        <input type="range" aria-label={`Volume of ${name}`} min={-60} max={0} step={0.5} value={db} style="writing-mode: vertical-lr; direction: rtl; width: 20px; height: 100%" onInput={(event) => onChange(withKey(def, 'volume', event.currentTarget.valueAsNumber === 0 ? undefined : fromDb(event.currentTarget.valueAsNumber)), `volume ${name}`)} onDblClick={() => onChange(withKey(def, 'volume', undefined), null)} />
        <span style="width: 8px; background: var(--well); border-radius: 3px; position: relative; overflow: hidden"><span style={`position: absolute; left: 0; right: 0; bottom: 0; height: ${Math.min(level * 100, 100)}%; background: ${level > 0.95 ? 'var(--bad)' : 'var(--good)'}`} /></span>
      </div>
      <span class="mono" style="text-align: center">{db <= -60 ? '−∞' : db.toFixed(1)} dB</span>
      {name !== 'Master' && <div style="display: flex; gap: 4px; justify-content: center"><Button small icon="solo" on={soloed.value === name} title="Hear only this one, here in the editor" onClick={(event) => { event.stopPropagation(); soloed.value = soloed.value === name ? null : name; setLive((audio) => { for (const other of Object.keys(mixerOf(project.peek()!).buses)) audio.bus(other).muted = soloed.value !== null && soloed.value !== other; }); }}>Solo</Button></div>}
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

function Clip({ path, def }: { path: string; def: ClipDef }) {
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState<{ from: number; to: number } | null>(null);
  const [isLooping, setLooping] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const from = useRef<number | null>(null);
  const open = project.value!;
  const bytes = open.bytes(path);
  useEffect(() => {
    if (bytes === null) return;
    let isOver = false;
    // Only reads the file, so it needs no click first.
    new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes.slice().buffer).then((next) => { if (!isOver) setBuffer(next); }, () => { if (!isOver) setFailed(true); });
    return () => { isOver = true; };
  }, [bytes]);
  void beat.value;
  const now = playing.value?.path === path ? playing.value.voice : null;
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
    if (now) { context.fillStyle = '#FFB224'; context.fillRect(((now.time % buffer.duration) / buffer.duration) * width, 0, 2, height); }
  });
  const place = (event: PointerEvent): number => { const { left, width } = canvas.current!.getBoundingClientRect(); return Math.min(Math.max((event.clientX - left) / width, 0), 1) * (buffer?.duration ?? 0); };
  const change = async (what: string, edit: (channels: Float32Array<ArrayBuffer>[]) => Float32Array<ArrayBuffer>[]): Promise<void> => {
    const wav = path.replace(/\.\w+$/, '.wav');
    if (!(await confirm(`${what} ${nameOf(path)}?`, wav === path ? 'This writes the file anew. It can’t be undone.' : `The result is written to ${wav}, which is larger. ${nameOf(path)} stays as it is.`, what))) return;
    const channels = edit(Array.from({ length: buffer!.numberOfChannels }, (_, index) => buffer!.getChannelData(index).slice()));
    await open.write(wav, toWav(channels, buffer!.sampleRate));
    listClip(wav);
    chosenFile.value = wav;
    setRange(null);
  };
  return (
    <div class="panel" style="flex: none">
      <div class="tool">
        <b class="cut">{nameOf(path)}</b>{buffer && <span class="mono mut">{buffer.duration.toFixed(2)} s · {buffer.numberOfChannels === 1 ? 'mono' : 'stereo'} · {((bytes?.length ?? 0) / 1024).toFixed(0)} KB</span>}
        <span class="grow" />
        {now ? <Button small icon="stop" onClick={() => { now.stop(); playing.value = null; }}>Stop</Button> : <Button small kind="primary" icon="play" onClick={() => void attempt('Could not play it', () => playClip(path, isLooping))}>Preview</Button>}
        <Check value={isLooping} onChange={setLooping}>Loop</Check>
        {def.bpm !== undefined && <Check value={withBeats.value} onChange={(next) => { withBeats.value = next; }}>Hear beats</Check>}
        <Button small icon="trim" disabled={buffer === null || range === null} title="Drag over the picture to choose a part" onClick={() => void change('Trim', (channels) => channels.map((data) => data.slice(Math.floor(range!.from * buffer!.sampleRate), Math.ceil(range!.to * buffer!.sampleRate))))}>Trim to selection</Button>
        <Button small icon="normalize" disabled={buffer === null} title="As loud as it can be" onClick={() => void change('Normalize', (channels) => { const top = Math.max(...channels.map((data) => data.reduce((most, value) => Math.max(most, Math.abs(value)), 0))); return top === 0 ? channels : channels.map((data) => data.map((value) => (value / top) * 0.98)); })}>Normalize</Button>
      </div>
      {failed ? <div class="note bad" style="margin: 12px">The browser can’t read this sound. <a onClick={() => void press(replaceFile(path))}>Choose another file…</a></div> : <canvas ref={canvas} role="img" aria-label={`The sound wave of ${nameOf(path)}`} style="height: 130px; width: 100%; background: var(--well); cursor: text; touch-action: none"
        onPointerDown={(event) => { from.current = place(event); event.currentTarget.setPointerCapture(event.pointerId); setRange(null); }}
        onPointerMove={(event) => { if (from.current === null) return; const at = place(event); if (Math.abs(at - from.current) > 0.005) setRange({ from: Math.min(from.current, at), to: Math.max(from.current, at) }); }} onPointerUp={() => { from.current = null; }} />}
    </div>
  );
}
