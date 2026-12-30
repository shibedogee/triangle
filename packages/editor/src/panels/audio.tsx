/** The Audio sheet: the sounds of the project, and the mixer that they play through. It is heard as the game will sound. */
import { effect, signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { type ClipDef, fadeAt, type TempoChange } from 'triangle/editor';
import { addFiles, chooseFiles, listClip } from '../files.ts';
import { beat, busesOf, closeSound, followRegion, forgetLine, holdLine, isOn, isOutdated, moveLine, placeOf, playClip, playing, speakerRate, tempoMapOf, toggleClip, withBeats } from '../play/clips.ts';
import { game } from '../play/play.ts';
import { withKey } from '../project/nodes.ts';
import { nameOf } from '../project/project.ts';
import { colorOf, regionsIn, withRegions } from '../project/regions.ts';
import { asLength, readSoundFacts, type SoundFacts } from '../project/sound-file.ts';
import { toWav } from '../project/wav.ts';
import { attempt, chosenFile, confirm, project, sheetStatus, toast, view } from '../state.ts';
import { Button, Check, NumberField, Row, Select, Split, useSize } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { rulerTimes } from '../ui/ruler.ts';
import { press } from '../ui/ways.tsx';
import { replaceFile } from '../remedies.ts';
import { fileMenu } from './files.tsx';
import { type AnyBus, type Buses, busColor, BusSettings, chosenBus, meters, Mixer, useMeters } from './mixer.tsx';
import { chosenOf, looping, mark, RegionLane, RegionSettings, useSound } from './regions.tsx';

sheetStatus.Audio = () => {
  const { length } = meters.value.sounding;
  return `Audio: ${speakerRate.value === 0 ? '' : `${speakerRate.value / 1000} kHz, `}${length} ${length === 1 ? 'voice' : 'voices'}`;
};

const filter = signal('');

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
  const { clips: listed = {}, buses: changed } = open.settings.value.value.audio ?? {};
  const buses = busesOf(open);
  const setBus = (name: string, next: AnyBus, key: string | null = null, label = `Change ${name}`): void => change(label, { buses: { ...open.settings.value.peek().audio?.buses, [name]: next } }, key);
  const setClip = (next: ClipDef, key: string | null = null): void => {
    if (next.bpm !== undefined && tempoMapOf(next) === null) {
      return toast('info', 'The tempo stays as it was', 'With that, a tempo change would come before the one in front of it.', { label: 'Change it, and take those out', run: () => setClip(inOrder(next)) });
    }
    change(`Change ${nameOf(file!)}`, { clips: { ...listed, [file!]: next } }, key);
  };
  /** Also where clips and other buses name it. */
  const removeBus = async (name: string): Promise<void> => {
    if (!(await confirm(`Delete the bus ${name}?`, 'Clips on it play on SFX afterwards.', 'Delete', true))) return;
    const { [name]: _old, ...rest } = open.settings.value.peek().audio?.buses ?? {};
    const freed = Object.fromEntries(Object.entries(rest).map(([each, def]) => [each, withKey(def.output === name ? withKey(def, 'output', undefined) : def, 'duck', def.duck?.by === name ? undefined : def.duck)]));
    change(`Delete ${name}`, { buses: freed, clips: Object.fromEntries(Object.entries(listed).map(([path, clip]) => [path, clip.bus === name ? withKey(clip, 'bus', undefined) : clip])) });
  };
  const bus = Object.hasOwn(buses, chosenBus.value) || chosenBus.value === 'Master' ? chosenBus.value : 'SFX';
  const def = file === null ? undefined : listed[file];
  return (
    <div class="body">
      <Clips clips={clips} chosen={file} listed={listed} buses={buses} />
      <Split size={view.left} side="left" />
      <div class="main">
        {file !== null && <Clip key={file} path={file} def={def ?? {}} onChange={setClip} />}
        <Mixer buses={buses} onChange={setBus} onRemove={(name) => void removeBus(name)}
          onReset={() => change('Reset levels', { buses: Object.fromEntries(Object.entries(changed ?? {}).map(([name, each]) => [name, withKey(each, 'volume', undefined)])) })} />
        <Listening buses={buses} />
      </div>
      <Split size={view.right} side="right" />
      <div class="panel" style={`width: ${view.right.value || 304}px`}>
        <div class="scroll" style="padding-bottom: 10px">
          <BusSettings key={bus} name={bus} buses={buses} onChange={(next, key) => setBus(bus, next, key)} onRemove={() => void removeBus(bus)} />
          {file !== null && def !== undefined && <ClipSettings path={file} def={def} buses={buses} onChange={setClip} />}
        </div>
      </div>
    </div>
  );
}

