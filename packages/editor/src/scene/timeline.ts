/**
 * The timeline that is being edited: which animation, at what time, and how the scene looks then.
 *
 * While the Timeline panel is open, `scene` shows the nodes as they are at the playhead, and the
 * document stays as it is. A change to something that the animation moves becomes a key.
 */
import { batch, computed, effect, type ReadonlySignal, signal, type Signal } from '@preact/signals';
import { Color, durationOf, kindOfTrack, type TimelineAnimation, type TimelineKey, type TimelineTrack, type TimelineValue, valueAt } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';
import { changeNode, type EditNode, findNear, findNode, findParent, isEqual, nearName, walk } from '../project/nodes.ts';
import { dockTab, editNodes, kept, poser, type Poser, project, selection, view, workspace, written } from '../state.ts';
import { game } from '../play/play.ts';
import { type Animatable, animatable, animatables, readValue, restoreValue, writeValue } from './animatable.ts';
import { inheritedDef } from './prefabs.ts';

type Nodes = readonly EditNode[];
type Animations = Readonly<Record<string, TimelineAnimation>>;

export const time = signal(0);
export const isPlaying = signal(false);
/** Changes to anything become keys, and not only to what has a track. */
export const isRecording = signal(false);
/** Times of keys are multiples of this many seconds. 0 leaves them free. */
export const snapStep = kept('timelineSnap', 0.05);
const wantedAnimation = signal<string | null>(null);
let lastOwner = '';

/** The node whose timeline is shown: the selected one, or one above it, or the one before. */
export const owner: ReadonlySignal<EditNode | null> = computed(() => {
  const nodes = written.value?.nodes ?? [];
  const id = selection.value.at(-1);
  for (let node = id === undefined ? null : findNode(nodes, id); node !== null; node = findParent(nodes, node.id)) {
    if (node.def.timeline !== undefined) {
      lastOwner = node.id;
      return node;
    }
  }
  const last = findNode(nodes, lastOwner);
  return last?.def.timeline === undefined ? null : last;
});

export const animations = computed((): Animations => owner.value?.def.timeline?.animations ?? {});
export const animationName = computed((): string | null => {
  const [names, wanted] = [Object.keys(animations.value), wantedAnimation.value];
  return wanted !== null && names.includes(wanted) ? wanted : (names[0] ?? null);
});
export const animation = computed((): TimelineAnimation | null => (animationName.value === null ? null : animations.value[animationName.value]!));

/** Whether the scene is shown as it is at the playhead. */
export const isShown = computed((): boolean =>
  dockTab.value === 'Timeline' && view.bottom.value > 0 && workspace.value === 'Scene' && game.value === null && animation.value !== null);

export function showAnimation(name: string): void {
  batch(() => {
    wantedAnimation.value = name;
    isPlaying.value = false;
    time.value = 0;
    chosen.value = [];
  });
}

export function openTimeline(): void {
  batch(() => {
    dockTab.value = 'Timeline';
    if (view.bottom.value === 0) view.bottom.value = 260;
  });
}

const digits = (value: number): number => Number(value.toFixed(4));

/** The nearest time that keys can have. */
export function snapped(seconds: number): number {
  const step = snapStep.peek();
  return digits(Math.max(step > 0 ? Math.round(seconds / step) * step : seconds, 0));
}

// Tracks and the nodes that they change

export interface Target {
  readonly track: TimelineTrack;
  readonly node: EditNode | null;
  /** Null for what the editor doesn't know, such as a field of a script. */
  readonly what: Animatable | null;
}

export const wholeDef = (node: EditNode): NodeDef => {
  const inherited = inheritedDef(node);
  const whole: Record<string, unknown> = { ...inherited, ...node.def };
  // A part of the node has what its prefab says about the same part, too.
  for (const [key, value] of Object.entries(inherited)) {
    const own = (node.def as unknown as Record<string, unknown>)[key];
    if (typeof value === 'object' && !Array.isArray(value) && typeof own === 'object') whole[key] = { ...value, ...own };
  }
  return whole as unknown as NodeDef;
};

export function targetOf(nodes: Nodes, ownerId: string, track: TimelineTrack): Target {
  const node = track.node === undefined ? findNode(nodes, ownerId) : findNear(nodes, ownerId, track.node);
  return { track, node, what: node === null ? null : animatable(wholeDef(node), track.property) };
}

