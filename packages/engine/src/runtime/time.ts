import type { NodeState } from './node-state.ts';
import { STEP } from './game-loop.ts';
import { api, Author, callScript, current } from './running.ts';

/** Something that happens later, from `after` or `every`. */
export interface Timer {
  readonly remaining: number;
  readonly active: boolean;
  paused: boolean;
  stop(): void;
}

/** How much time a frame has. `play` is 0 while the game stands still, and `real` goes on. */
export interface FrameTime {
  readonly play: number;
  readonly real: number;
  readonly paused: boolean;
}

/** The seconds that pass for a node in this frame. 0 if it stands still, or is gone. */
export function timeFor(owner: NodeState | null, { play, real, paused }: FrameTime): number {
  if (owner === null) return play;
  if (owner.destroyed || !owner.isOn) return 0;
  return paused && owner.isUnpaused ? real : play;
}

class GameTimer implements Timer {
  remaining: number;
  active = true;
  paused = false;
  readonly interval: number | null;
  readonly callback: () => void;
  readonly owner: NodeState | null;
  readonly author: Author;

  constructor(seconds: number, repeats: boolean, callback: () => void, owner: NodeState | null) {
    if (!(seconds >= 0)) throw new RangeError(`A timer needs a number of seconds, not ${seconds}`);
    if (typeof callback !== 'function') throw new TypeError('A timer needs a function to call');
    this.remaining = seconds;
    this.interval = repeats ? seconds : null;
    this.callback = callback;
    this.owner = owner;
    this.author = new Author(owner ?? undefined);
  }

  stop(): void {
    this.active = false;
  }

  advance(dt: number): void {
    this.remaining -= dt;
    while (this.active && this.remaining <= 0) {
      if (this.interval === null) {
        this.active = false;
        this.remaining = 0;
      } else {
        // An interval of 0 is once per frame.
        this.remaining = this.interval === 0 ? 0 : this.remaining + this.interval;
      }
      callScript(this.author.node, 'a timer', this.callback);
      if (this.interval === 0) return;
    }
  }
}

/** The clock of one game, with everything that waits for a time. */
export class GameTime {
  now = 0;
  delta = 0;
  frame = 0;
  fps = 0;
  readonly #clock: () => number;
  #scale = 1;
  #frozen = 0;
  #timers: GameTimer[] = [];
  #nextFrame: { readonly owner: NodeState | null; readonly author: Author; readonly resolve: () => void }[] = [];

  /** `clock` gives milliseconds, as `performance.now()` does. */
  constructor(clock: () => number = () => performance.now()) {
    this.#clock = clock;
  }

  get clock(): number {
    return this.#clock() / 1000;
  }

  get scale(): number {
    return this.#scale;
  }

  set scale(scale: number) {
    if (!(scale >= 0 && Number.isFinite(scale))) {
      throw new RangeError(`Time.scale must be 0 or more, not ${scale}`);
    }
    this.#scale = scale;
  }

  freeze(seconds: number): void {
    if (seconds > 0) this.#frozen = Math.max(this.#frozen, seconds);
  }

  /** How fast play goes in a frame that is `real` seconds long. */
  takeSpeed(real: number): number {
    if (this.#frozen > 0) {
      this.#frozen -= real;
      return 0;
    }
    return this.#scale;
  }

  timer(seconds: number, callback: () => void, repeats: boolean, owner: NodeState | null): Timer {
    const timer = new GameTimer(seconds, repeats, callback, owner);
    this.#timers.push(timer);
    return timer;
  }

  /** The promise never ends if the node is gone by then. */
  wait(seconds: number, owner: NodeState | null): Promise<void> {
    return new Promise((resolve) => {
      this.timer(seconds, resolve, false, owner);
    });
  }

  nextFrame(owner: NodeState | null): Promise<void> {
    return new Promise((resolve) => {
      this.#nextFrame.push({ owner, author: new Author(owner ?? undefined), resolve });
    });
  }

  /** Call once per frame, before scripts run. */
  advance(time: FrameTime): void {
    this.now += time.play;
    this.delta = time.play;
    this.frame += 1;
    const waiting = this.#nextFrame;
    this.#nextFrame = [];
    for (const entry of waiting) {
      if (entry.owner?.destroyed || entry.author.outdated) continue;
      if (timeFor(entry.owner, time) > 0) entry.resolve();
      else this.#nextFrame.push(entry);
    }
    if (this.#timers.length === 0) return;
    // Timers that are set while others run wait for the next frame.
    const timers = this.#timers;
    this.#timers = [];
    for (const timer of timers) {
      if (timer.owner?.destroyed || timer.author.outdated) timer.active = false;
      if (timer.active && !timer.paused) {
        const dt = timeFor(timer.owner, time);
        if (dt > 0) timer.advance(dt);
      }
    }
    this.#timers = [...timers.filter(({ active }) => active), ...this.#timers];
  }

  /** For a game that starts over. */
  reset(): void {
    for (const timer of this.#timers) timer.active = false;
    this.#timers = [];
    this.#nextFrame = [];
    this.now = 0;
    this.#frozen = 0;
    this.#scale = 1;
  }
}

const time = (): GameTime => current('Time').time;

/** The game's clock. It stands still while the game is paused and follows `Time.scale`. */
export const Time = api({
  /** Seconds of play since the game started. */
  get now(): number {
    return time().now;
  },
  /** Seconds since the last frame. Inside a physics step, the length of the step. */
  get delta(): number {
    return time().delta;
  },
  /** Seconds between physics steps: always 1/60. */
  step: STEP,
  /** Counts the frames. */
  get frame(): number {
    return time().frame;
  },
  /** Frames per second, averaged over half a second. */
  get fps(): number {
    return time().fps;
  },
  /**
   * Seconds on the computer's clock, at this very moment and not only at the start of the frame. It never
   * stands still. `ButtonEvent.time` is on it too.
   */
  get clock(): number {
    return time().clock;
  },
  /** 1 is normal, 0.5 half as fast. Animations, tweens and physics follow it. Sound doesn't. */
  get scale(): number {
    return time().scale;
  },
  set scale(scale: number) {
    time().scale = scale;
  },
  /** Stops play for a moment, so that a hit feels heavy. A second one doesn't add to the first. */
  freeze: (seconds: number): void => time().freeze(seconds),
  after: (seconds: number, callback: () => void): Timer => time().timer(seconds, callback, false, null),
  every: (seconds: number, callback: () => void): Timer => time().timer(seconds, callback, true, null),
  wait: (seconds: number): Promise<void> => time().wait(seconds, null),
  nextFrame: (): Promise<void> => time().nextFrame(null),
});
