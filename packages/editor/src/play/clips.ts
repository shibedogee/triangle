/** Plays single clips of the project in the editor, through its mixer. So they are heard as in the game. */
import { batch, effect, signal, type Signal } from '@preact/signals';
import { type AudioSystem, type BusDef, type ClipDef, createAudio, type MasterDef, type MixerDef, type RegionSpan, type Sounding, type SyncedTrackDef, type SyncedTracks, type Tempo, TempoMap, tempoOf } from 'triangle/editor';
import type { OpenProject } from '../project/project.ts';
import { toWav } from '../project/wav.ts';
import { project } from '../state.ts';
import { game, state } from './play.ts';

/** `beats` is the tempo that beats along, if one does. */
interface Playing {
  readonly path: string;
  readonly voice: SyncedTracks;
  readonly beats: string | null;
  /** Null if all of the clip plays. `span` is where the region was when it was last looked at. */
  readonly region: { readonly name: string; span: RegionSpan } | null;
}

export const playing = signal<Playing | null>(null);
/** Whether clips that have a tempo are played with a sound on each beat. */
export const withBeats = signal(false);
/** Counts pictures while something plays, for the meters and the line of the clip. */
export const beat = signal(0);
/** The clip that plays as soon as it can: when it is loaded, or when its line is let go. */
const waiting = signal<{ readonly path: string; readonly loop: boolean; readonly region: string | null } | null>(null);
/** Where the line of a clip stands while it doesn't play. All others are at their start. */
const rest = signal({ path: '', time: 0 });

// The engine's own sound, with the mixer of the project

interface Heard {
  readonly bytes: Uint8Array | null;
  /** In its file and at its ends. */
  readonly fades: string;
}

/** `files` are the sounds as they were read. */
let system: { readonly made: Promise<AudioSystem>; readonly key: string; readonly files: Map<string, Heard>; readonly clips: Record<string, ClipDef> } | null = null;
/** Samples per second of what goes to the speakers, once a sound was heard. */
export const speakerRate = signal(0);

/** As the project file has them, with the master among them if it was changed. */
export function busesOf(open: OpenProject): Record<string, BusDef & MasterDef> {
  return { Music: {}, SFX: {}, ...open.settings.value.value.audio?.buses };
}

export function mixerOf(open: OpenProject): MixerDef {
  const { Master: master = {}, ...buses } = busesOf(open);
  return { clips: {}, buses, master };
}

const fadesOf = (path: string): Pick<ClipDef, 'fadeIn' | 'fadeOut'> => {
  const { fadeIn = 0, fadeOut = 0 } = project.peek()!.settings.value.peek().audio?.clips?.[path] ?? {};
  return { fadeIn, fadeOut };
};
const isCurrent = (path: string): boolean => {
  const file = system?.files.get(path);
  return file === undefined || (file.bytes === project.peek()!.bytes(path) && file.fades === JSON.stringify(fadesOf(path)));
};

/** A new one is made after the mixer has changed, so that effects are heard as they are set, and for a file or its fades that have changed. */
function sound(path: string): Promise<AudioSystem> {
  const open = project.peek()!;
  const mixer = mixerOf(open);
  const key = JSON.stringify(mixer);
  if (system?.key !== key || !isCurrent(path)) {
    void system?.made.then((old) => old.destroy());
    const files = new Map<string, Heard>();
    /** Filled in before each clip is loaded. Its regions and how it is loaded don't matter here. */
    const clips: Record<string, ClipDef> = {};
    const loadFile = async (name: string): Promise<ArrayBuffer> => {
      if (name.startsWith(BEATS)) return beatsAsSound(name);
      const bytes = open.bytes(name);
      files.set(name, { bytes, fades: JSON.stringify(clips[name]) });
      return (bytes ?? new Uint8Array()).slice().buffer;
    };
    const made = createAudio({ mixer: { ...mixer, clips }, loadFile });
    system = { made, key, files, clips };
    void made.then((audio) => { speakerRate.value = audio.sampleRate; silence(audio); }, () => {});
  }
  if (!system!.files.has(path)) system!.clips[path] = fadesOf(path);
  return system!.made;
}

// What isn't heard in the editor

/** Buses that are turned off or heard alone here. The project and its exports don't know of it. */
export const muted: Signal<ReadonlySet<string>> = signal(new Set());
export const soloed: Signal<ReadonlySet<string>> = signal(new Set());

