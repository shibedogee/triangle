/** Animations that change properties of nodes over time, and what they say at each moment. */
import { Color } from '../../color.ts';
import { Easing, type EaseName } from '../../easing.ts';
import { arrayOf, boolean, type Check, notNegative, number, object, oneOf, optional, pair, type Place, record, text } from './check.ts';

/** What a property can be at a key. `#RRGGBB` is a color. */
export type TimelineValue = number | boolean | string | readonly [x: number, y: number];

/** What a property is at one moment. */
export interface TimelineKey {
  /** Seconds from the start. */
  readonly time: number;
  readonly value: TimelineValue;
  /** How it goes on from here to the next key. `hold` stays as it is until then. Default `linear`. */
  readonly ease?: EaseName | 'hold';
}

/** One property of one node over time. */
export interface TimelineTrack {
  /**
   * The node by its name, or by its place below this one as in `Body/Arm`. If nothing below this
   * node fits, it is looked for below the parent, and so on. By default this node.
   */
  readonly node?: string;
  /** Such as `position`, `rotation` or `sprite.tint`, as scripts write it after the node. */
  readonly property: string;
  /** In the order of their times. */
  readonly keys: readonly TimelineKey[];
}

/** Something that happens at a moment of an animation. */
export interface TimelineEvent {
  /** Seconds from the start. */
  readonly time: number;
  /** Plays this sound. */
  readonly play?: string;
  /** Calls the method of this name on the node's script. */
  readonly call?: string;
  /** Tells the listeners of `onEvent`. */
  readonly event?: string;
}

export interface TimelineAnimation {
  readonly tracks: readonly TimelineTrack[];
  /** Seconds. By default the time of the last key or event. */
  readonly duration?: number;
  /** `pingPong` goes forth and back. Default false. */
  readonly loop?: boolean | 'pingPong';
  readonly events?: readonly TimelineEvent[];
}

/** What the keys of a track hold, which decides what is between them. */
export type TrackKind = 'number' | 'pair' | 'color' | 'step';

const HEX = /^#[0-9a-f]{6}$/i;

/** Whether a property with this name is a color, also when its value is given as a number. */
export function isColorName(name: string): boolean {
  return name === 'tint' || name === 'color' || name.endsWith('Color');
}

export const lastName = (property: string): string => property.slice(property.lastIndexOf('.') + 1);

export function kindOfTrack({ property, keys }: Pick<TimelineTrack, 'property' | 'keys'>): TrackKind {
  const every = (test: (value: TimelineValue) => boolean): boolean => keys.every(({ value }) => test(value));
  if (every((value) => typeof value === 'number')) return isColorName(lastName(property)) ? 'color' : 'number';
  if (every((value) => typeof value === 'object')) return 'pair';
  return every((value) => typeof value === 'string' && HEX.test(value)) ? 'color' : 'step';
}

const checkValue: Check = (value, at) => {
  if (typeof value === 'number') number(value, at);
  else if (Array.isArray(value)) pair(number)(value, at);
  else if (typeof value !== 'boolean' && typeof value !== 'string') {
    at.fail('must be a number, a list of 2 numbers, a color, a text, true or false');
  }
};

const checkProperty: Check = (value, at) => {
  text(value, at);
  if (!/^[\p{L}_$][\p{L}\d_$]*(\.[\p{L}_$][\p{L}\d_$]*)*$/u.test(value as string)) {
    at.fail('must be the name of a property such as "position" or "sprite.tint"');
  }
};

const checkTrack: Check = (value, at) => {
  object<TimelineTrack>({
    node: optional(text),
    property: checkProperty,
    keys: arrayOf(
      object<TimelineKey>({
        time: notNegative,
        value: checkValue,
        ease: optional(oneOf(...Object.keys(Easing), 'hold')),
      }),
      1,
    ),
  })(value, at);
  const { keys } = value as TimelineTrack;
  const typeOf = (each: TimelineValue): string => (typeof each === 'object' ? 'pair' : typeof each);
  for (let i = 1; i < keys.length; i++) {
    const place = at.key('keys').index(i);
    if (keys[i]!.time <= keys[i - 1]!.time) place.key('time').fail('must be later than that of the key before');
    if (typeOf(keys[i]!.value) !== typeOf(keys[0]!.value)) {
      place.key('value').fail('must be of the same kind as that of the first key');
    }
  }
};

export const checkTimelineAnimation: Check = (value, at: Place) => {
  object<TimelineAnimation>({
    tracks: arrayOf(checkTrack),
    duration: optional(notNegative),
    loop: optional((loop, place) => {
      if (loop !== 'pingPong') boolean(loop, place);
    }),
    events: optional(
      arrayOf(
        object<TimelineEvent>({ time: notNegative, play: optional(text), call: optional(text), event: optional(text) }),
      ),
    ),
  })(value, at);
  const seen = new Set<string>();
  (value as TimelineAnimation).tracks.forEach(({ node, property }, index) => {
    const name = trackName(node, property);
    if (seen.has(name)) at.key('tracks').index(index).fail(`changes ${name}, which another track does already`);
    seen.add(name);
  });
};

export const checkTimelineAnimations = record(checkTimelineAnimation);

export function trackName(node: string | undefined, property: string): string {
  return node === undefined ? property : `${node}: ${property}`;
}

/** Seconds that an animation takes. */
export function durationOf({ duration, tracks, events = [] }: TimelineAnimation): number {
  if (duration !== undefined) return duration;
  const last = Math.max(0, ...events.map(({ time }) => time));
  return tracks.reduce((longest, { keys }) => Math.max(longest, keys.at(-1)!.time), last);
}

const mixNumbers = (a: number, b: number, t: number): number => a + (b - a) * t;

const toColor = (value: TimelineValue): number => (typeof value === 'number' ? value : Color.parse(value as string));

/**
 * What a track says at a time. Colors are numbers here, however the keys have them. Before the first
 * key it is what that one says, and after the last key what the last one says.
 */
export function valueAt(track: Pick<TimelineTrack, 'keys'>, kind: TrackKind, time: number): TimelineValue {
  const { keys } = track;
  let index = 0;
  while (index < keys.length - 1 && keys[index + 1]!.time <= time) index++;
  const { time: from, value, ease = 'linear' } = keys[index]!;
  const next = keys[index + 1];
  const moves = next !== undefined && time > from && ease !== 'hold' && kind !== 'step';
  if (!moves) return kind === 'color' ? toColor(value) : value;
  return mixValues(kind, value, next.value, Easing[ease]((time - from) / (next.time - from)));
}

/** What is between two values of a track. `part` is 0 at the first one and 1 at the second. */
export function mixValues(kind: TrackKind, value: TimelineValue, next: TimelineValue, part: number): TimelineValue {
  if (kind === 'step') return next;
  if (kind === 'color') return Color.mix(toColor(value), toColor(next), part);
  if (kind === 'number') return mixNumbers(value as number, next as number, part);
  const [x, y] = value as readonly [number, number];
  const [nextX, nextY] = next as readonly [number, number];
  return [mixNumbers(x, nextX, part), mixNumbers(y, nextY, part)];
}
