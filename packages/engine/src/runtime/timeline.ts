import { NameError } from '../errors.ts';
import { angleToWorld, apply } from './affine.ts';
import { carryOut } from './animator.ts';
import { notNegative, object, optional, Place, text } from './files/check.ts';
import {
  checkTimelineAnimation,
  checkTimelineAnimations,
  durationOf,
  isColorName,
  kindOfTrack,
  mixValues,
  type TimelineAnimation,
  type TimelineEvent,
  type TimelineTrack,
  type TimelineValue,
  type TrackKind,
  valueAt,
} from './files/timeline-file.ts';
import { findNear, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks } from './parts.ts';
import { callScript } from './running.ts';
import { Signal, type Unsubscribe } from './signal.ts';
import { parentMatrix, refresh } from './transform.ts';

export interface TimelineDef {
  readonly animations?: Readonly<Record<string, TimelineAnimation>>;
  /** The animation to start with. */
  readonly autoplay?: string;
  /** Seconds in which one animation goes over to the next, unless `play` says otherwise. Default 0. */
  readonly fade?: number;
}

const checkParts = object<TimelineDef>({
  animations: optional(checkTimelineAnimations),
  autoplay: optional(text),
  fade: optional(notNegative),
});

export const checkTimeline = (value: unknown, at: Place): void => {
  checkParts(value, at);
  const { animations = {}, autoplay } = value as TimelineDef;
  if (autoplay !== undefined && !Object.hasOwn(animations, autoplay)) {
    at.key('autoplay').fail(`names the animation "${autoplay}", which isn't there. ${listNames(Object.keys(animations))}`, undefined, { kind: 'animation', name: autoplay, known: Object.keys(animations) });
  }
};

const listNames = (names: readonly string[]): string => `It has: ${names.join(', ') || 'none'}`;

export interface PlayTimelineOptions {
  /** Starts from the beginning even if it is playing already. Default false. */
  readonly restart?: boolean;
  /** 2 is twice as fast, and -1 goes backwards. Default 1. */
  readonly speed?: number;
  /** The second to begin with. Default the start, or the end if it goes backwards. */
  readonly from?: number;
  /** Plays this one after it, with the same fade. */
  readonly next?: string;
  /**
   * Seconds in which it goes over from how things are now, while it plays already. What only the
   * animations before it have changed goes back to how it was before them. Default the `fade` of the
   * timeline.
   */
  readonly fade?: number;
}

/** Times that differ by less are the same, because sums of frame times are never exact. */
const EPSILON = 1e-6;

type Holder = Record<string, unknown>;

/** Half of what `value` can be is a pair in the engine, such as a `Vec2`, that changes in place. */
function copyPair(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return [...(value as unknown[])];
  return 'x' in value && 'y' in value ? [value.x, value.y] : value;
}

/** Bodies store less precise numbers. */
const isNear = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(a));

/** Whether there is something between two values. */
function canMix(kind: TrackKind, value: unknown): value is TimelineValue {
  if (kind === 'number') return typeof value === 'number';
  if (kind === 'color') return typeof value === 'number' || (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value));
  return kind === 'pair' && Array.isArray(value) && value.length === 2 && value.every((each) => typeof each === 'number');
}

/** A track with the node that it changes. */
class Line {
  readonly #track: TimelineTrack;
  #kind: TrackKind;
  readonly #target: NodeState;
  readonly #names: readonly string[];
  /** Set while it writes, so it stays set after an error, and the line is left out from then on. */
  #isBroken = false;
  #time = 0;
  #value: TimelineValue = 0;
  /** What a fade goes over from. */
  #from: TimelineValue | null = null;
  /** What the property was right after the last change, or undefined before the first. */
  #left: unknown = undefined;

  constructor(track: TimelineTrack, target: NodeState, kind = kindOfTrack(track)) {
    this.#track = track;
    this.#kind = kind;
    this.#target = target;
    this.#names = track.property.split('.');
  }