/** Colors are texts in files, and numbers in the engine. */
export function valueNow(track: TimelineTrack, seconds: number): TimelineValue {
  const kind = kindOfTrack(track);
  const value = valueAt(track, kind, seconds);
  if (kind === 'color') return Color.toText(value as number);
  if (typeof value === 'number') return digits(value);
  return typeof value === 'object' ? [digits(value[0]), digits(value[1])] : value;
}

/** With a key at this time, in place of the one that is there. */
export function withTrackKey({ keys, ...rest }: TimelineTrack, seconds: number, value: TimelineValue): TimelineTrack {
  const at = digits(seconds);
  const old = keys.find((key) => Math.abs(key.time - at) < 1e-4);
  const key: TimelineKey = old === undefined ? { ...easeBefore(keys, at), time: at, value } : { ...old, value };
  return { ...rest, keys: [...keys.filter((each) => each !== old), key].toSorted((a, b) => a.time - b.time) };
}

/** A new key goes on as the one before it. */
function easeBefore(keys: readonly TimelineKey[], at: number): Pick<TimelineKey, 'ease'> {
  const ease = keys.findLast((key) => key.time < at)?.ease;
  return ease === undefined ? {} : { ease };
}

export const hasKeyAt = (track: TimelineTrack, seconds: number): boolean => track.keys.some((key) => Math.abs(key.time - seconds) < 1e-4);

// The scene at the playhead

const setTracks = (nodes: Nodes, id: string, name: string, change: (animation: TimelineAnimation) => TimelineAnimation): Nodes =>
  changeNode(nodes, id, (node) => {
    const timeline = node.def.timeline;
    const before = timeline?.animations?.[name];
    if (before === undefined) return node;
    const after = change(before);
    return after === before ? node : { ...node, def: { ...node.def, timeline: { ...timeline, animations: { ...timeline!.animations, [name]: after } } } };
  });

export function posed(nodes: Nodes, ownerId: string, { tracks }: TimelineAnimation, seconds: number): Nodes {
  let result = nodes;
  for (const track of tracks) {
    const { node, what } = targetOf(nodes, ownerId, track);
    if (node === null || what === null) continue;
    const value = valueNow(track, seconds);
    result = changeNode(result, node.id, (each) => {
      const def = writeValue(what, each.def, value, inheritedDef(each));
      return def === each.def ? each : { ...each, def };
    });
  }
  return result;
}

/** Does a change to the scene as it is shown, and turns what the animation decides into keys. */
export function editPosed(nodes: Nodes, ownerId: string, name: string, seconds: number, record: boolean, change: (nodes: Nodes) => Nodes): Nodes {
  const before = findNode(nodes, ownerId)?.def.timeline?.animations?.[name];
  if (before === undefined) return change(nodes);
  const shown = posed(nodes, ownerId, before, seconds);
  let result = change(shown);
  if (result === shown) return nodes;
  const targets = before.tracks.map((track) => targetOf(nodes, ownerId, track));
  const keys: { readonly node: EditNode; readonly what: Animatable; readonly value: TimelineValue; readonly first: TimelineValue }[] = [];
  for (const { node: after } of walk(result)) {
    const was = findNode(shown, after.id);
    const document = findNode(nodes, after.id);
    if (was === null || document === null) continue;
    const mine = targets.filter(({ node, what }) => node?.id === after.id && what !== null).map(({ what }) => what!)
      // A part that was taken away stays away.
      .filter(({ part }) => part === null || after.def[part] !== undefined || was.def[part] === undefined);
    const inherited = inheritedDef(after);
    let { def } = after;
    const compare = (what: Animatable, isNew: boolean): void => {
      const [old, next] = [readValue(what, was.def, inherited), readValue(what, after.def, inherited)];
      if (isEqual(old, next)) return;
      const value = next ?? (what.field.default as TimelineValue | undefined);
      if (value === undefined || (isNew && old === undefined)) return;
      keys.push({ node: after, what, value, first: old ?? value });
      if (isNew) def = restoreValue(what, def, document.def);
    };
    if (after.def !== was.def) {
      for (const what of mine) compare(what, false);
      if (record) {
        for (const what of animatables(wholeDef(was))) {
          const isTracked = mine.some(({ part, key }) => part === what.part && key === what.key);
          if (!isTracked && (what.part === null || after.def[what.part] !== undefined || inherited[what.part] !== undefined)) compare(what, true);
        }
      }
    }
    for (const what of mine) def = restoreValue(what, def, document.def);
    if (def === after.def) continue;
    const same = isEqual(def, document.def) ? document.def : def;
    result = changeNode(result, after.id, (each) => ({ ...each, def: same }));
  }
  if (keys.length > 0) {
    // Names are those after the change, which may have renamed something.
    const all = result;
    result = setTracks(result, ownerId, name, (animation) => {
      let { tracks } = animation;
      for (const { node, what: { property }, value, first } of keys) {
        const index = tracks.findIndex((track) => track.property === property && targetOf(all, ownerId, track).node?.id === node.id);
        if (index >= 0) tracks = tracks.with(index, withTrackKey(tracks[index]!, seconds, value));
        else tracks = [...tracks, newTrack(all, ownerId, node.id, property, seconds, first, value)];
      }
      return { ...animation, tracks };
    });
  }
  return reused(nodes, result);
}

