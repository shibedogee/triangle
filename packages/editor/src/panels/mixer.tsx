/** The mixer of the project: a strip for each bus, and the settings of the one that is chosen. */
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { type BusDef, EFFECT_SETTINGS, type EffectDef, LOUDEST, type MasterDef, type Sounding } from 'triangle/editor';
import { leadsTo } from 'triangle/files';
import { beat, hearAll, heard, muted, playing, soloed, soundingIn, toggleMute, toggleSolo } from '../play/clips.ts';
import { game } from '../play/play.ts';
import { withKey } from '../project/nodes.ts';
import { askName } from '../state.ts';
import { Button, NumberField, Row, Select } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { openMenu } from '../ui/overlays.tsx';

type EffectKind = EffectDef['kind'];
const KINDS: Readonly<Record<EffectKind, string>> = { lowPass: 'Low-pass', highPass: 'High-pass', reverb: 'Reverb', delay: 'Delay', compressor: 'Compressor', limiter: 'Limiter' };
const UNITS: Readonly<Record<string, string>> = { cutoff: 'Hz', time: 's', threshold: 'dB', ceiling: 'dB', ratio: ': 1' };

/** All settings that a bus can have. Only the master has a ceiling. */
export type AnyBus = BusDef & MasterDef;
export type Buses = Readonly<Record<string, AnyBus>>;

export const chosenBus = signal('Music');

const COLORS = ['#B79CFF', '#FFB224', '#4CC9F0', '#C9CEDA', '#7BC96F', '#E97B5A'] as const;
export const busColor = (buses: Buses, name: string): string => (name === 'Master' ? '#E6E8EE' : COLORS[Math.max(Object.keys(buses).filter((each) => each !== 'Master').indexOf(name), 0) % COLORS.length]!);

/** The quietest and the loudest that a fader and a meter show, in decibels. */
const SILENT = -60;
const MOST = 6;
const toDb = (volume: number): number => (volume <= 0 ? SILENT : Math.max(20 * Math.log10(volume), SILENT));
const fromDb = (db: number): number => (db <= SILENT ? 0 : Math.min(Number((10 ** (db / 20)).toFixed(4)), LOUDEST));

/** Where a fader stands for some decibels, from 0 at the bottom to 1 at the top. The loud ones have more room, as on a mixing desk. */
const MARKS = [[SILENT, 0], [-12, 0.46], [0, 0.72], [MOST, 1]] as const;
const along = (value: number, from: 0 | 1, to: 0 | 1): number => {
  const next = MARKS.findIndex((mark, index) => index > 0 && (value <= mark[from] || index === MARKS.length - 1));
  const [a, b] = [MARKS[next - 1]!, MARKS[next]!];
  return a[to] + Math.min(Math.max((value - a[from]) / (b[from] - a[from]), 0), 1) * (b[to] - a[to]);
};
const heightOf = (db: number): number => along(db, 0, 1);
const dbAt = (height: number): number => Math.round(along(height, 1, 0) * 2) / 2;

// What is heard

interface Meters {
  readonly levels: Readonly<Record<string, readonly [number, number]>>;
  /** By how many decibels the limiter turns the sound down. */
  readonly takes: number;
  readonly sounding: readonly Sounding[];
}

const NOTHING: Meters = { levels: {}, takes: 0, sounding: [] };
export const meters = signal<Meters>(NOTHING);
/** What a meter falls to from one picture to the next, so that the eye can follow. */
const FALL = 0.88;

/** Reads the sound for as long as the sheet is open. */
export function useMeters(buses: Buses): void {
  void beat.value;
  useEffect(() => {
    let isOver = false;
    void heard().then((audio) => {
      if (isOver) return;
      if (audio === null) { if (meters.peek() !== NOTHING) meters.value = NOTHING; return; }
      const before = meters.peek().levels;
      const levels = Object.fromEntries(['Master', ...Object.keys(buses)].map((name) => {
        // The bus may be newer than the game that runs.
        let now: readonly [number, number] = [0, 0];
        try { now = audio.levels(name); } catch { /* It stays silent. */ }
        const [left, right] = before[name] ?? [0, 0];
        return [name, [Math.max(now[0], left * FALL), Math.max(now[1], right * FALL)] as const];
      }));
      meters.value = { levels, takes: audio.master.reduction, sounding: soundingIn(audio) };
    });
    return () => { isOver = true; };
  }, [beat.value, playing.value, game.value, buses]);
}

