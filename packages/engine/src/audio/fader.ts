/** Seconds until a change begins. What is mixed sooner may be on its way already. */
export const SOON = 0.02;
/** The shortest way from one volume to another, in seconds. A jump would be heard as a click. */
export const SMOOTH = 0.008;

/** A volume that always changes smoothly, also in the middle of another change. */
export class Fader {
  readonly node: GainNode;
  /** Where it is going. */
  #goal: number;
  /** The way there. Browsers don't agree on what the value is in between. */
  #way: { readonly from: number; readonly start: number; readonly end: number };

  constructor(context: BaseAudioContext, volume: number) {
    this.node = new GainNode(context, { gain: volume });
    this.#goal = volume;
    this.#way = { from: volume, start: 0, end: 0 };
  }

  get goal(): number {
    return this.#goal;
  }

  #at(time: number): number {
    const { from, start, end } = this.#way;
    if (time >= end) return this.#goal;
    return from + (this.#goal - from) * (Math.max(time - start, 0) / (end - start));
  }

  /** `at` is the moment in which it begins to change, if that is still to come. */
  fadeTo(goal: number, seconds = 0, at = 0): void {
    const { gain, context } = this.node;
    const now = context.currentTime;
    const start = Math.max(now + SOON, at);
    const end = start + Math.max(seconds, SMOOTH);
    const from = this.#at(start);
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(this.#at(now), now);
    gain.linearRampToValueAtTime(from, start);
    gain.linearRampToValueAtTime(goal, end);
    this.#way = { from, start, end };
    this.#goal = goal;
  }
}