/** Looks at the sound for each picture. It is by itself, so that the sheet isn't drawn as often. */
function Listening({ buses }: { buses: Buses }) {
  useMeters(buses);
  return null;
}

// The list of clips

const known = new WeakMap<Uint8Array, SoundFacts | null>();
/** Goes up when a length was found that only reading a whole file tells. */
const found = signal(0);
/** They are read one after the other. */
let reading: Promise<void> = Promise.resolve();

function factsOf(bytes: Uint8Array): SoundFacts | null {
  void found.value;
  const before = known.get(bytes);
  if (before !== undefined) return before;
  const facts = readSoundFacts(bytes);
  known.set(bytes, facts);
  if (facts === null || facts.seconds === null) {
    reading = reading.then(async () => {
      const { duration } = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes.slice().buffer);
      known.set(bytes, { rate: 0, channels: 0, ...facts, seconds: duration });
      found.value += 1;
    }).catch(() => {});
  }
  return facts;
}

function Clips({ clips, chosen, listed, buses }: { clips: readonly string[]; chosen: string | null; listed: Readonly<Record<string, ClipDef>>; buses: Buses }) {
  const open = project.value!;
  const wanted = filter.value.trim().toLowerCase();
  const shown = clips.filter((path) => path.toLowerCase().includes(wanted));
  const choose = (path: string): void => {
    chosenFile.value = path;
    if (listed[path] !== undefined) chosenBus.value = listed[path].bus ?? 'SFX';
  };
  return (
    <div class="panel" style={`width: ${view.left.value || 264}px`}>
      <div class="head"><span class="grow">Clips</span><Button small icon="import" onClick={() => void chooseFiles({ accept: 'audio/*' }).then((files) => addFiles(files))}>Import…</Button></div>
      <div style="padding: 8px 12px"><input class="field" type="search" aria-label="Filter clips" placeholder="Filter clips" value={filter.value} onInput={(event) => { filter.value = event.currentTarget.value; }} /></div>
      <div class="scroll" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (event.dataTransfer) void addFiles([...event.dataTransfer.files]); }}>
        {shown.map((path) => {
          const bus = listed[path]?.bus ?? 'SFX';
          const bytes = open.bytes(path);
          const seconds = (bytes && factsOf(bytes)?.seconds) ?? null;
          return (
            <div key={path} class={`item clip ${path === chosen ? 'selected' : ''} ${listed[path] === undefined ? 'off' : ''}`} role="button" tabIndex={0} title={listed[path] === undefined ? 'The project file doesn’t list this sound, so games can’t play it' : path} onClick={() => choose(path)}
              onKeyDown={(event) => { if (event.target === event.currentTarget && event.key === 'Enter') choose(path); }} onContextMenu={(event) => { event.preventDefault(); fileMenu({ x: event.clientX, y: event.clientY }, path); }}>
              <button type="button" class="caret" aria-label={`${isOn(path) ? 'Pause' : 'Play'} ${nameOf(path)}`} onClick={(event) => { event.stopPropagation(); choose(path); void attempt('Could not play it', () => toggleClip(path, path === chosen && looping.peek())); }}><Icon name={isOn(path) ? 'pause' : 'play'} /></button>
              <span class="grow cut">{nameOf(path)}</span>
              {listed[path] === undefined ? <Button small flat onClick={(event) => { event.stopPropagation(); listClip(path); }}>Add</Button> : <span class="mono" style={`color: ${busColor(buses, bus)}`}>{bus}</span>}
              <span class="mono mut length">{seconds === null ? '' : asLength(seconds)}</span>
            </div>
          );
        })}
        {shown.length === 0 && <div class="row mut">{clips.length === 0 ? 'No sounds yet. Drop WAV, OGG or MP3 files here.' : 'No clip has this in its name.'}</div>}
      </div>
      <NowPlaying buses={buses} />
    </div>
  );
}

/** From this length on, in seconds, one wants to know where a sound is that repeats. */
const LONG = 30;