/** A track starts with how things were, so that there is something to go from. */
function newTrack(nodes: Nodes, ownerId: string, id: string, property: string, seconds: number, first: TimelineValue, value: TimelineValue): TimelineTrack {
  const node = id === ownerId ? {} : { node: nearName(nodes, ownerId, id) };
  const keys = seconds > 0 && !isEqual(first, value) ? [{ time: 0, value: first }, { time: digits(seconds), value }] : [{ time: digits(seconds), value }];
  return { ...node, property, keys };
}

/** Takes the old objects for all nodes that are the same as before, so that they aren't drawn anew. */
function reused(before: Nodes, after: Nodes): Nodes {
  const old = new Map([...walk(before)].map(({ node }) => [node.id, node]));
  const visit = (nodes: Nodes): Nodes => nodes.map((node) => {
    const was = old.get(node.id);
    const children = visit(node.children);
    if (was !== undefined && was.def === node.def && children.length === was.children.length && children.every((child, index) => child === was.children[index])) return was;
    return children.every((child, index) => child === node.children[index]) ? node : { ...node, children };
  });
  const result = visit(after);
  return result.length === before.length && result.every((node, index) => node === before[index]) ? before : result;
}

poser.now = computed((): Poser | null => {
  if (!isShown.value || poser.resting.value) return null;
  const [id, name, shown, seconds, record] = [owner.value!.id, animationName.value!, animation.value!, time.value, isRecording.value];
  return {
    show: (nodes) => posed(nodes, id, shown, seconds),
    edit: (nodes, change) => editPosed(nodes, id, name, seconds, record, change),
  };
});

// Changes to the animation itself

export function setAnimations(label: string, change: (animations: Animations) => Animations, key: string | null = null): void {
  const id = owner.peek()?.id;
  if (id === undefined) return;
  editNodes(label, (nodes) => changeNode(nodes, id, (node) => ({ ...node, def: { ...node.def, timeline: { ...node.def.timeline, animations: change(node.def.timeline?.animations ?? {}) } } })), key);
}

export function setAnimation(label: string, change: (animation: TimelineAnimation) => TimelineAnimation, key: string | null = null): void {
  const [id, name] = [owner.peek()?.id, animationName.peek()];
  if (id !== undefined && name !== null) editNodes(label, (nodes) => setTracks(nodes, id, name, change), key);
}

/** Gives a property a key at the playhead with the value that it has there, and a track if it has none. */
export function addKey(id: string, what: Animatable, value: TimelineValue): void {
  const from = owner.peek();
  const nodes = written.peek()?.nodes ?? [];
  if (from === null) return;
  setAnimation(`Key for ${what.field.label}`, (animation) => {
    const index = indexOfTrack(nodes, from.id, animation, id, what.property);
    if (index < 0) return { ...animation, tracks: [...animation.tracks, newTrack(nodes, from.id, id, what.property, time.peek(), value, value)] };
    return { ...animation, tracks: animation.tracks.with(index, withTrackKey(animation.tracks[index]!, time.peek(), value)) };
  });
}

export const indexOfTrack = (nodes: Nodes, ownerId: string, { tracks }: TimelineAnimation, id: string, property: string): number =>
  tracks.findIndex((track) => track.property === property && targetOf(nodes, ownerId, track).node?.id === id);

/** A key, by its track and time, or an event, whose track is -1. */
export interface Chosen {
  readonly track: number;
  readonly time: number;
}
export const chosen: Signal<readonly Chosen[]> = signal([]);

