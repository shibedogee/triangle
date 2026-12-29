import type { AssetPath } from './names.js';
import type { EaseName } from './math.js';
import type { Unsubscribe } from './events.js';

/** What a property can be at a key. `#RRGGBB` is a color. */
export type TimelineValue = number | boolean | string | readonly [x: number, y: number];

/** What a property is at one moment. */
export interface TimelineKey {
  /** Seconds from the start. */
  readonly time: number;
  /** Rotations are in radians, and more than a full turn is possible. */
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
  /**
   * Such as `position`, `rotation`, `sprite.tint` or the name of a field of the script, as scripts
   * write it after the node.
   */
  readonly property: string;
  /** In the order of their times. */
  readonly keys: readonly TimelineKey[];
}

/** Something that happens at a moment of an animation. */
export interface TimelineEvent {
  /** Seconds from the start. */
  readonly time: number;
  /** Plays this sound. */
  readonly play?: AssetPath;
  /** Calls the method of this name on the node's script. */
  readonly call?: string;
  /** Tells the listeners of `onEvent`. */
  readonly event?: string;
}

/** Properties that change together. */
export interface TimelineAnimation {
  readonly tracks: readonly TimelineTrack[];
  /** Seconds. By default the time of the last key or event. */
  readonly duration?: number;
  /** `pingPong` goes forth and back. Default false. */
  readonly loop?: boolean | 'pingPong';
  /** What happens along the way. */
  readonly events?: readonly TimelineEvent[];
}

/** What a timeline is made from. */
export interface TimelineDef {
  readonly animations?: Readonly<Record<string, TimelineAnimation>>;
  /** The animation to start with. */
  readonly autoplay?: string;
  /** Seconds in which one animation goes over to the next, unless `play` says otherwise. Default 0. */
  readonly fade?: number;
}

/** How to play an animation of a timeline. */
export interface PlayTimelineOptions {
  /** Starts from the beginning even if it is playing already. Default false. */
  readonly restart?: boolean;
  /** 2 is twice as fast, and -1 goes backwards. Default 1. */
  readonly speed?: number;
  /** The second to begin with. Default the start, or the end if it goes backwards. */
  readonly from?: number;
  /** Plays this one after it, with the same fade. */
  readonly next?: string;
  /**
   * Seconds in which it goes over from how things are now, while it plays already. What only the
   * animations before it have changed goes back to how it was before them. Default the `fade` of the
   * timeline.
   */
  readonly fade?: number;
}

/**
 * Plays animations that change properties of this node and of others over time, such as a door that
 * opens. The pictures of a sprite are for the `Animator`.
 *
 * Where it changes the place of a body that isn't static, the body is moved by its velocity, so it
 * pushes what is in its way and carries what stands on it. One whose `enabled` is false is only put
 * there.
 */
export interface Timeline {
  /**
   * Puts everything where the animation starts, and goes on from there. Does nothing if it is
   * playing already, so it can be called in every frame. The promise is done when it ends, and also
   * when another one takes its place. What an animation has changed stays that way after it, unless
   * the next one has a `fade`.
   */
  play(name: string, options?: PlayTimelineOptions): Promise<void>;
  /** Stops where it is. */
  pause(): void;
  /** Goes on after `pause`. */
  resume(): void;
  /** Ends the animation and puts everything back to where it starts. */
  stop(): void;
  /** Whether something is playing. */
  readonly playing: boolean;
  /** The name of the animation that is playing or played last, or null. */
  readonly current: string | null;
  /** Seconds from the start of the animation. Setting it puts everything there at once. */
  time: number;
  /** Seconds that the animation takes that is playing or played last. */
  readonly duration: number;
  /** For all animations of this node. 2 is twice as fast. */
  speed: number;
  /** Seconds in which one animation goes over to the next, unless `play` says otherwise. */
  fade: number;
  /** The names of all animations. */
  readonly names: readonly string[];
  /** Adds an animation, or replaces the one with that name. */
  define(name: string, animation: TimelineAnimation): void;
  /** Called when an animation comes to its end. One that loops never does. */
  onFinish(listener: (name: string) => void): Unsubscribe;
  /** Called at the times that have an `event`. */
  onEvent(listener: (event: string, animation: string) => void): Unsubscribe;
}
