import { NameError } from '../errors.ts';
import { Audio } from './audio.ts';
import { object, optional, Place, record, text } from './files/check.ts';
import { type AnimationDef, type AnimationEvent, checkAnimation, findPicture, type SheetFile } from './files/sheet-file.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks } from './parts.ts';
import { callScript } from './running.ts';
import { Signal, type Unsubscribe } from './signal.ts';

export interface AnimatorDef {
  /** A `.sheet` file with animations. By default the one of the sprite's image. */
  readonly source?: string;
  /** Animations beside those of the file. */
  readonly animations?: Readonly<Record<string, AnimationDef>>;
  /** The animation to start with. */
  readonly autoplay?: string;
}

export const checkAnimator = object<AnimatorDef>({
  source: optional(text),
  animations: optional(record(checkAnimation)),
  autoplay: optional(text),
});

/** The sounds that animations play, with the names of the animations. */
export function* soundsOf(
  animations: Readonly<Record<string, { readonly events?: readonly { readonly play?: string }[] }>> = {},
): Iterable<readonly [string, string]> {
  for (const [name, { events = [] }] of Object.entries(animations)) {
    for (const { play } of events) if (play !== undefined) yield [play, name];
  }
}

export interface PlayAnimationOptions {
  /** Starts from the beginning even if it is playing already. Default false. */
  readonly restart?: boolean;
  /** 2 is twice as fast, and -1 goes backwards. Default 1. */
  readonly speed?: number;
  /** The frame to begin with. Default the first, or the last if it goes backwards. */
  readonly from?: number;
  /** Plays this one after it. */
  readonly next?: string;
}

/** An animation that is playing, or was played last. */
interface Run {
  readonly name: string;
  readonly def: AnimationDef;
  readonly speed: number;
  readonly next: string | null;
  readonly finished: Promise<void>;
  readonly finish: () => void;
}

/** Times that differ by less are the same, because sums of frame times are never exact. */
const EPSILON = 1e-6;

/** Does what an event of an animation says: plays its sound and calls its method. */
export function carryOut(owner: NodeState, { play, call }: { readonly play?: string; readonly call?: string }): void {
  if (play !== undefined) callScript(owner, 'an animation event', () => Audio.play(play));
  if (call === undefined) return;
  callScript(owner, 'an animation event', () => {
    const method = (owner.node as unknown as Record<string, unknown>)[call];
    if (typeof method !== 'function') throw new Error(`The script has no method "${call}"`);
    return method.call(owner.node) as unknown;
  });
}

/** Plays the animations of the node's sprite. */
export class Animator implements PartHooks {
  /** For all animations of this node. 2 is twice as fast. */
  speed = 1;
  readonly #owner: NodeState;
  readonly #source: SheetFile | null;
  readonly #own = new Map<string, AnimationDef>();
  readonly #finished = new Signal<string>();
  readonly #events = new Signal<readonly [event: string, animation: string]>();
  #run: Run | null = null;
  #playing = false;
  #paused = false;
  /** Which frame of the animation is shown, for how long already, and which way it goes. */
  #index = 0;
  #spent = 0;
  #way: 1 | -1 = 1;
  /** The events of the frame that is shown are still to come. */
  #isNew = false;

  constructor(owner: NodeState, source: SheetFile | null) {
    this.#owner = owner;
    this.#source = source;
  }

