import { Color } from '../color.ts';
import { type Ease, easeOf } from '../easing.ts';
import type { NodeState } from './node-state.ts';
import { Author, callScript, current } from './running.ts';
import { Signal, type Unsubscribe } from './signal.ts';
import { type FrameTime, timeFor } from './time.ts';

/** The names of the properties that are numbers. */
type NumberKey<T> = { [K in keyof T]: T[K] extends number | null ? K : never }[keyof T];

/** The numbers of an object and what they should become. */
export type TweenValues<T> = { readonly [K in NumberKey<T>]?: number };

export interface TweenOptions {
  /** Seconds. Default 0.3. */
  readonly duration?: number;
  /** Seconds to wait first. Default 0. */
  readonly delay?: number;
  /** Default `quadOut`. */
  readonly ease?: Ease;
  /** How many times to do it again. `Infinity` never ends. Default 0. */
  readonly repeat?: number;
  /** Goes back on every second time. Default false. */
  readonly yoyo?: boolean;
}

/** One step of a sequence: a change, a pause, a call, or several steps at the same time. */
export type TweenStep =
  | ({ readonly target: object; readonly to: Readonly<Record<string, number>> } & TweenOptions)
  | { readonly wait: number }
  | { readonly call: () => void }
  | readonly TweenStep[];

/** A change that is under way. */
export interface Tween {
  readonly active: boolean;
  readonly progress: number;
  paused: boolean;
  stop(): void;
  finish(): void;
  readonly finished: Promise<void>;
  onUpdate(listener: (progress: number) => void): Unsubscribe;
}

const RUNNING = -1;

/** A piece of a tween. */
interface Piece {
  /** Returns the time that is left over when it has ended, or `RUNNING`. */
  advance(dt: number): number;
  /** Goes to the end at once. */
  finish(): void;
  /** Gets ready to run again. */
  rewind(): void;
  readonly progress: number;
  changes(target: object): boolean;
}

function isColor(name: string): boolean {
  return name === 'tint' || name === 'color' || name.endsWith('Color');
}

class Change implements Piece {
  readonly #target: Record<string, number>;
  readonly #to: Readonly<Record<string, number>>;
  readonly #ease: (t: number) => number;
  readonly #duration: number;
  readonly #delay: number;
  readonly #repeat: number;
  readonly #yoyo: boolean;
  #from: Record<string, number> | null = null;
  #time = 0;
  progress = 0;

  constructor(target: object, to: Readonly<Record<string, number>>, options: TweenOptions) {
    const { duration = 0.3, delay = 0, ease = 'quadOut', repeat = 0, yoyo = false } = options;
    if (!(duration >= 0 && delay >= 0 && repeat >= 0)) {
      throw new RangeError('duration, delay and repeat of a tween must be 0 or more');
    }
    for (const [key, value] of Object.entries(to)) {
      if (typeof value !== 'number' || Number.isNaN(value)) {
        throw new TypeError(`A tween needs a number for "${key}", not ${String(value)}`);
      }
      if (!(key in target)) throw new Error(`There is no "${key}" to change on the target of the tween`);
    }
    this.#target = target as Record<string, number>;
    this.#to = to;
    this.#ease = easeOf(ease);
    this.#duration = duration;
    this.#delay = delay;
    this.#repeat = repeat;
    this.#yoyo = yoyo;
  }

  advance(dt: number): number {
    this.#time += dt;
    const time = this.#time - this.#delay;
    if (time < 0) return RUNNING;
    const total = this.#duration * (this.#repeat + 1);
    const done = time >= total;
    const cycle = done ? this.#repeat : Math.floor(time / this.#duration);
    const part = done ? 1 : time / this.#duration - cycle;
    this.#apply(cycle, part);
    this.progress = done ? 1 : Number.isFinite(total) ? time / total : part;
    return done ? time - total : RUNNING;
  }