function silence(audio: Pick<AudioSystem, 'bus'>): void {
  const buses = mixerOf(project.peek()!).buses;
  /** Itself, and what it leads to. */
  const ways = (name: string): readonly string[] => { const { output = 'Master' } = buses[name] ?? {}; return output === 'Master' ? [name] : [name, ...ways(output)]; };
  const alone = [...soloed.peek()].filter((name) => Object.hasOwn(buses, name));
  const isHeard = (name: string): boolean => alone.length === 0 || alone.some((each) => ways(each).includes(name) || ways(name).includes(each));
  for (const name of ['Master', ...Object.keys(buses)]) {
    // One that was added since isn't there yet.
    try { audio.bus(name).muted = muted.peek().has(name) || (name !== 'Master' && !isHeard(name)); } catch { /* It comes with the next one. */ }
  }
}

function silenceAll(): void {
  whileOpen(silence);
  const running = game.peek();
  if (running !== null) silence(running.audio);
}

const flipped = (names: ReadonlySet<string>, name: string): ReadonlySet<string> => { const next = new Set(names); if (!next.delete(name)) next.add(name); return next; };
export function toggleMute(name: string): void { muted.value = flipped(muted.peek(), name); silenceAll(); }
export function toggleSolo(name: string): void { soloed.value = flipped(soloed.peek(), name); silenceAll(); }
export function hearAll(): void { batch(() => { muted.value = new Set(); soloed.value = new Set(); }); silenceAll(); }
// A game that starts later doesn't know of it yet.
effect(() => { const running = game.value; if (running !== null && muted.peek().size + soloed.peek().size > 0) silence(running.audio); });
effect(() => { void project.value; batch(() => { muted.value = new Set(); soloed.value = new Set(); }); });

/** For what is set in the sound itself, if there is one. */
export const whileOpen = (run: (audio: AudioSystem) => void): void => void system?.made.then(run);

export function closeSound(): void {
  calls += 1;
  waiting.value = playing.value = null;
  whileOpen((old) => old.destroy());
  system = null;
}

/** Whether a clip would sound different if it were played anew. */
export const isOutdated = ({ path, beats }: Playing): boolean => system?.key !== JSON.stringify(mixerOf(project.peek()!)) || !isCurrent(path) || tempoToHear(path) !== beats;

const spanOf = (path: string, region: string | null): RegionSpan | undefined => (region === null ? undefined : project.peek()!.settings.value.peek().audio?.clips?.[path]?.regions?.[region]);

/** A region that plays and was moved in the meantime goes on in its new place: at its end, or at once if that has passed. */
export function followRegion({ path, voice, region }: Playing): void {
  if (region === null) return;
  const span = spanOf(path, region.name);
  if (span === undefined || (span.from === region.span.from && span.to === region.span.to)) return;
  region.span = span;
  voice.goTo({ from: span.from, to: span.to }, { leaveAt: (place) => Math.max(place, span.to) });
}

/** What the meters show: the clip that is played here, or else the game that runs. */
export async function heard(): Promise<Pick<AudioSystem, 'levels' | 'master' | 'sounding'> | null> {
  if (playing.peek() !== null && system !== null) return system.made;
  return state.peek() === 'running' ? game.peek()!.audio : null;
}

/** What plays now, in the editor or in the game, without the beats that go along. */
export const soundingIn = (audio: Pick<AudioSystem, 'sounding'>): readonly Sounding[] => audio.sounding.filter(({ clip }) => !clip.startsWith(BEATS));

// The beats of a clip

/** The name of a clip that is made here begins with this. What to make follows. */
const BEATS = 'beats:';
const BEATS_RATE = 24_000;