  /** A line that takes the same property to a value and leaves it there. */
  backTo(value: unknown): Line {
    const key = { time: 0, value: value as TimelineValue };
    return new Line({ ...this.#track, keys: [key] }, this.#target, canMix(this.#kind, value) ? this.#kind : 'step');
  }

  /** The body that this line moves, if it is one that has to be pushed. */
  get body(): NodeState | null {
    const { body } = this.#target;
    const [first] = this.#names;
    const isPlace = first === 'position' || first === 'rotation';
    return isPlace && body !== null && body.alive && body.enabled && body.type !== 'static' ? this.#target : null;
  }

  get works(): boolean {
    return !this.#isBroken && !this.#target.destroyed;
  }

  changesSameAs(other: Line): boolean {
    return this.#target === other.#target && this.#track.property === other.#track.property;
  }

  /** Whether both change the same, or one of them changes half of what the other does. */
  meets(other: Line): boolean {
    const [a, b] = [this.#track.property, other.#track.property];
    return this.#target === other.#target && (a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`));
  }

  /** What the property is now. */
  get now(): unknown {
    let value: unknown = this.#target.node;
    for (const name of this.#names) {
      if (typeof value !== 'object' || value === null) return undefined;
      value = (value as Holder)[name];
    }
    // The part of an image that a sprite shows has an x and a y too, but it is no pair.
    return this.#names.at(-1) === 'frame' ? value : copyPair(value);
  }

  /** Whether nothing else has changed the property since this line did. */
  get isUntouched(): boolean {
    const [left, now] = [this.#left, this.now];
    if (left === undefined) return true;
    if (typeof left === 'number' && typeof now === 'number') return isNear(left, now);
    if (!Array.isArray(left) || !Array.isArray(now)) return left === now;
    return left.every((each, index) => isNear(each as number, now[index] as number));
  }

  /** A fade goes over from how it is now. `time` is where the animation starts. */
  fadeIn(time: number): void {
    const { now } = this;
    this.#from = canMix(this.#kind, now) ? now : null;
    if (this.#names[0] !== 'rotation' || typeof now !== 'number') return;
    // The short way round.
    const turns = Math.round(((valueAt(this.#track, this.#kind, time) as number) - now) / (2 * Math.PI));
    this.#from = now + turns * 2 * Math.PI;
  }

  /** `share` is how far a fade is, from 0 to 1. */
  read(time: number, share: number): TimelineValue {
    this.#time = time;
    const value = valueAt(this.#track, this.#kind, time);
    this.#value = share < 1 && this.#from !== null ? mixValues(this.#kind, this.#from, value, share) : value;
    return this.#value;
  }

  /** Changes a place by what the line says about it. */
  shift(place: { x: number; y: number; rotation: number }, time: number, share: number): void {
    const value = (this.#left = this.read(time, share));
    const [first, axis] = this.#names;
    if (first === 'rotation') place.rotation = value as number;
    else if (axis === 'x' || axis === 'y') place[axis] = value as number;
    else [place.x, place.y] = value as readonly [number, number];
  }

  /** Gives the property the value that was read last. */
  readonly write = (): void => {
    this.#isBroken = true;
    let holder = this.#target.node as unknown as Holder;
    const last = this.#names.length - 1;
    for (let i = 0; i < last; i++) {
      const inner = holder[this.#names[i]!];
      if (typeof inner !== 'object' || inner === null) this.#fail('has');
      holder = inner as Holder;
    }
    const name = this.#names[last]!;
    if (this.#kind === 'color' && typeof holder[name] === 'string' && !isColorName(name) && name !== 'background') {
      // Not a color after all, but a text such as "#FF0000".
      this.#kind = 'step';
      this.read(this.#time, 1);
    }
    this.#put(holder, name, this.#value);
    this.#left = Array.isArray(this.#value) ? this.#value : this.now;
    this.#isBroken = false;
  };

  #put(holder: Holder, name: string, value: TimelineValue): void {
    const before = holder[name];
    if (before === undefined && !(name in holder)) this.#fail('has');
    const isObject = typeof before === 'object' && before !== null && !Array.isArray(before);
    if (Array.isArray(value)) {
      if (!isObject) holder[name] = [...value];
      else if (typeof (before as Holder)['set'] === 'function') (before as { set(x: number, y: number): void }).set(value[0], value[1]);
      else if ('x' in before && 'y' in before) Object.assign(before, { x: value[0], y: value[1] });
      else this.#fail('can change');
    } else {
      if (isObject && name !== 'frame') this.#fail('can change');
      holder[name] = value;
    }
  }

  #fail(what: 'has' | 'can change'): never {
    const { property } = this.#track;
    const name = `"${this.#target.name}"`;
    throw new Error(
      what === 'has'
        ? `An animation changes "${property}" of ${name}, which has no such property`
        : `An animation can't change "${property}" of ${name} with keys like these`,
    );
  }
}

const RUNNING = -1;

/** Where in an animation it is, and which way it goes. */
class Head {
  time: number;
  /** What happens at this very moment is still to come. */
  isNew: boolean;
  #way: 1 | -1 = 1;

  constructor(time: number, isNew: boolean) {
    this.time = time;
    this.isNew = isNew;
  }

  /**
   * Goes on by this many seconds, or back if there are fewer than 0. Returns how many are left when it
   * has come to the end, or `RUNNING`. The events on the way are added to `passed`.
   */
  advance(seconds: number, { duration, loop, events }: Run, passed: TimelineEvent[] | null): number {
    // After a long break it doesn't go around many times.
    let left = loop === false ? Math.abs(seconds) : Math.min(Math.abs(seconds), 2 * duration);
    for (;;) {
      const isForward = seconds < 0 !== (this.#way === 1);
      const end = isForward ? duration : 0;
      const room = Math.abs(end - this.time);
      const isInside = left < room - EPSILON;
      this.#go(isInside ? this.time + (isForward ? left : -left) : end, isForward, events, passed);
      if (isInside) return RUNNING;
      left = Math.max(left - room, 0);
      if (loop === false) return left;
      if (loop === 'pingPong') this.#way = this.#way === 1 ? -1 : 1;
      else {
        this.time = isForward ? 0 : duration;
        this.isNew = true;
      }
      if (left <= EPSILON) return RUNNING;
    }
  }

  #go(to: number, isForward: boolean, events: readonly TimelineEvent[], passed: TimelineEvent[] | null): void {
    const from = this.time;
    const isPassed = ({ time }: TimelineEvent): boolean =>
      (time === from && this.isNew) || (isForward ? time > from && time <= to : time < from && time >= to);
    if (passed !== null && events.length > 0) {
      const some = events.filter(isPassed).sort((a, b) => a.time - b.time);
      passed.push(...(isForward ? some : some.reverse()));
    }
    this.time = to;
    this.isNew = false;
  }
}

/** How far one animation has taken the place of those before it. */
class Fade {
  readonly #seconds: number;
  #passed = 0;

  constructor(seconds: number) {
    this.#seconds = seconds;
  }

  get isOver(): boolean {
    return this.#passed >= this.#seconds - EPSILON;
  }

  /** From 0 to 1. */
  get share(): number {
    return this.isOver ? 1 : this.#passed / this.#seconds;
  }

  /** Returns how long it has been over. */
  advance(seconds: number): number {
    this.#passed += seconds;
    return Math.max(this.#passed - this.#seconds, 0);
  }
}

/** How a property was before animations changed it. */
interface Before {
  value: unknown;
  /** The last one that changed it. */
  line: Line;
}

/** An animation that is playing, or was played last. */
interface Run {
  readonly name: string;
  readonly duration: number;
  readonly loop: boolean | 'pingPong';
  readonly events: readonly TimelineEvent[];
  readonly lines: readonly Line[];
  readonly speed: number;
  readonly fade: number;
  readonly next: string | null;
  readonly finished: Promise<void>;
  readonly finish: () => void;
}

interface Pose {
  x: number;
  y: number;
  rotation: number;
}

/**
 * Plays animations that change properties of this node and of others over time. Where it changes the
 * place of a body that isn't static, the body is moved by its velocity, so it pushes and carries.
 */
export class Timeline implements PartHooks {
  /** For all animations of this node. 2 is twice as fast. */
  speed = 1;
  /** Seconds in which one animation goes over to the next, unless `play` says otherwise. */
  fade: number;
  readonly #owner: NodeState;
  readonly #animations = new Map<string, TimelineAnimation>();
  readonly #autoplay: string | null;
  readonly #finished = new Signal<string>();
  readonly #events = new Signal<readonly [event: string, animation: string]>();
  #run: Run | null = null;
  #playing = false;
  #paused = false;
  #head = new Head(0, false);
  /** The same for bodies, which go on with the steps of physics and not with the pictures. */
  #pushHead = new Head(0, false);
  /** The bodies are where the animation has ended. */
  #isSettled = true;
  /** How far the present animation has faded in, for the pictures and for bodies. */
  #fade = new Fade(0);
  #pushFade = new Fade(0);
  readonly #before: Before[] = [];
  /** What the present animation doesn't change, on its way back to how it was before. */
  #leaving: Line[] = [];
  /** The bodies that still have the velocity that they got here. */
  #pushed = new Set<NodeState>();

  constructor(owner: NodeState, { animations = {}, autoplay, fade = 0 }: TimelineDef) {
    this.#owner = owner;
    this.fade = fade;
    this.#autoplay = autoplay ?? null;
    for (const [name, animation] of Object.entries(animations)) this.#animations.set(name, animation);
  }

  enter(): void {
    if (this.#autoplay !== null && this.#run === null) void this.play(this.#autoplay, { fade: 0 });
  }

  #find(name: string): TimelineAnimation {
    const animation = this.#animations.get(name);
    if (animation !== undefined) return animation;
    throw new NameError(`The timeline of "${this.#owner.name}" has no animation "${name}". ${listNames(this.names)}`, 'animation', name, this.names);
  }

  /** The names of all animations. */
  get names(): readonly string[] {
    return [...this.#animations.keys()];
  }

  /** Adds an animation, or replaces the one with that name. */
  define(name: string, animation: TimelineAnimation): void {
    checkTimelineAnimation(animation, new Place(`"${this.#owner.name}"`, `timeline.animations.${name}`));
    this.#animations.set(name, animation);
  }

  /**
   * Puts everything where the animation starts, and goes on from there. Does nothing if it is
   * playing already, so it can be called in every frame. The promise is done when it ends, and also
   * when another one takes its place. What an animation has changed stays that way after it, unless
   * the next one has a `fade`.
   */
  play(name: string, options: PlayTimelineOptions = {}): Promise<void> {
    const { restart = false, speed = 1, next = null, fade = this.fade } = options;
    if (!(fade >= 0 && fade < Infinity)) throw new RangeError(`The fade of "${name}" must be 0 or more seconds, not ${fade}`);
    if (this.#playing && this.#run?.name === name && !restart) {
      this.#paused = false;
      return this.#run.finished;
    }
    const animation = this.#find(name);
    if (next !== null) this.#find(next);
    const { loop = false, events = [] } = animation;
    const duration = durationOf(animation);
    const from = options.from ?? (speed < 0 ? duration : 0);
    this.#end();
    let finish = (): void => {};
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const lines = this.#connect(name, animation);
    this.#run = { name, duration, loop, events, lines, speed, fade, next, finished, finish };
    this.#playing = true;
    this.#paused = false;
    this.#isSettled = false;
    this.#remember(lines);
    this.#leaving = fade > 0 ? this.#takeBack(lines) : [];
    if (fade > 0) {
      this.#setTime(from, true);
      this.#fade = new Fade(fade);
      this.#pushFade = new Fade(fade);
      for (const line of [...lines, ...this.#leaving]) line.fadeIn(from);
    } else this.#goTo(from, true);
    return finished;
  }

  /** Keeps how things are before animations change them. */
  #remember(lines: readonly Line[]): void {
    for (const line of lines) {
      const known = this.#before.find((each) => each.line.changesSameAs(line));
      if (known === undefined) {
        this.#before.push({ value: line.now, line });
        continue;
      }
      if (!known.line.isUntouched) known.value = line.now;
      known.line = line;
    }
  }

  /** Lines for what other animations have changed and these lines don't. What was changed since then stays. */
  #takeBack(lines: readonly Line[]): Line[] {
    const others = this.#before.filter(({ line }) => !lines.some((each) => each.meets(line)));
    const [mine, foreign] = [others.filter(({ line }) => line.works && line.isUntouched), others.filter(({ line }) => !(line.works && line.isUntouched))];
    this.#forget(foreign.map(({ line }) => line));
    return mine.map((each) => (each.line = each.line.backTo(each.value)));
  }

  #forget(lines: readonly Line[]): void {
    for (const line of lines) {
      const index = this.#before.findIndex((each) => each.line === line);
      if (index >= 0) this.#before.splice(index, 1);
    }
  }

  /** Once the fade is over, nothing holds what has gone back. */
  #letGo(isBody: boolean): void {
    if (this.#leaving.length === 0) return;
    const gone = this.#leaving.filter(({ body }) => (body !== null) === isBody);
    this.#leaving = this.#leaving.filter((line) => !gone.includes(line));
    this.#forget(gone);
  }

  /** Looks for the nodes of an animation. */
  #connect(animation: string, { tracks }: TimelineAnimation): Line[] {
    const missing = new Set<string>();
    const lines = tracks.flatMap((track) => {
      const { node } = track;
      const target = node === undefined ? this.#owner.node : findNear(this.#owner, node);
      if (target === null) missing.add(node!);
      return target === null ? [] : [new Line(track, stateOf(target))];
    });
    if (missing.size > 0) {
      callScript(this.#owner, 'a timeline', () => {
        const names = [...missing].map((name) => `"${name}"`).join(', ');
        throw new Error(`The animation "${animation}" changes nodes that aren't in the scene: ${names}`);
      });
    }
    return lines;
  }

  /** Puts everything at once to where it is at this time, without a fade. */
  #goTo(time: number, isNew: boolean): void {
    this.#setTime(time, isNew);
    this.#fade = this.#pushFade = new Fade(0);
    this.#write([...this.#run!.lines, ...this.#leaving]);
    this.#forget(this.#leaving);
    this.#leaving = [];
  }

  #setTime(time: number, isNew: boolean): void {
    const { duration } = this.#run!;
    if (!Number.isFinite(time)) throw new RangeError(`"${this.#run!.name}" has no second ${time}`);
    const inside = Math.min(Math.max(time, 0), duration);
    this.#head = new Head(inside, isNew);
    this.#pushHead = new Head(inside, false);
  }

  #write(lines: readonly Line[]): void {
    // First all values and then all changes, so that no change is seen by the others half done.
    const working = lines.filter(({ works }) => works);
    for (const line of working) line.read(this.#head.time, this.#fade.share);
    for (const line of working) callScript(this.#owner, 'a timeline', line.write);
  }

  /** Tells those who wait for the present animation. */
  #end(): void {
    this.#playing = false;
    this.#run?.finish();
  }

  /** Stops where it is. */
  pause(): void {
    this.#paused = true;
  }

  /** Goes on after `pause`. */
  resume(): void {
    this.#paused = false;
  }

  /** Ends the animation and puts everything back to where it starts. */
  stop(): void {
    if (this.#run === null) return;
    this.#end();
    this.#isSettled = true;
    this.#goTo(0, false);
  }

  /** Whether something is playing. */
  get playing(): boolean {
    return this.#playing && !this.#paused;
  }

  /** The name of the animation that is playing or played last, or null. */
  get current(): string | null {
    return this.#run?.name ?? null;
  }

  /** Seconds from the start of the animation. Setting it puts everything there at once. */
  get time(): number {
    return this.#head.time;
  }

  set time(time: number) {
    if (this.#run === null) {
      throw new Error(`The timeline of "${this.#owner.name}" plays no animation, so it has no time yet`);
    }
    this.#goTo(time, false);
  }

  /** Seconds that the animation takes that is playing or played last. */
  get duration(): number {
    return this.#run?.duration ?? 0;
  }

  /** Called when an animation comes to its end. One that loops never does. */
  onFinish(listener: (name: string) => void): Unsubscribe {
    return this.#finished.on(listener);
  }

  /** Called at the times that have an `event`. */
  onEvent(listener: (event: string, animation: string) => void): Unsubscribe {
    return this.#events.on(([event, animation]) => listener(event, animation));
  }

  tick(dt: number): void {
    let left = dt;
    // One that ends can go over to the next within a frame, and those that take no time can be many.
    for (let turns = 0; turns < 10; turns++) {
      const run = this.#run;
      if (run === null || !this.playing) return;
      const rate = run.speed * this.speed;
      if (this.speed === 0 || (rate === 0 && this.#fade.isOver)) return;
      const passed: TimelineEvent[] = [];
      const extra = this.#fade.advance(left * Math.abs(this.speed));
      const rest = this.#head.advance(left * rate, run, passed);
      this.#write([...run.lines, ...this.#leaving].filter(({ body }) => body === null));
      if (this.#fade.isOver) this.#letGo(false);
      const goesOn = (): boolean => this.#run === run && this.playing && !this.#owner.destroyed;
      for (const event of passed) if (goesOn()) this.#happen(event, run.name);
      // At its end it waits until it has faded in.
      if (rest === RUNNING || !this.#fade.isOver || !goesOn()) return;
      this.#end();
      this.#finished.emit(run.name);
      // A listener may have started another one.
      if (run.next !== null && !this.#playing) void this.play(run.next, { fade: run.fade });
      left = Math.min(rate === 0 ? 0 : rest / Math.abs(rate), extra / Math.abs(this.speed));
    }
  }

  #happen(event: TimelineEvent, animation: string): void {
    carryOut(this.#owner, event);
    if (event.event !== undefined) this.#events.emit([event.event, animation]);
  }

  step(dt: number): void {
    const poses = this.#pushBodies(dt);
    for (const state of this.#pushed) {
      const { body } = state;
      if (poses?.has(state) || !body?.alive) continue;
      // Without this it would go on in the same direction for ever.
      body.velocity.x = 0;
      body.velocity.y = 0;
      body.angularVelocity = 0;
    }
    if (poses !== null || this.#pushed.size > 0) this.#pushed = new Set(poses?.keys());
  }

  #pushBodies(dt: number): Map<NodeState, Pose> | null {
    const run = this.#run;
    if (run === null || this.#isSettled || this.#paused) return null;
    const lines = [...run.lines, ...this.#leaving].filter(({ body, works }) => body !== null && works);
    if (lines.length === 0) return null;
    this.#pushFade.advance(dt * Math.abs(this.speed));
    const rest = this.#pushHead.advance(dt * run.speed * this.speed, run, null);
    // The pictures can be a little ahead of the steps, so it may have ended already.
    if (rest !== RUNNING && !this.#playing && this.#pushFade.isOver) this.#isSettled = true;
    const poses = new Map<NodeState, Pose>();
    for (const line of lines) {
      const state = line.body!;
      let pose = poses.get(state);
      if (pose === undefined) {
        refresh(state);
        poses.set(state, (pose = { x: state.x, y: state.y, rotation: state.rotation }));
      }
      line.shift(pose, this.#pushHead.time, this.#pushFade.share);
    }
    if (this.#pushFade.isOver) this.#letGo(true);
    for (const [state, { x, y, rotation }] of poses) {
      const parent = parentMatrix(state);
      const at = apply(parent, x, y);
      state.body!.moveTo(at.x, at.y, angleToWorld(parent, rotation));
    }
    return poses;
  }
}

export function makeTimeline(def: TimelineDef, owner: NodeState, _at: Place, _context: NodeContext): Timeline {
  return new Timeline(owner, def);
}
