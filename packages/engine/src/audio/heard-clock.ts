/** What the browser tells about the time of its sound. Seconds, but `performanceTime` is milliseconds. */
export interface SoundClock {
  readonly currentTime: number;
  readonly baseLatency?: number;
  readonly outputLatency?: number;
  getOutputTimestamp?(): { readonly contextTime?: number; readonly performanceTime?: number };
}

interface Reading {
  readonly now: number;
  /** By how much the clock of the sound is behind that of the computer, as `currentTime` has it. */
  readonly mixed: number;
  /** The same for what comes out of the speakers, where the browser tells. */
  readonly output: number | null;
}

/** How long readings count, in seconds. The two clocks drift apart by far less in this time. */
const MEMORY = 2;
/** Something has happened to the sound if it is off by this much, in seconds. */
const STUMBLE = 0.03;
/** How many readings in a row have to say so. */
const SURE = 5;
/** Smaller corrections are spread out, so that notes on the screen don't jump: seconds in each second. */
const PULL = 0.03;

const sorted = (values: readonly number[]): number[] => values.toSorted((one, other) => one - other);
const middle = (values: readonly number[]): number => sorted(values)[values.length >> 1]!;

/**
 * Says which moment of the sound the player hears at each moment of the computer's clock.
 *
 * `currentTime` alone is no use for that: it goes in steps of 3 to 20 ms, since sound is mixed in
 * blocks, and is ahead of what is heard. Chrome tells the moment that comes out of the speakers to 0.2 ms.
 * Firefox leaves the latency out there, so for it the steps are smoothed: right after each of them the
 * clock is the furthest ahead, and that is the same every time.
 */
export class HeardClock {
  #readings: Reading[] = [];
  /** Seconds that the sound that is heard is behind the clock of the computer. Null before any sound. */
  #behind: number | null = null;
  #readAt = 0;
  #odd = 0;
  /** While the sound stands still: since when, and what was heard last. */
  #stopped: { readonly now: number; readonly heard: number } | null = null;

  /** Call often while the sound runs, such as in each frame. `ms` is the time of `performance.now()`. */
  read(clock: SoundClock, ms: number): void {
    const now = ms / 1000;
    if (this.#stopped !== null) this.#forget();
    const { contextTime = 0, performanceTime = 0 } = clock.getOutputTimestamp?.() ?? {};
    const output = contextTime > 0 && performanceTime > 0 ? performanceTime / 1000 - contextTime : null;
    const reading = { now, mixed: now - clock.currentTime, output };
    this.#readings = [...this.#readings.filter((each) => each.now > now - MEMORY), reading];
    const latency = (clock.baseLatency ?? 0) + (clock.outputLatency ?? 0);
    const goal = this.#goal(latency);
    const passed = Math.max(now - this.#readAt, 0);
    this.#readAt = now;
    if (this.#behind === null || this.#readings.length < 10) {
      this.#behind = goal;
      return;
    }
    // The memory would hide for a while that the sound has stumbled, so the last readings are asked alone.
    const [soonest, latest] = this.#latest(latency);
    this.#odd = this.#behind < soonest - STUMBLE || this.#behind > latest + STUMBLE ? this.#odd + 1 : 0;
    if (this.#odd >= SURE) {
      this.#readings = this.#readings.slice(-SURE);
      this.#behind = this.#goal(latency);
      this.#odd = 0;
      return;
    }
    const most = passed * PULL;
    this.#behind += Math.min(Math.max(goal - this.#behind, -most), most);
  }

  /** Whether the browser's word for what comes out makes sense: it has to be behind what is mixed. */
  #outputs(readings: readonly Reading[], mixed: number, latency: number): readonly number[] {
    const outputs = readings.flatMap(({ output }) => (output === null ? [] : [output]));
    return outputs.length === readings.length && middle(outputs) - mixed > latency / 2 ? outputs : [];
  }

  #goal(latency: number): number {
    const steps = sorted(this.#readings.map(({ mixed }) => mixed));
    // Not the very first, or a single early block would count for as long as it is remembered.
    const mixed = steps[Math.floor(steps.length * 0.02)]!;
    const outputs = this.#outputs(this.#readings, mixed, latency);
    return outputs.length > 0 ? middle(outputs) : mixed + latency;
  }

  /** What the last few readings allow. A step of the sound is not longer than `STUMBLE`. */
  #latest(latency: number): readonly [soonest: number, latest: number] {
    const last = this.#readings.slice(-SURE);
    const mixed = Math.min(...last.map((each) => each.mixed));
    const [output] = this.#outputs(last, mixed, latency);
    return output === undefined ? [mixed + latency - STUMBLE, mixed + latency] : [output, output];
  }

  /** The sound stands still from now on, until the next `read`. */
  stop(ms: number): void {
    this.#stopped ??= { now: ms / 1000, heard: this.at(ms) };
  }

  /** For after a break, in which one clock went on without the other. */
  #forget(): void {
    this.#stopped = null;
    this.#readings = [];
    this.#behind = null;
    this.#odd = 0;
  }

  /** The moment of the sound that is heard at `ms` of `performance.now()`, in seconds on the clock of the sound. */
  at(ms: number): number {
    const now = ms / 1000;
    if (this.#stopped !== null) return this.#stopped.heard + Math.min(now - this.#stopped.now, 0);
    return this.#behind === null ? 0 : Math.max(now - this.#behind, 0);
  }
}