export const EVENTS = -1;
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-4;
export const isChosen = (list: readonly Chosen[], track: number, seconds: number): boolean => list.some((each) => each.track === track && near(each.time, seconds));

/** Without these keys. A track without keys goes too. */
export function withoutKeys(animation: TimelineAnimation, list: readonly Chosen[]): TimelineAnimation {
  const { events, ...rest } = animation;
  const tracks = rest.tracks.map((track, index) => ({ ...track, keys: track.keys.filter((key) => !isChosen(list, index, key.time)) })).filter(({ keys }) => keys.length > 0);
  const left = events?.filter((event) => !isChosen(list, EVENTS, event.time));
  return { ...rest, tracks, ...(left !== undefined && left.length > 0 && { events: left }) };
}

/** The keys moved by some seconds. They take the place of others that are at the same time. */
export function withMovedKeys(animation: TimelineAnimation, list: readonly Chosen[], by: number): TimelineAnimation {
  const move = <T extends { readonly time: number }>(items: readonly T[], track: number, only: boolean): T[] => {
    const moved = items.filter((item) => isChosen(list, track, item.time)).map((item) => ({ ...item, time: digits(item.time + by) }));
    const others = items.filter((item) => !isChosen(list, track, item.time) && !(only && moved.some((each) => near(each.time, item.time))));
    return [...others, ...moved].sort((a, b) => a.time - b.time);
  };
  return {
    ...animation,
    tracks: animation.tracks.map((track, index) => (list.some((each) => each.track === index) ? { ...track, keys: move(track.keys, index, true) } : track)),
    ...(animation.events && { events: move(animation.events, EVENTS, false) }),
  };
}

/** Copies the keys so that the first of them is at this time. */
export function withCopiedKeys(animation: TimelineAnimation, list: readonly Chosen[], to: number): TimelineAnimation {
  const by = to - Math.min(...list.map((each) => each.time));
  const { events = [] } = animation;
  const copies = events.filter((event) => isChosen(list, EVENTS, event.time)).map((event) => ({ ...event, time: digits(event.time + by) }));
  return {
    ...animation,
    tracks: animation.tracks.map((track, index) => track.keys.filter((key) => isChosen(list, index, key.time)).reduce((result, key) => {
      const added = withTrackKey(result, key.time + by, key.value);
      return key.ease === undefined ? added : { ...added, keys: added.keys.map((each) => (near(each.time, key.time + by) ? { ...each, ease: key.ease! } : each)) };
    }, track)),
    ...(copies.length > 0 && { events: [...events, ...copies].sort((a, b) => a.time - b.time) }),
  };
}

export function removeChosen(): boolean {
  const list = chosen.peek();
  if (!isShown.peek() || list.length === 0) return false;
  batch(() => {
    setAnimation(list.length === 1 ? 'Remove key' : `Remove ${list.length} keys`, (each) => withoutKeys(each, list));
    chosen.value = [];
  });
  return true;
}

// Playing it in the editor

let way = 1;
effect(() => {
  if (!isPlaying.value) return;
  way = 1;
  let last = performance.now();
  let request = requestAnimationFrame(function next(now) {
    const shown = isShown.peek() ? animation.peek() : null;
    if (shown === null) return void (isPlaying.value = false);
    const length = durationOf(shown);
    let to = time.peek() + ((now - last) / 1000) * way;
    last = now;
    if (to > length || to < 0) {
      if (length === 0 || !shown.loop) {
        batch(() => { time.value = length; isPlaying.value = false; });
        return;
      }
      if (shown.loop === 'pingPong') {
        way = to < 0 ? 1 : -1;
        to = Math.min(Math.max(to < 0 ? -to : 2 * length - to, 0), length);
      } else to %= length;
    }
    time.value = to;
    request = requestAnimationFrame(next);
  });
  return () => cancelAnimationFrame(request);
});

export function togglePlay(): void {
  const shown = animation.peek();
  if (shown === null) return;
  batch(() => {
    if (!isPlaying.peek() && time.peek() >= durationOf(shown) - 1e-4) time.value = 0;
    isPlaying.value = !isPlaying.peek();
  });
}

// Another project starts from the beginning.
effect(() => {
  void project.value;
  batch(() => {
    [time.value, isPlaying.value, isRecording.value, wantedAnimation.value, chosen.value] = [0, false, false, null, []];
  });
});