  get #sheet(): SheetFile | null {
    return this.#source ?? this.#owner.sprite?.sheet ?? null;
  }

  #find(name: string): AnimationDef {
    const def = this.#own.get(name) ?? this.#sheet?.animations?.[name];
    if (def !== undefined) return def;
    throw new NameError(`"${this.#owner.name}" has no animation "${name}". It has: ${this.names.join(', ') || 'none'}`, 'animation', name, this.names);
  }

  /** The names of all animations. */
  get names(): readonly string[] {
    return [...new Set([...Object.keys(this.#sheet?.animations ?? {}), ...this.#own.keys()])];
  }

  /** Adds an animation, or replaces the one with that name. */
  define(name: string, def: AnimationDef): void {
    checkAnimation(def, new Place(`"${this.#owner.name}"`, `animations.${name}`));
    this.#own.set(name, def);
  }

  /**
   * Does nothing if the animation is playing already, so it can be called in every frame. The
   * promise is done when it ends, and also when another one takes its place.
   */
  play(name: string, options: PlayAnimationOptions = {}): Promise<void> {
    const { restart = false, speed = 1, next = null } = options;
    if (this.#playing && this.#run?.name === name && !restart) {
      this.#paused = false;
      return this.#run.finished;
    }
    const def = this.#find(name);
    if (next !== null) this.#find(next);
    const last = def.frames.length - 1;
    const from = options.from ?? (speed < 0 ? last : 0);
    this.#end();
    let finish = (): void => {};
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.#run = { name, def, speed, next, finished, finish };
    this.#playing = true;
    this.#paused = false;
    this.#way = 1;
    this.#show(from);
    return finished;
  }

  /** Tells those who wait for the present animation. */
  #end(): void {
    this.#playing = false;
    this.#run?.finish();
  }

  /** Stops at the present frame. */
  pause(): void {
    this.#paused = true;
  }

  /** Goes on after `pause`. */
  resume(): void {
    this.#paused = false;
  }

  /** Ends the animation and shows its first frame. */
  stop(): void {
    if (this.#run === null) return;
    this.#end();
    this.#show(0);
    this.#isNew = false;
  }

  /** Whether something is playing. */
  get playing(): boolean {
    return this.#playing && !this.#paused;
  }

  /** The name of the animation that is playing or played last, or null. */
  get current(): string | null {
    return this.#run?.name ?? null;
  }

  /** Which of its frames is shown. */
  get frame(): number {
    return this.#index;
  }

  set frame(index: number) {
    if (this.#run === null) throw new Error(`"${this.#owner.name}" plays no animation, so it has no frames yet`);
    this.#show(index);
    this.#isNew = false;
  }

  /** Called when an animation comes to its end. One that loops never does. */
  onFinish(listener: (name: string) => void): Unsubscribe {
    return this.#finished.on(listener);
  }

  /** Called at the frames that have an `event`. */
  onEvent(listener: (event: string, animation: string) => void): Unsubscribe {
    return this.#events.on(([event, animation]) => listener(event, animation));
  }

  #show(index: number): void {
    const { frames } = this.#run!.def;
    const picture = frames[index];
    if (picture === undefined) {
      throw new RangeError(`"${this.#run!.name}" has the frames 0 to ${frames.length - 1}, and no ${index}`);
    }
    this.#index = index;
    this.#spent = 0;
    this.#isNew = true;
    const { sprite } = this.#owner;
    // The sprite can be taken away while an animation plays.
    if (sprite !== null) sprite.frame = findPicture(picture, this.#sheet, sprite.texture.width);
  }

  #announce(): void {
    if (!this.#isNew) return;
    this.#isNew = false;
    const { name, def } = this.#run!;
    const index = this.#index;
    for (const event of def.events ?? []) if (event.frame === index) this.#happen(event, name);
  }

  #happen(event: AnimationEvent, animation: string): void {
    carryOut(this.#owner, event);
    if (event.event !== undefined) this.#events.emit([event.event, animation]);
  }

  tick(dt: number): void {
    const run = this.#run;
    if (run === null || !this.playing) return;
    this.#announce();
    const { fps = 10, durations, frames } = run.def;
    const rate = run.speed * this.speed;
    const lengthOf = (index: number): number => durations?.[index] ?? 1 / fps;
    const total = frames.reduce<number>((sum, _, index) => sum + lengthOf(index), 0);
    // After a long break it doesn't go around many times.
    let left = Math.min(dt * Math.abs(rate), 2 * total);
    while (left > 0 && this.#run === run && this.playing) {
      const rest = lengthOf(this.#index) - this.#spent;
      if (left < rest - EPSILON) {
        this.#spent += left;
        return;
      }
      left -= rest;
      this.#advance(rate < 0);
      this.#announce();
    }
  }

  /** Goes on to the next frame, or ends. */
  #advance(backwards: boolean): void {
    const { def, name, next } = this.#run!;
    const { loop = true, frames } = def;
    const count = frames.length;
    let step = backwards ? -this.#way : this.#way;
    let index = this.#index + step;
    if (index < 0 || index >= count) {
      if (loop === false) {
        this.#end();
        this.#finished.emit(name);
        // A listener may have started another one.
        if (next !== null && !this.#playing) void this.play(next);
        return;
      }
      if (loop === 'pingPong') {
        this.#way = this.#way === 1 ? -1 : 1;
        step = -step;
        index = Math.min(Math.max(this.#index + step, 0), count - 1);
      } else index = (index + count) % count;
    }
    this.#show(index);
  }
}

export function makeAnimator(def: AnimatorDef, owner: NodeState, at: Place, { assets }: NodeContext): Animator {
  if (owner.sprite === null) at.fail('needs a sprite on the same node');
  const animator = new Animator(owner, def.source === undefined ? null : assets.sheet(def.source));
  for (const [name, animation] of Object.entries(def.animations ?? {})) animator.define(name, animation);
  if (def.autoplay !== undefined) void animator.play(def.autoplay);
  return animator;
}