/** Null if the clip has no tempo, or one that can't be. */
export function tempoMapOf(def: ClipDef): TempoMap | null {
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

// Playing

/** Of several that are asked for while sounds load, only the last one plays. */
let calls = 0;

/** The clip and its beats, if they are to be heard. All of it is loaded then. */
async function tracksOf(audio: AudioSystem, path: string, beats: string | null): Promise<readonly SyncedTrackDef[]> {
  const track = { clip: path, bus: project.peek()!.settings.value.peek().audio?.clips?.[path]?.bus ?? 'SFX' };
  await audio.load(path);
  if (beats === null) return [track];
  const alone = audio.playSynced([track], { paused: true });
  const clip = BEATS + JSON.stringify({ ...JSON.parse(beats), seconds: alone.duration });
  alone.stop();
  await audio.load(clip);
  return [track, { clip, bus: 'SFX' }];
}

/** Plays a clip, or a region of it, from a place on. */
export async function playClip(path: string, loop = false, from = 0, region: string | null = null): Promise<void> {
  if (playing.peek()?.path !== path) {
    pause();
    rest.value = { path, time: from };
  }
  const call = ++calls;
  waiting.value = { path, loop, region };
  try {
    const beats = tempoToHear(path);
    const audio = await sound(path);
    const tracks = await tracksOf(audio, path, beats);
    if (call !== calls) return;
    // The line may have been moved in the meantime.
    const start = placeOf(path);
    const span = spanOf(path, region);
    playing.peek()?.voice.stop();
    const voice = audio.playSynced(tracks, { from: start, loop, ...(span && { region: { from: span.from, to: span.to } }) });
    // After its end there is nothing to hear.
    const [first, last] = [span?.from ?? 0, Math.min(span?.to ?? Infinity, voice.duration)];
    if (start > last - 0.01) voice.time = first;
    playing.value = { path, voice, beats, region: span ? { name: region!, span } : null };
    const step = (ms = performance.now()): void => {
      if (playing.peek()?.voice !== voice) return;
      audio.beginFrame(ms);
      audio.update({ x: 0, y: 0 });
      beat.value += 1;
      if (voice.playing) requestAnimationFrame(step);
      else batch(() => { playing.value = null; rest.value = { path, time: first }; });
    };
    requestAnimationFrame(step);
  } finally {
    if (call === calls) waiting.value = null;
  }
}

/** Whether a clip plays or is about to. */
export const isOn = (path: string): boolean => playing.value?.path === path || waiting.value?.path === path;

/** Whether only this region of it does. */
export const isRegionOn = (path: string, region: string): boolean => {
  const [next, now] = [waiting.value, playing.value];
  return next === null ? now?.path === path && now.region?.name === region : next.path === path && next.region === region;
};

/** Plays a region from its start, or from a place in it, or pauses it. */
export async function toggleRegion(path: string, region: string, loop = false, from = spanOf(path, region)!.from): Promise<void> {
  if (isRegionOn(path, region)) return pause();
  // Whatever plays ends, so that the line can go to the region.
  pause();
  moveLine(path, from);
  await playClip(path, loop, from, region);
}

/** Its line stays where it is. */
function pause(): void {
  calls += 1;
  const now = playing.peek();
  batch(() => {
    waiting.value = null;
    if (now === null) return;
    rest.value = { path: now.path, time: placeOf(now.path) };
    playing.value = null;
  });
  now?.voice.stop();
}

/** Plays a clip from its line on, or pauses it. */
export async function toggleClip(path: string, loop = false): Promise<void> {
  if (isOn(path)) pause();
  else await playClip(path, loop, placeOf(path));
}

// The line of a clip

/** Where the line of a clip is, in seconds. */
export function placeOf(path: string): number {
  const now = playing.value;
  if (now?.path !== path) return rest.value.path === path ? rest.value.time : 0;
  void beat.value;
  return Math.max(now.voice.time, 0);
}

/** Moves the line. A clip that plays goes on from there. */
export function moveLine(path: string, time: number): void {
  const now = playing.peek();
  if (now?.path === path) now.voice.time = time;
  else rest.value = { path, time };
}

/** Puts the line of all clips back to the start. */
export function forgetLine(): void {
  pause();
  rest.value = { path: '', time: 0 };
}

/** Milliseconds between the bits of the sound that are heard while the line is dragged. */
const BIT = 120;

/**
 * For as long as the line is dragged. Wherever it goes, a bit of the sound is heard, also of a clip that
 * is paused. What it returns lets the line go, and one that has played goes on from there if it may.
 */
export function holdLine(path: string): (mayGoOn: boolean) => void {
  const now = playing.peek();
  const after = now?.path === path ? { path, loop: now.voice.loop, region: now.region?.name ?? null } : waiting.peek()?.path === path ? waiting.peek() : null;
  const time = placeOf(path);
  batch(() => {
    pause();
    waiting.value = after;
    rest.value = { path, time };
  });
  let isOver = false;
  let timer = 0;
  let bit: SyncedTracks | null = null;
  void sound(path).then(async (audio) => {
    const tracks = await tracksOf(audio, path, tempoToHear(path));
    if (isOver) return;
    let last: number | null = null;
    const next = (): void => {
      audio.beginFrame(performance.now());
      const { time } = rest.peek();
      // The next one takes a moment to begin, and this one fades out until then.
      bit?.stop(BIT / 2000);
      bit = time === last ? null : audio.playSynced(tracks, { from: time });
      last = time;
    };
    next();
    timer = window.setInterval(next, BIT);
  });
  return (mayGoOn) => {
    if (isOver) return;
    isOver = true;
    clearInterval(timer);
    bit?.stop(BIT / 2000);
    // It may have been paused since.
    if (after === null || waiting.peek() !== after) return;
    // Beside its region, the rest of the clip is what someone wants to hear.
    const { time } = rest.peek();
    const span = spanOf(path, after.region);
    if (mayGoOn) void playClip(path, after.loop, time, span !== undefined && time >= span.from && time < span.to ? after.region : null);
    else waiting.value = null;
  };
}
