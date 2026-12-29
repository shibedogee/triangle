import type { Ease } from './math.js';
import type { Unsubscribe } from './events.js';

/** The names of the properties that are numbers. */
type NumberKey<T> = { [K in keyof T]: T[K] extends number | null ? K : never }[keyof T];

/** The numbers of an object and what they should become. */
export type TweenValues<T> = { readonly [K in NumberKey<T>]?: number };

/** How to get there. */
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
  /** False once it has ended or was stopped. */
  readonly active: boolean;
  /** 0 at the start, 1 at the end. */
  readonly progress: number;
  /** While true, it stands still. */
  paused: boolean;
  /** Ends it where it is. */
  stop(): void;
  /** Goes to the end at once. */
  finish(): void;
  /** Done when the tween ends or is stopped: `await this.tween(…).finished`. */
  readonly finished: Promise<void>;
  /** Called after each change. */
  onUpdate(listener: (progress: number) => void): Unsubscribe;
}

/**
 * Changes numbers smoothly. `node.tween` does the same and ends with the node, so prefer it.
 * Properties called `tint` and `color`, or ending in `Color`, are mixed as colors.
 */
export declare const Tweens: {
  /** Changes numbers of an object from what they are now. */
  to<T extends object>(target: T, to: TweenValues<T>, options?: TweenOptions): Tween;
  /** Counts from one number to another and hands each one to `onValue`. */
  count(from: number, to: number, onValue: (value: number) => void, options?: TweenOptions): Tween;
  /** Does one step after the other. A list inside the list does its steps at the same time. */
  sequence(steps: readonly TweenStep[], options?: Pick<TweenOptions, 'repeat'>): Tween;
  /** Stops all tweens that change this object. */
  stopAll(target: object): void;
};