// The strips

interface MixerProps {
  readonly buses: Buses;
  readonly onChange: (name: string, next: AnyBus, key: string | null, label?: string) => void;
  /** Puts the volume of all buses back at once. */
  readonly onReset: () => void;
  readonly onRemove: (name: string) => void;
}

/** Those that can't be taken out. */
export const isFixed = (name: string): boolean => ['Master', 'Music', 'SFX'].includes(name);

export function Mixer({ buses, onChange, onReset, onRemove }: MixerProps) {
  useMeters(buses);
  const names = Object.keys(buses).filter((name) => name !== 'Master');
  const add = async (): Promise<void> => {
    const name = await askName('New bus', 'Name', 'Ambience', 'Add', (text) => (text.trim() === '' ? 'It needs a name' : Object.hasOwn(buses, text.trim()) || text.trim() === 'Master' ? 'There is one with this name' : null));
    if (name === null) return;
    onChange(name.trim(), {}, null, `Add ${name.trim()}`);
    chosenBus.value = name.trim();
  };
  return (
    <div class="panel" style="flex: 1 1 0">
      <div class="head"><span style="display: inline-flex"><Icon name="bus" /></span><span class="grow title">Mixer</span>
        <Button small icon="add" onClick={() => void add()}>Bus</Button>
        <Button small title="All faders to 0 dB, and nothing muted or alone" onClick={() => { hearAll(); onReset(); }}>Reset levels</Button>
      </div>
      <div class="mixer">
        {['Master', ...names].map((name) => <Strip key={name} name={name} def={buses[name] ?? {}} color={busColor(buses, name)} onChange={(next, key) => onChange(name, next, key)} onRemove={isFixed(name) ? null : () => onRemove(name)} />)}
      </div>
    </div>
  );
}

function Strip({ name, def, color, onChange, onRemove }: { name: string; def: AnyBus; color: string; onChange: (next: AnyBus, key: string | null) => void; onRemove: (() => void) | null }) {
  const { volume = 1, effects = [], output = 'Master' } = def;
  const db = toDb(volume);
  const [isMuted, isAlone] = [muted.value.has(name), soloed.value.has(name)];
  const reset = (): void => onChange(withKey(def, 'volume', undefined), null);
  const setDb = (next: number): void => onChange(withKey(def, 'volume', next === 0 ? undefined : fromDb(next)), `volume ${name}`);
  return (
    <div class={`strip ${chosenBus.value === name ? 'picked' : ''}`} role="group" aria-label={`Bus ${name}`} onClick={() => { chosenBus.value = name; }}
      onContextMenu={(event) => { event.preventDefault(); chosenBus.value = name; openMenu({ x: event.clientX, y: event.clientY }, [
        { label: isMuted ? 'Hear it again' : 'Mute', icon: 'muted' as const, run: () => toggleMute(name) },
        { label: 'Volume to 0 dB', icon: 'reset' as const, run: reset },
        ...(onRemove === null ? [] : [null, { label: 'Delete', icon: 'delete' as const, danger: true, run: onRemove }]),
      ]); }}>
      <div class="name"><span class="dot round" style={`width: 9px; height: 9px; background: ${color}`} /><b class="grow cut">{name}</b></div>
      <div class="effects">
        {effects.map((each, index) => <span key={index} class={each.enabled === false ? 'mut' : ''}>{KINDS[each.kind]}</span>)}
        {name === 'Master' ? <LimiterLight /> : effects.length === 0 && <span class="mut">No effects</span>}
      </div>
      <div class="levels">
        <input type="range" class="fader" aria-label={`Volume of ${name}`} aria-valuetext={`${db.toFixed(1)} dB`} title="Up to +6 dB. Double-click for 0 dB, where the line is" min={0} max={100} step="any" value={heightOf(db) * 100}
          onInput={(event) => setDb(dbAt(event.currentTarget.valueAsNumber / 100))} onDblClick={reset}
          onKeyDown={(event) => { const by = { ArrowUp: 0.5, ArrowRight: 0.5, ArrowDown: -0.5, ArrowLeft: -0.5, PageUp: 3, PageDown: -3 }[event.key]; if (by === undefined) return; event.preventDefault(); setDb(Math.min(Math.max(Math.round((db + by) * 2) / 2, SILENT), MOST)); }} />
        <Meter name={name} />
      </div>
      <div class="mono" style="text-align: center">{db <= SILENT ? '−∞' : db.toFixed(1)} dB</div>
      <div class="pair">
        <Button small icon="muted" class={isMuted ? 'off' : ''} aria-pressed={isMuted} title="Not heard here in the editor, also in the running game. Exports aren’t changed." onClick={(event) => { event.stopPropagation(); toggleMute(name); }}>Mute</Button>
        <Button small icon="solo" on={isAlone} disabled={name === 'Master'} title="Hear only this one, here in the editor" onClick={(event) => { event.stopPropagation(); toggleSolo(name); }}>Solo</Button>
      </div>
      <div class="mono mut out cut">→ {name === 'Master' ? 'Speakers' : output}</div>
    </div>
  );
}