function NowPlaying({ buses }: { buses: Buses }) {
  const { sounding } = meters.value;
  const room = Object.entries(buses).reduce((sum, [name, { maxVoices = 16 }]) => (name === 'Master' ? sum : sum + maxVoices), 0);
  return (
    <>
      <div class="head" style="border-top: 1px solid var(--line)">Now playing</div>
      <div class="sounding" role="group" aria-label="Now playing">
        {sounding.map(({ clip, bus, time, duration, loops }, index) => <div key={index} class="row mono"><span class="grow cut" title={clip}>{nameOf(clip)}</span><span style={`color: ${busColor(buses, bus)}`}>{bus}</span><span class="mut">{loops && duration < LONG ? 'loop' : `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`}</span></div>)}
        <div class="row mut">{sounding.length} of {room} voices in use</div>
        <div class="row mut" style="padding-top: 4px">Browsers allow no sound before the first click or key press. The game waits for it by itself.</div>
      </div>
    </>
  );
}

// One clip

const isRaw = (path: string): boolean => /\.(wav|flac)$/i.test(path);

function ClipSettings({ path, def, buses, onChange }: { path: string; def: ClipDef; buses: Buses; onChange: (next: ClipDef, key?: string | null) => void }) {
  const hasRegions = Object.keys(def.regions ?? {}).length > 0;
  const kind = path.slice(path.lastIndexOf('.') + 1).toUpperCase();
  return (
    <>
      <div class="section"><span class="cut">Clip · {nameOf(path)}</span></div>
      <Row label="Bus"><Select label="Bus of the clip" value={def.bus ?? 'SFX'} options={Object.keys(buses).filter((name) => name !== 'Master')} onChange={(name) => { onChange(withKey(def, 'bus', name === 'SFX' ? undefined : name)); chosenBus.value = name; }} /></Row>
      <Row label="Beats a minute" title="For music, so that it can change on a beat"><NumberField label="Beats per minute" step={1} min={1} placeholder="none" value={def.bpm} onChange={(value, dragging) => onChange(withKey(value === null ? withKey(def, 'tempoChanges', undefined) : def, 'bpm', value ?? undefined), dragging ? 'bpm' : null)} /></Row>
      <Row label="Load"><Select label="Load mode" value={def.stream === true && !hasRegions ? 'stream' : ''} disabled={hasRegions}
        title={hasRegions ? 'A clip with regions is always decoded, since they begin on the exact sample' : 'Decoded, a minute of stereo takes some 23 MB of memory, and starts and repeats on the exact sample. A stream takes only what its file has, for long music.'}
        options={[{ value: '', label: 'Decode into memory' }, { value: 'stream', label: 'Stream from file' }]} onChange={(next) => onChange(withKey(def, 'stream', next === 'stream' ? true : undefined))} /></Row>
      <Row label="Export as"><Select label="Export format" value={isRaw(path) && def.encode !== false ? 'vorbis' : ''} disabled={!isRaw(path)} title={isRaw(path) ? 'Presets that leave all sounds as they are, such as Debug, do so in any case' : 'It is compressed already. A second time would only cost quality.'}
        options={[...(isRaw(path) ? [{ value: 'vorbis', label: 'Ogg Vorbis, quality 5' }] : []), { value: '', label: `${kind}, unchanged` }]} onChange={(next) => onChange(withKey(def, 'encode', next === '' ? false : undefined))} /></Row>
      {def.bpm !== undefined && (
        <>
          <div class="section"><span class="grow">Tempo</span><Check value={withBeats.value} onChange={(next) => { withBeats.value = next; }}>Hear beats</Check></div>
          <Row label="Beats a bar"><NumberField label="Beats per bar" whole step={1} min={1} value={def.beatsPerBar ?? 4} onChange={(value) => onChange(withKey(def, 'beatsPerBar', value === null || value === 4 ? undefined : value))} /></Row>
          <Row label="First beat"><NumberField label="First beat" unit="s" step={0.01} min={0} value={def.firstBeat ?? 0} onChange={(value, dragging) => onChange(withKey(def, 'firstBeat', value || undefined), dragging ? 'firstBeat' : null)} /></Row>
          <TempoChanges def={def} onChange={onChange} />
        </>
      )}
      <RegionSettings path={path} def={def} onChange={onChange} />
    </>
  );
}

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
      <div class="section"><span class="grow">Tempo changes</span><Button small icon="add" title="Where the music gets faster or slower" onClick={() => set([...changes, { beat: last === undefined ? 4 * (def.beatsPerBar ?? 4) : Math.round(beatOf(last)) + 4 * map.beatsPerBarAt(beatOf(last)), bpm: last?.bpm ?? def.bpm! }])}>Change</Button></div>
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

