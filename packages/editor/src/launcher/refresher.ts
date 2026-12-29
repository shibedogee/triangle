/** Decides when the picture of a project that is being edited is made again. */

/** Milliseconds without a change before it is made, and at least between two of them. */
export const QUIET = 10_000;
export const APART = 60_000;
/** The longest without a new one while changes go on. */
export const LONGEST = 3_600_000;

export class Refresher {
  readonly #run: () => Promise<void>;
  #isStale = false;
  #isPaused = false;
  #last = Date.now();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | null = null;

  constructor(run: () => Promise<void>) {
    this.#run = run;
  }

  /** Something that can be seen has changed. */
  changed(): void {
    this.#isStale = true;
    const now = Date.now();
    this.#wait(Math.min(Math.max(now + QUIET, this.#last + APART), Math.max(this.#last + LONGEST, now)) - now);
  }

  /** While a game runs, it would stutter. */
  pause(isPaused: boolean): void {
    const goesOn = this.#isPaused && !isPaused;
    this.#isPaused = isPaused;
    if (goesOn && this.#isStale) this.changed();
  }

  /** Doesn't wait any longer, such as when the page is hidden and may be closed next. */
  hurry(): void {
    if (this.#isStale) this.#wait(0);
  }

  /** Before the project is closed. */
  async finish(): Promise<void> {
    clearTimeout(this.#timer);
    await this.#running;
    if (this.#isStale) await this.#make();
  }

  stop(): void {
    clearTimeout(this.#timer);
  }

  #wait(time: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => { if (!this.#isPaused) void this.#make(); }, time);
  }

  #make(): Promise<void> {
    this.#isStale = false;
    this.#last = Date.now();
    // One after the other, so that the newest comes last.
    const made = (this.#running ?? Promise.resolve()).then(this.#run).catch(console.warn);
    this.#running = made;
    return made;
  }
}
