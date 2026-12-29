/** Regions of clips: their names, and when a sound comes to them. */
import { NameError } from '../errors.ts';
import { type Section, type Step, WHOLE } from './playhead.ts';
import type { ClipDef, MixerDef, RegionSpan } from './types.ts';

/** A region of a clip that has an event. */
export interface Mark extends RegionSpan {
  readonly clip: string;
  readonly region: string;
  readonly event: string;
}

/** Whole samples, so that browsers don't have to work out what is between them, and all of the engine means the same moment. */
export const atSample = (seconds: number, sampleRate: number): number => Math.round(seconds * sampleRate) / sampleRate;

/** The regions with an event that these clips have. */
export function marksOf(clips: Iterable<string>, mixer: MixerDef, sampleRate: number): Mark[] {
  return [...new Set(clips)].flatMap((clip) =>
    Object.entries(mixer.clips[clip]?.regions ?? {}).flatMap(([region, { from, to, event }]) =>
      event === undefined ? [] : [{ clip, region, event, from: atSample(from, sampleRate), to: atSample(to, sampleRate) }],
    ),
  );
}

export const hasRegions = ({ regions }: ClipDef = {}): boolean => regions !== undefined && Object.keys(regions).length > 0;

/** A part of clips, or a region by its name, which is that of the first clip that has it. Throws if there is none. */
export function findRegion(region: string | RegionSpan, clips: readonly string[], mixer: MixerDef): Section {
  if (typeof region !== 'string') {
    const { from, to } = region;
    if (!(from >= 0 && from < to)) throw new RangeError(`A region goes from a time to a later one, in seconds, and not from ${from} to ${to}`);
    return { name: null, from, to };
  }
  const name = region;
  // That these clips are missing has been said.
  if (!clips.some((clip) => Object.hasOwn(mixer.clips, clip))) return WHOLE;
  for (const clip of clips) {
    const { regions = {} } = mixer.clips[clip] ?? {};
    if (Object.hasOwn(regions, name)) return { name, from: regions[name]!.from, to: regions[name]!.to };
  }
  const known = clips.flatMap((clip) => Object.keys(mixer.clips[clip]?.regions ?? {}));
  const those = known.length === 0 ? 'It has none. Mark it in the Audio sheet' : `Its regions are: ${known.join(', ')}`;
  throw new NameError(`"${clips[0]}" has no region "${name}". ${those}`, 'region', name, known, { file: clips[0]! });
}

export interface Passed {
  readonly mark: Mark;
  readonly entered: boolean;
}

/** Follows one sound through the regions of its clips. */
export class RegionWatch {
  readonly #marks: readonly Mark[];
  /** Those that it is in, in the order in which it came to them. */
  #inside: readonly Mark[] = [];

  constructor(marks: readonly Mark[]) {
    this.#marks = marks;
  }

  /** What begins and what ends on the way. Nothing is left out, however far it goes at once. */
  go(steps: readonly Step[]): Passed[] {
    return steps.filter(({ isHeard }) => isHeard).flatMap(({ from, to }) => {
      const places = this.#marks.flatMap((mark) => [mark.from, mark.to]).filter((place) => place > from && place < to);
      return [from, ...new Set(places.toSorted((one, other) => one - other))].flatMap((place) => this.#be(this.#marks.filter((mark) => mark.from <= place && place < mark.to)));
    });
  }

  /** It is over, or was stopped. */
  end(): Passed[] {
    return this.#be([]);
  }

  /** What ends comes before what begins. */
  #be(marks: readonly Mark[]): Passed[] {
    const left = this.#inside.filter((mark) => !marks.includes(mark));
    const come = marks.filter((mark) => !this.#inside.includes(mark));
    this.#inside = [...this.#inside.filter((mark) => marks.includes(mark)), ...come];
    return [...left.map((mark) => ({ mark, entered: false })), ...come.map((mark) => ({ mark, entered: true }))];
  }
}