  #apply(cycle: number, part: number): void {
    const target = this.#target;
    this.#from ??= Object.fromEntries(Object.keys(this.#to).map((key) => [key, target[key] ?? 0]));
    const back = this.#yoyo && cycle % 2 === 1;
    const eased = this.#ease(back ? 1 - part : part);
    for (const key in this.#to) {
      const from = this.#from[key]!;
      const to = this.#to[key]!;
      const atEnd = part === 1 && !back;
      target[key] = atEnd ? to : isColor(key) ? Color.mix(from, to, eased) : from + (to - from) * eased;
    }
  }

  finish(): void {
    if (this.progress === 1) return;
    this.progress = 1;
    this.#apply(Number.isFinite(this.#repeat) ? this.#repeat : 0, 1);
  }

  rewind(): void {
    this.#from = null;
    this.#time = 0;
    this.progress = 0;
  }

  changes(target: object): boolean {
    return this.#target === target;
  }
}

class Pause implements Piece {
  readonly #seconds: number;
  #time = 0;

  constructor(seconds: number) {
    this.#seconds = seconds;
  }

  get progress(): number {
    return this.#seconds === 0 ? 1 : Math.min(this.#time / this.#seconds, 1);
  }

  advance(dt: number): number {
    this.#time += dt;
    return this.#time >= this.#seconds ? this.#time - this.#seconds : RUNNING;
  }

  finish(): void {
    this.#time = this.#seconds;
  }

  rewind(): void {
    this.#time = 0;
  }

  changes(): boolean {
    return false;
  }
}

class Call implements Piece {
  readonly #call: () => void;
  readonly #author = new Author();
  progress = 0;

  constructor(call: () => void) {
    this.#call = call;
  }

  advance(dt: number): number {
    this.finish();
    return dt;
  }

  finish(): void {
    if (this.progress === 1) return;
    this.progress = 1;
    callScript(this.#author.node, 'a tween', this.#call);
  }

  rewind(): void {
    this.progress = 0;
  }

  changes(): boolean {
    return false;
  }
}

class Together implements Piece {
  readonly #pieces: readonly Piece[];
  readonly #done = new Set<Piece>();

  constructor(pieces: readonly Piece[]) {
    this.#pieces = pieces;
  }

  get progress(): number {
    return this.#pieces.length === 0 ? 1 : Math.min(...this.#pieces.map(({ progress }) => progress));
  }

