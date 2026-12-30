/** Physics and `onFixedUpdate` always advance by this many seconds. */
export const STEP = 1 / 60;

/**
 * The most steps in one frame. After a longer pause, such as a hidden tab, the rest of the time
 * is dropped, and a computer that is too slow plays in slow motion instead of falling behind more
 * and more.
 */
const MAX_STEPS = 5;

/** Accepts sums of frame times that miss a whole step only by rounding. */
const ROUNDING = 1e-9;

/** What a frame has to do. */
export interface FrameTiming {
  /** The time of the frame, in milliseconds on the browser's clock. */
  at: number;
  /** Seconds of play since the last frame, never more than the time of the most steps. */
  dt: number;
  /** The same without slow motion, and also while the game stands still. */
  real: number;
  /** Physics steps to take. */
  steps: number;
  /** How far the time of this frame is between the last two steps, 0 to 1. */
  alpha: number;
}

/** The browser's clock and frame timer, or a stand-in for tests. All times are milliseconds. */
export interface Clock {
  now(): number;
  requestFrame(callback: (time: number) => void): number;
  cancelFrame(request: number): void;
}

/** Turns the frames of the screen into frames of the game with a whole number of steps. */
export class GameLoop {
  readonly #clock: Clock;
  readonly #frame: (timing: Readonly<FrameTiming>) => void;
  readonly #fail: (error: unknown) => void;
  readonly #speed: (real: number) => number;
  /** The least milliseconds between two frames. */
  readonly #interval: number;
  /** When the next frame is due, if there is a limit. */
  #due = -Infinity;
  readonly #timing: FrameTiming = { at: 0, dt: 0, real: 0, steps: 0, alpha: 0 };
  /** Time that has passed but isn't simulated yet. Less than a step. */
  #rest = 0;
  #request: number | null = null;
  #lastTime: number | null = null;
  #fps = 0;
  #countedFrames = 0;
  #countedSeconds = 0;

  /**
   * `fail` is told of an error in a frame of the running loop, which stops the loop. `speed` says
   * how fast the game goes in a frame of so many seconds: 1 is normal, 0 stands still. `most` is how
   * many frames there are in a second at most.
   */
  constructor(
    clock: Clock,
    frame: (timing: Readonly<FrameTiming>) => void,
    fail: (error: unknown) => void,
    speed: (real: number) => number = () => 1,
    most = Infinity,
  ) {
    this.#clock = clock;
    this.#frame = frame;
    this.#fail = fail;
    this.#speed = speed;
    this.#interval = 1000 / most;
  }

  get running(): boolean {
    return this.#request !== null;
  }

  /** Frames per second of the running loop, averaged over half a second. */
  get fps(): number {
    return this.#fps;
  }

  start(): void {
    if (this.running) return;
    this.#lastTime = null;
    this.#due = -Infinity;
    this.#request = this.#clock.requestFrame(this.#tick);
  }

  stop(): void {
    if (this.#request === null) return;
    this.#clock.cancelFrame(this.#request);
    this.#request = null;
  }

  /** Forgets time that isn't simulated yet, for a new scene. */
  reset(): void {
    this.#rest = 0;
  }

  readonly #tick = (time: number): void => {
    // Asking for the next frame first lets the game stop the loop during this one.
    this.#request = this.#clock.requestFrame(this.#tick);
    // Screens are never quite on time, so a frame can be a bit early.
    if (time < this.#due - this.#interval / 10) return;
    this.#due = (time - this.#due < this.#interval ? this.#due : time) + this.#interval;
    // The time before the first frame is unknown, so it counts as one step.
    const elapsed = this.#lastTime === null ? STEP : (time - this.#lastTime) / 1000;
    // Browsers that round their clock can give two frames the same time.
    if (elapsed <= 0) return;
    if (this.#lastTime !== null) this.#countFrame(elapsed);
    this.#lastTime = time;
    try {
      this.advance(elapsed, time);
    } catch (error) {
      this.stop();
      this.#fail(error);
    }
  };

  #countFrame(elapsed: number): void {
    this.#countedFrames += 1;
    this.#countedSeconds += elapsed;
    const complete = this.#countedSeconds >= 0.5;
    if (!complete && this.#fps !== 0) return;
    this.#fps = this.#countedFrames / this.#countedSeconds;
    if (!complete) return;
    this.#countedFrames = 0;
    this.#countedSeconds = 0;
  }

  /** Runs one frame, as if `elapsed` seconds had passed since the last one. */
  advance(elapsed: number, at = this.#clock.now()): void {
    if (!(elapsed >= 0)) throw new RangeError(`Can't advance the game by ${elapsed} seconds`);
    const timing = this.#timing;
    timing.at = at;
    timing.real = Math.min(elapsed, MAX_STEPS * STEP);
    // A game that is made to go faster takes more steps per frame.
    timing.dt = timing.real * this.#speed(timing.real);
    this.#rest += timing.dt;
    timing.steps = Math.floor((this.#rest + ROUNDING) / STEP);
    this.#rest = Math.max(this.#rest - timing.steps * STEP, 0);
    timing.alpha = Math.min(this.#rest / STEP, 1);
    this.#frame(timing);
  }
}