/** By itself, so that not all of a strip is drawn each time. */
function Meter({ name }: { name: string }) {
  const [left, right] = meters.value.levels[name] ?? [0, 0];
  return <>{[left, right].map((level, side) => <span key={side} class="level" role="meter" aria-label={`${name}, ${side === 0 ? 'left' : 'right'}`} aria-valuemin={0} aria-valuemax={LOUDEST} aria-valuenow={Number(level.toFixed(2))}><span style={`clip-path: inset(${100 * (1 - heightOf(toDb(level)))}% 0 0 0)`} /></span>)}</>;
}

/** How long the light stays on, in milliseconds. A loud moment is too short to see. */
const AFTERGLOW = 700;

/** Lights up while the master's limiter turns the sound down. */
function LimiterLight() {
  const { takes } = meters.value;
  const [shown, setShown] = useState({ takes: 0, until: 0 });
  useEffect(() => {
    const now = performance.now();
    setShown((last) => (takes > last.takes ? { takes, until: now + AFTERGLOW } : meters.value !== NOTHING && now < last.until ? last : { takes, until: now + AFTERGLOW }));
  }, [meters.value]);
  // Less can't be heard.
  const isOn = shown.takes > 0.1;
  return <span class={isOn ? 'on' : ''} role="status" aria-label="Limiter" title="Turns the sound down where it would be louder than the ceiling, so that it doesn’t crackle. It lights up while it does.">{isOn ? `Limiter −${shown.takes.toFixed(1)}` : 'Limiter'}</span>;
}

// The settings of a bus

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

const panText = (pan: number): string => (pan === 0 ? 'C' : `${pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(pan) * 100)}`);