const sizeOf = (bytes: number): string => (bytes < 1024 ** 2 ? `${Math.max(Math.round(bytes / 1024), 1)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`);

interface LineProps {
  readonly path: string;
  /** Seconds of the whole clip. */
  readonly duration: number;
}

/** What follows the line while a clip plays is by itself, so that the sound wave isn't drawn each time. */
const ClipLine = ({ path, duration }: LineProps) => <span class="playhead" style={`left: ${Math.min(placeOf(path) / duration, 1) * 100}%`} />;

function ClipTime({ path, duration }: LineProps) {
  const length = duration.toFixed(2);
  return <span style="color: var(--text); white-space: pre">{Math.min(placeOf(path), duration).toFixed(2).padStart(length.length)} / {length} s</span>;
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

/** Pixels of a bar of the sound wave, and between two. */
const [BAR, GAP] = [4, 2];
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
  const facts = bytes === null ? null : factsOf(bytes);
  const isListed = open.settings.value.value.audio?.clips?.[path] !== undefined;
  const duration = buffer?.duration ?? 0;
  useEffect(() => {
    if (bytes === null) return;
    let isOver = false;
    // Only reads the file, so it needs no click first.
    const read = (rate: number): Promise<AudioBuffer> => new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.slice().buffer);
    // With its own rate, so that a trimmed sound has the same samples. Not every browser takes each one.
    (async () => read(readSoundFacts(bytes)?.rate ?? 48_000))().catch(() => read(48_000)).then((next) => { if (!isOver) setBuffer(next); }, () => { if (!isOver) setFailed(true); });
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
    context.beginPath();
    for (let x = 0; x + BAR <= width; x += BAR + GAP) {
      let most = 0;
      const last = (x + BAR + GAP) * step;
      for (let index = Math.floor(x * step); index < last; index += Math.max(Math.floor(step / 8), 1)) most = Math.max(most, Math.abs(data[index] ?? 0));
      const tall = Math.max(most * fadeAt((x / width) * buffer.duration, buffer.duration, def) * height * 0.94, 2);
      context.roundRect(x, (height - tall) / 2, BAR, tall, 1);
    }
    context.fill();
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
    <div class="panel sound">
      <div class="head"><span class="grow cut title">Clip · {nameOf(path)}</span>{buffer && <span class="mono"><ClipTime path={path} duration={duration} />{facts !== null && facts.rate > 0 ? ` · ${facts.rate / 1000} kHz` : ''} · {buffer.numberOfChannels === 1 ? 'mono' : buffer.numberOfChannels === 2 ? 'stereo' : `${buffer.numberOfChannels} channels`} · {sizeOf(bytes?.length ?? 0)}</span>}</div>
      <div class="tools">
        <Button on icon={isOn(path) ? 'pause' : 'play'} aria-pressed={isOn(path)} title={isOn(path) ? 'The line stays where it is (Space)' : 'Plays from the line on (Space)'} onClick={toggle}>{isOn(path) ? 'Pause' : 'Preview'}</Button>
        <Button icon="loop" on={looping.value} title="Begins again at its end, or at that of its region" onClick={() => { looping.value = !looping.peek(); if (playing.peek()?.path === path) playing.peek()!.voice.loop = looping.peek(); }}>Loop</Button>
        <Button icon="trim" disabled={buffer === null || range === null} title="Drag over the picture to choose a part" onClick={() => void change('Trim', (channels) => channels.map((data) => data.slice(Math.floor(range!.from * buffer!.sampleRate), Math.ceil(range!.to * buffer!.sampleRate))), range!)}>Trim to selection</Button>
        <Button icon="normalize" disabled={buffer === null} title="As loud as it can be" onClick={() => void change('Normalize', (channels) => { const top = Math.max(...channels.map((data) => data.reduce((most, value) => Math.max(most, Math.abs(value)), 0))); return top === 0 ? channels : channels.map((data) => data.map((value) => (value / top) * 0.98)); })}>Normalize</Button>
        <span class="grow" />
        {([['fadeIn', 'Fade in'], ['fadeOut', 'Fade out']] as const).map(([key, label]) => <label key={key} class="fade"><span class="mut">{label}</span><NumberField label={label} unit="ms" step={10} min={0} max={Math.max(Math.floor(duration * 1000), 0)} disabled={buffer === null || !isListed} value={Math.round((def[key] ?? 0) * 1000)} onChange={(value, dragging) => onChange(withKey(def, key, value ? Number((value / 1000).toFixed(4)) : undefined), dragging ? key : null)} /></label>)}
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
