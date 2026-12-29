/** Counts the beats of a song whose tempo can change. */
import type { ClipDef, RegionStart, TempoChange } from './types.ts';

/** How fast a song is. */
export interface Tempo {
  /** Beats per minute. */
  readonly bpm: number;
  /** Default 4. */
  readonly beatsPerBar?: number;
  /** Seconds until the first beat of the first bar. Default 0. */
  readonly firstBeat?: number;
  /** Where the tempo changes, in the order of the song. */
  readonly changes?: readonly TempoChange[];
}

/** What the project says about the tempo of a clip, or null if it says nothing. */
export function tempoOf({ bpm, beatsPerBar, firstBeat, tempoChanges }: ClipDef): Tempo | null {
  if (bpm === undefined) return null;
  return {
    bpm,
    ...(beatsPerBar !== undefined && { beatsPerBar }),
    ...(firstBeat !== undefined && { firstBeat }),
    ...(tempoChanges !== undefined && { changes: tempoChanges }),
  };
}

/** Where to leave what plays, if it would be at a place now. Undefined is at once. The end is as far as it goes. */
export function leaveAt(when: RegionStart, find: (when: 'beat' | 'bar') => TempoMap | null): ((place: number) => number) | undefined {
  if (when === 'now') return undefined;
  if (when === 'end') return () => Infinity;
  const tempo = find(when);
  return tempo === null ? undefined : (place) => tempo.timeOfNext(when, place);
}

/** A part of the song with one tempo. */
interface Stretch {
  readonly time: number;
  readonly beat: number;
  readonly bar: number;
  readonly bpm: number;
  readonly beatsPerBar: number;
}

/** A place that is meant to be at a whole bar can miss it by this much. */
const ROUNDING = 1e-6;

const checkBpm = (bpm: number, at: string): void => {
  if (!(bpm > 0 && Number.isFinite(bpm))) throw new RangeError(`${at}bpm must be a positive number, not ${bpm}`);
};

const checkBar = (beats: number, at: string): void => {
  if (!(Number.isInteger(beats) && beats >= 1)) {
    throw new RangeError(`${at}beatsPerBar must be a whole number from 1 on, not ${beats}`);
  }
};

export class TempoMap {
  /** The first one also counts for what comes before it. */
  readonly #stretches: readonly Stretch[];

  constructor({ bpm, beatsPerBar = 4, firstBeat = 0, changes = [] }: Tempo) {
    checkBpm(bpm, '');
    checkBar(beatsPerBar, '');
    const stretches: Stretch[] = [{ time: firstBeat, beat: 0, bar: 0, bpm, beatsPerBar }];
    for (const [index, change] of changes.entries()) {
      const at = `changes[${index}]`;
      const last = stretches.at(-1)!;
      checkBpm(change.bpm, `${at}.`);
      if (change.beatsPerBar !== undefined) checkBar(change.beatsPerBar, `${at}.`);
      if (change.beat === undefined && change.time === undefined) throw new TypeError(`${at} needs a "beat" or a "time"`);
      const beat = change.beat ?? beatIn(last, change.time);
      const time = change.time ?? timeIn(last, change.beat);
      if (!(beat >= last.beat)) throw new RangeError(`${at} comes before the one in front of it`);
      const bar = barIn(last, beat);
      stretches.push({
        ...{ time, beat, bpm: change.bpm, beatsPerBar: change.beatsPerBar ?? last.beatsPerBar },
        bar: change.beatsPerBar === undefined ? bar : Math.ceil(bar - ROUNDING),
      });
    }
    this.#stretches = stretches;
  }

  #find(key: 'time' | 'beat' | 'bar', value: number): Stretch {
    return this.#stretches.findLast((stretch) => stretch[key] <= value) ?? this.#stretches[0]!;
  }

  bpmAt(time: number): number {
    return this.#find('time', time).bpm;
  }

  beatsPerBarAt(beat: number): number {
    return this.#find('beat', beat).beatsPerBar;
  }

  /** The beats before a time, with parts of one. Negative before the first beat. */
  beatAt(time: number): number {
    return beatIn(this.#find('time', time), time);
  }

  timeOf(beat: number): number {
    return timeIn(this.#find('beat', beat), beat);
  }

  /** The bars before a beat, with parts of one. */
  barAt(beat: number): number {
    return barIn(this.#find('beat', beat), beat);
  }

  timeOfBar(bar: number): number {
    const stretch = this.#find('bar', bar);
    return timeIn(stretch, stretch.beat + (bar - stretch.bar) * stretch.beatsPerBar);
  }

  /**
   * The beats from one time until just before another, `every` so many. Those of several frames in a
   * row fit together: none is left out and none comes twice.
   */
  beatsBetween(from: number, to: number, every: number): number[] {
    const [first, last] = [this.beatAt(from) / every, this.beatAt(to) / every];
    return wholes(first, last).map((count) => count * every).filter((beat) => isIn(this.timeOf(beat), from, to));
  }

  /** When the next beat or bar begins. The one that has just begun doesn't count, and none comes before the first. */
  timeOfNext(what: 'beat' | 'bar', time: number): number {
    const beat = this.beatAt(time);
    const next = Math.max(Math.floor((what === 'beat' ? beat : this.barAt(beat)) + 1e-3) + 1, 0);
    return what === 'beat' ? this.timeOf(next) : this.timeOfBar(next);
  }

  barsBetween(from: number, to: number): number[] {
    const [first, last] = [from, to].map((time) => this.barAt(this.beatAt(time))) as [number, number];
    return wholes(first, last).filter((bar) => isIn(this.timeOfBar(bar), from, to));
  }
}

const beatIn = ({ time: start, beat, bpm }: Stretch, time: number): number => beat + ((time - start) * bpm) / 60;
const timeIn = ({ time, beat: first, bpm }: Stretch, beat: number): number => time + ((beat - first) * 60) / bpm;
const barIn = ({ bar, beat: first, beatsPerBar }: Stretch, beat: number): number => bar + (beat - first) / beatsPerBar;

const isIn = (time: number, from: number, to: number): boolean => time >= from && time < to;

/** The whole numbers between two others, and one more on each side in case that they are rounded. */
function wholes(from: number, to: number): number[] {
  const first = Math.floor(from);
  return Array.from({ length: Math.max(Math.ceil(to) - first + 1, 0) }, (_, index) => first + index);
}