  advance(dt: number): number {
    let rest = dt;
    for (const piece of this.#pieces) {
      if (this.#done.has(piece)) continue;
      const left = piece.advance(dt);
      if (left !== RUNNING) this.#done.add(piece);
      rest = Math.min(rest, left);
    }
    return this.#done.size === this.#pieces.length ? Math.max(rest, 0) : RUNNING;
  }

  finish(): void {
    for (const piece of this.#pieces) piece.finish();
  }

  rewind(): void {
    this.#done.clear();
    for (const piece of this.#pieces) piece.rewind();
  }

  changes(target: object): boolean {
    return this.#pieces.some((piece) => piece.changes(target));
  }
}

class InTurn implements Piece {
  readonly #pieces: readonly Piece[];
  readonly #repeat: number;
  #index = 0;
  #cycle = 0;

  constructor(pieces: readonly Piece[], repeat: number) {
    this.#pieces = pieces;
    this.#repeat = repeat;
  }

  get progress(): number {
    if (this.#index >= this.#pieces.length) return 1;
    return (this.#index + this.#pieces[this.#index]!.progress) / this.#pieces.length;
  }

  advance(dt: number): number {
    let rest = dt;
    // A sequence that takes no time and repeats for ever gets one turn per frame.
    for (let turns = 0; ; ) {
      while (this.#index < this.#pieces.length) {
        const left = this.#pieces[this.#index]!.advance(rest);
        if (left === RUNNING) return RUNNING;
        rest = left;
        this.#index++;
      }
      if (this.#cycle >= this.#repeat) return rest;
      this.#cycle++;
      const index = this.#cycle;
      this.rewind();
      this.#cycle = index;
      if (rest >= dt && ++turns > 0) return RUNNING;
    }
  }

  finish(): void {
    for (; this.#index < this.#pieces.length; this.#index++) this.#pieces[this.#index]!.finish();
  }

  rewind(): void {
    this.#index = 0;
    this.#cycle = 0;
    for (const piece of this.#pieces) piece.rewind();
  }

  changes(target: object): boolean {
    return this.#pieces.some((piece) => piece.changes(target));
  }
}

class RunningTween implements Tween {
  readonly piece: Piece;
  readonly owner: NodeState | null;
  readonly author: Author;
  readonly #updated = new Signal<number>();
  #promise: Promise<void> | null = null;
  #resolve: (() => void) | null = null;
  active = true;
  paused = false;

  constructor(piece: Piece, owner: NodeState | null) {
    this.piece = piece;
    this.owner = owner;
    this.author = new Author(owner ?? undefined);
  }

  get progress(): number {
    return this.piece.progress;
  }

  get finished(): Promise<void> {
    this.#promise ??= new Promise((resolve) => {
      if (this.active) this.#resolve = resolve;
      else resolve();
    });
    return this.#promise;
  }

  onUpdate(listener: (progress: number) => void): Unsubscribe {
    return this.#updated.on(listener);
  }

  advance(dt: number): void {
    let left = RUNNING;
    // Setting a property of a script can run any code.
    callScript(this.author.node, 'a tween', () => {
      left = 0;
      left = this.piece.advance(dt);
    });
    if (!this.active) return;
    this.#updated.emit(this.progress);
    if (left !== RUNNING) this.stop();
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.#resolve?.();
  }

  finish(): void {
    if (!this.active) return;
    this.piece.finish();
    this.#updated.emit(1);
    this.stop();
  }
}

function toPiece(step: TweenStep): Piece {
  if (Array.isArray(step)) return new Together((step as readonly TweenStep[]).map(toPiece));
  const single = step as Exclude<TweenStep, readonly TweenStep[]>;
  if ('wait' in single) return new Pause(single.wait);
  if ('call' in single) return new Call(single.call);
  return new Change(single.target, single.to, single);
}

/** The tweens of one game. */
export class TweenList {
  #tweens: RunningTween[] = [];

  #start(piece: Piece, owner: NodeState | null): Tween {
    const tween = new RunningTween(piece, owner);
    this.#tweens.push(tween);
    return tween;
  }

  to<T extends object>(
    target: T,
    to: TweenValues<T>,
    options: TweenOptions = {},
    owner: NodeState | null = null,
  ): Tween {
    return this.#start(new Change(target, to as Readonly<Record<string, number>>, options), owner);
  }

  count(from: number, to: number, onValue: (value: number) => void, options: TweenOptions = {}): Tween {
    let value = from;
    const counter = {
      get value() {
        return value;
      },
      set value(next: number) {
        value = next;
        onValue(next);
      },
    };
    return this.to(counter, { value: to }, options);
  }

  sequence(steps: readonly TweenStep[], { repeat = 0 }: Pick<TweenOptions, 'repeat'> = {}): Tween {
    return this.#start(new InTurn(steps.map(toPiece), repeat), null);
  }

  stopAll(target: object): void {
    for (const tween of this.#tweens) if (tween.piece.changes(target)) tween.stop();
  }

  advance(time: FrameTime): void {
    if (this.#tweens.length === 0) return;
    // Those that are started meanwhile begin with the next frame.
    const tweens = this.#tweens;
    this.#tweens = [];
    for (const tween of tweens) {
      if (tween.owner?.destroyed) tween.stop();
      // Not stopped, or old code that waits for its end would go on.
      if (tween.author.outdated) tween.active = false;
      if (!tween.active || tween.paused) continue;
      const dt = timeFor(tween.owner, time);
      if (dt > 0) tween.advance(dt);
    }
    this.#tweens = [...tweens.filter(({ active }) => active), ...this.#tweens];
  }

  reset(): void {
    for (const tween of this.#tweens) tween.stop();
    this.#tweens = [];
  }
}

const tweens = (): TweenList => current('Tweens').tweens;

/** Changes numbers smoothly. `node.tween` does the same and ends with the node, so prefer it. */
export const Tweens = Object.freeze({
  to: <T extends object>(target: T, to: TweenValues<T>, options?: TweenOptions): Tween =>
    tweens().to(target, to, options),
  count: (from: number, to: number, onValue: (value: number) => void, options?: TweenOptions): Tween =>
    tweens().count(from, to, onValue, options),
  sequence: (steps: readonly TweenStep[], options?: Pick<TweenOptions, 'repeat'>): Tween =>
    tweens().sequence(steps, options),
  stopAll: (target: object): void => tweens().stopAll(target),
});