export function BusSettings({ name, buses, onChange, onRemove }: { name: string; buses: Buses; onChange: (next: AnyBus, key: string | null) => void; onRemove: () => void }) {
  const { [name]: def = {} } = buses;
  const { effects = [], duck, pan = 0, output = 'Master' } = def;
  const others = Object.keys(buses).filter((each) => each !== name && each !== 'Master');
  const setEffect = (index: number, next: EffectDef, key: string | null): void => onChange({ ...def, effects: effects.with(index, next) }, key);
  const setEffects = (next: readonly EffectDef[]): void => onChange(next.length === 0 ? withKey(def, 'effects', undefined) : { ...def, effects: next }, null);
  /** What would lead back to this bus is silent in browsers. */
  const wouldTurn = (next: AnyBus): boolean => { const all = { ...buses, [name]: next }; return Object.keys(all).some((each) => { const { output: to, duck: by } = all[each]!; return (to !== undefined && leadsTo(all, to, each)) || (by !== undefined && leadsTo(all, each, by.by)); }); };
  return (
    <>
      <div class="head"><span class="grow cut">Bus · {name}</span>{!isFixed(name) && <Button small flat icon="delete" title="Delete this bus" onClick={onRemove} />}</div>
      <div style="height: 8px" />
      <Row label="Volume"><NumberField label="Volume" unit="dB" digits={1} step={0.5} min={SILENT} max={MOST} value={toDb(def.volume ?? 1)} onChange={(value, dragging) => onChange(withKey(def, 'volume', value === null || value === 0 ? undefined : fromDb(value)), dragging ? 'volume' : null)} /></Row>
      {name !== 'Master' && (
        <>
          <Row label="Pan" title="Double-click the slider for the middle"><input type="range" class="grow" aria-label="Pan" aria-valuetext={panText(pan)} min={-1} max={1} step={0.05} value={pan} onInput={(event) => { const next = event.currentTarget.valueAsNumber; onChange(withKey(def, 'pan', next === 0 ? undefined : next), 'pan'); }} onDblClick={() => onChange(withKey(def, 'pan', undefined), null)} /><span class="mono" style="min-width: 7px">{panText(pan)}</span></Row>
          <Row label="Output" title="What it goes through next"><Select label="Output" value={output} options={['Master', ...others.map((each) => ({ value: each, label: each, disabled: each !== output && wouldTurn({ ...def, output: each }) }))]} onChange={(next) => onChange(withKey(def, 'output', next === 'Master' ? undefined : next), null)} /></Row>
          <Row label="Max voices" title="One more ends the least important sound, or else the oldest"><NumberField label="Max voices" whole step={1} min={1} value={def.maxVoices ?? 16} onChange={(value) => onChange(withKey(def, 'maxVoices', value === null || value === 16 ? undefined : value), 'voices')} /></Row>
        </>
      )}
      <div class="section"><span class="grow">Effects, top runs first</span><Button small icon="add" onClick={(event) => openMenu(event.currentTarget, (Object.keys(KINDS) as EffectKind[]).map((kind) => ({ label: KINDS[kind], icon: 'effect' as const, run: () => setEffects([...effects, { kind } as EffectDef]) })))}>Effect</Button></div>
      {effects.map((each, index) => (
        <div key={index}>
          <div class="row"><b class="grow">{KINDS[each.kind]}</b><Button small flat icon="up" title="Up" disabled={index === 0} onClick={() => setEffects(effects.toSpliced(index, 1).toSpliced(index - 1, 0, each))} /><Button small flat icon="close" title="Take it out" onClick={() => setEffects(effects.toSpliced(index, 1))} /></div>
          {Object.keys(EFFECT_SETTINGS[each.kind]).map((key) => <Setting key={key} kind={each.kind} name={key} value={(each as unknown as Record<string, number>)[key]} onChange={(next, dragging) => setEffect(index, withKey(each, key, next), dragging ? `${index}.${key}` : null)} />)}
        </div>
      ))}
      {effects.length === 0 && <div class="row mut">None. Low-pass, high-pass, reverb, delay, compressor, limiter.</div>}
      {name === 'Master' ? (
        <>
          <div class="section">Limiter, always the last</div>
          <Setting kind="limiter" name="ceiling" value={def.ceiling} onChange={(next, dragging) => onChange(withKey(def, 'ceiling', next), dragging ? 'ceiling' : null)} />
          <div class="row mut">The game never gets louder than this. Loud sounds at the same time would crackle otherwise.</div>
        </>
      ) : (
        <>
          <div class="section">Ducking</div>
          <Row label="Quieter while"><Select label="The bus that it makes room for" value={duck?.by ?? ''} options={[...others.map((each) => ({ value: each, label: `${each} plays`, disabled: each !== duck?.by && wouldTurn({ ...def, duck: { by: each } }) })), { value: '', label: 'never' }]} onChange={(by) => onChange(withKey(def, 'duck', by === '' ? undefined : { ...duck, by }), null)} /></Row>
          {duck && (
            <>
              <Row label="By"><NumberField label="By" unit="dB" step={0.5} min={SILENT} max={0} value={-(duck.db ?? 9)} onChange={(value, dragging) => onChange({ ...def, duck: withKey(duck, 'db', value === null ? undefined : Math.abs(value)) }, dragging ? 'db' : null)} /></Row>
              {([['attack', 'Goes down in', 0.05, 0.01], ['release', 'Comes back in', 0.4, 0.05]] as const).map(([key, label, usual, step]) => <Row key={key} label={label}><NumberField label={label} unit="s" step={step} min={0} value={duck[key] ?? usual} onChange={(value, dragging) => onChange({ ...def, duck: withKey(duck, key, value ?? undefined) }, dragging ? key : null)} /></Row>)}
            </>
          )}
        </>
      )}
    </>
  );
}
