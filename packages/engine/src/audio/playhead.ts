/** The part of a song that plays, in seconds. Null is the name of the whole song, or of a part without one. */
export interface Section {
  readonly name: string | null;
  readonly from: number;
  readonly to: number;
}

/** From `at` on, seconds on the clock of the sound, a song moves with `speed` from the place `from`. */
interface Stretch {
  readonly at: number;
  readonly from: number;
  readonly speed: number;
  readonly section: Section;
  /** Whether it begins again with its section when that ends. Or else it stands at the end. */
  readonly repeats: boolean;
  /** Nothing is heard before this place, until it has been there once. */
  readonly first: number;
}

/** Where a song is at a moment. */
export type State = Pick<Stretch, 'section' | 'repeats' | 'first'> & { readonly place: number };

/** What a song goes through, from one place until just before another. */
export interface Step {
  readonly from: number;
  readonly to: number;
  /** False for the silence before the start. */
  readonly isHeard: boolean;
}

export const WHOLE: Section = { name: null, from: 0, to: Infinity };

/** Of a part that is so short that it repeats all the time, no more rounds than this are told at once. */
const MOST_ROUNDS = 100;

/**
 * Where a song is at each moment of the clock of the sound. What is changed counts from a moment that
 * is still to come, so the places before it stay right. That is needed because the player hears a
 * moment later than it is mixed.
 */
export class Playhead {
  /** In the order of `at`. Before the first one, the song stands at its place. */
  #stretches: readonly Stretch[] = [{ at: 0, from: 0, speed: 0, section: WHOLE, repeats: false, first: 0 }];

  /** How many changes are kept. */
  get size(): number {
    return this.#stretches.length;
  }

  #stretchAt(at: number): Stretch {
    return this.#stretches.findLast((stretch) => stretch.at <= at) ?? this.#stretches[0]!;
  }

  stateAt(at: number): State {
    const stretch = this.#stretchAt(at);
    const { section, repeats, first } = stretch;
    const far = farIn(stretch, at);
    return { place: placeIn(stretch, far), section, repeats, first: far < first ? first : -Infinity };
  }

  /** Seconds since the start of the song. Negative before it. */
  at(at: number): number {
    return this.stateAt(at).place;
  }

  /** From `at` on it moves on from a place, and stands there until then. */
  jump(at: number, speed: number, { place, ...state }: State): void {
    this.#stretches = [{ at, from: place, speed, ...state }];
  }

  stand(state: State): void {
    this.jump(0, 0, state);
  }

  /** From `at` on it goes on with another speed, or repeats or not. What was to come after that is off. */
  change(at: number, next: Partial<Pick<Stretch, 'speed' | 'repeats'>>): void {
    const [begin] = this.#stretches;
    if (at <= begin!.at) {
      this.#stretches = [{ ...begin!, ...next }];
      return;
    }
    const { place, ...state } = this.stateAt(at);
    const { speed } = this.#stretchAt(at);
    this.#stretches = [...this.#stretches.filter((stretch) => stretch.at < at), { at, from: place, speed, ...state, ...next }];
  }

  /** At the moment `at` it goes to the start of a section, and on from there. */
  goTo(at: number, section: Section, repeats: boolean): void {
    const { speed } = this.#stretchAt(at);
    this.#stretches = [
      ...this.#stretches.filter((stretch) => stretch.at < at),
      { at, from: section.from, speed, section, repeats, first: -Infinity },
    ];
  }

  /** Takes back what was to come after `at`. */
  dropAfter(at: number): void {
    const [begin, ...rest] = this.#stretches;
    this.#stretches = [begin!, ...rest.filter((stretch) => stretch.at <= at)];
  }

  /** Drops what only says something about the time before `at`. */
  forget(at: number): void {
    const now = this.#stretches.findLastIndex((stretch) => stretch.at <= at);
    if (now > 0) this.#stretches = this.#stretches.slice(now);
  }

  /** The stretches between two moments, each with its own part of the time. */
  #between(after: number, until: number): readonly { readonly stretch: Stretch; readonly start: number; readonly end: number }[] {
    return this.#stretches.flatMap((stretch, index) => {
      const start = Math.max(after, stretch.at);
      const end = Math.min(until, this.#stretches[index + 1]?.at ?? Infinity);
      return stretch.speed > 0 && start < end ? [{ stretch, start, end }] : [];
    });
  }

  /** The first moment after `after` in which it comes to a place, or null if it doesn't. */
  whenAt(place: number, after: number): number | null {
    for (const { stretch, start, end } of this.#between(after, Infinity)) {
      const { at, from, speed, section, repeats } = stretch;
      const far = farIn(stretch, start);
      const ahead = distance(placeIn(stretch, far), place, section, repeats);
      if (ahead === null) continue;
      const when = at + (far + ahead - from) / speed;
      if (when < end) return when;
    }
    return null;
  }

  /** The places that it goes through between two moments, in their order. While it stands there are none. */
  steps(after: number, until: number): Step[] {
    return this.#between(after, until).flatMap(({ stretch, start, end }) => stepsIn(stretch, farIn(stretch, start), farIn(stretch, end)));
  }
}

/** The place without the rounds that are over. */
const farIn = ({ at, from, speed }: Stretch, now: number): number => from + Math.max(now - at, 0) * speed;

/** How often it has begun again. */
const roundsIn = ({ section: { from, to }, repeats }: Stretch, far: number): number =>
  repeats && far >= to ? Math.floor((far - from) / (to - from)) : 0;

function placeIn({ section: { from, to }, repeats }: Stretch, far: number): number {
  if (far < to) return far;
  return repeats ? from + ((far - from) % (to - from)) : to;
}

/** Seconds of the song from one place to another, or null if it doesn't get there. */
export function distance(from: number, to: number, section: Section, repeats: boolean): number | null {
  // Someone who asks for the moment of a place has it from here, with a rounding.
  if (to >= from - 1e-9) return to < section.to || (!repeats && to === section.to) ? to - from : null;
  return repeats && to >= section.from ? section.to - from + (to - section.from) : null;
}

function stepsIn(stretch: Stretch, begin: number, end: number): Step[] {
  const { section, first } = stretch;
  const rounds = roundsIn(stretch, end) - roundsIn(stretch, begin);
  const [from, to] = [placeIn(stretch, begin), placeIn(stretch, end)];
  const steps: { from: number; to: number }[] =
    rounds === 0
      ? [{ from, to }]
      : [{ from, to: section.to }, ...Array.from({ length: Math.min(rounds - 1, MOST_ROUNDS) }, () => ({ from: section.from, to: section.to })), { from: section.from, to }];
  return steps
    .flatMap((step, index): Step[] => {
      const isSilent = index === 0 && begin < first;
      if (!isSilent) return [{ ...step, isHeard: true }];
      const heardFrom = Math.min(first, step.to);
      return [{ from: step.from, to: heardFrom, isHeard: false }, { from: heardFrom, to: step.to, isHeard: true }];
    })
    .filter((step) => step.from < step.to);
}
