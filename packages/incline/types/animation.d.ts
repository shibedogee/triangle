import type { AssetPath } from './names.js';
import type { Frame } from './graphics.js';
import type { Unsubscribe } from './events.js';

/** Something that happens at a frame of an animation. */
export interface AnimationEvent {
  /** Index into the animation's own frames, starting at 0. */
  readonly frame: number;
  /** Plays this sound. */
  readonly play?: AssetPath;
  /** Calls the method of this name on the node's script. */
  readonly call?: string;
  /** Tells the listeners of `onEvent`. */
  readonly event?: string;
}

/** A row of pictures. */
export interface AnimationDef {
  /** Pictures of the sheet: their numbers, the names of slices, or pixel rectangles. */
  readonly frames: readonly (number | string | Frame)[];
  /** Pictures per second. Default 10. */
  readonly fps?: number;
  /** Seconds for each frame, instead of `fps`. */
  readonly durations?: readonly number[];
  /** `pingPong` goes forth and back. Default true. */
  readonly loop?: boolean | 'pingPong';
  /** What happens along the way. */
  readonly events?: readonly AnimationEvent[];
}

/** What an animator is made from. */
export interface AnimatorDef {
  /** An animation file from the asset editor. By default the one of the sprite's image. */
  readonly source?: AssetPath;
  /** Animations beside those of the file. */
  readonly animations?: Readonly<Record<string, AnimationDef>>;
  /** The animation to start with. */
  readonly autoplay?: string;
}

/** How to play an animation. */
export interface PlayAnimationOptions {
  /** Starts from the beginning even if it is playing already. Default false. */
  readonly restart?: boolean;
  /** 2 is twice as fast, and -1 goes backwards. Default 1. */
  readonly speed?: number;
  /** The frame to begin with. Default 0. */
  readonly from?: number;
  /** Plays this one after it. */
  readonly next?: string;
}

/** Plays the animations of the node's sprite. */
export interface Animator {
  /**
   * Plays an animation. Does nothing if it is playing already, so it can be called in every
   * frame. The promise is done when it ends, and also when another one takes its place.
   */
  play(name: string, options?: PlayAnimationOptions): Promise<void>;
  /** Stops at the present frame. */
  pause(): void;
  /** Goes on after `pause`. */
  resume(): void;
  /** Ends the animation and shows its first frame. */
  stop(): void;
  /** Whether something is playing. */
  readonly playing: boolean;
  /** The name of the animation that is playing or played last, or null. */
  readonly current: string | null;
  /** Which of its frames is shown. */
  frame: number;
  /** For all animations of this node. 2 is twice as fast. */
  speed: number;
  /** The names of all animations. */
  readonly names: readonly string[];
  /** Adds an animation, or replaces the one with that name. */
  define(name: string, def: AnimationDef): void;
  /** Called when an animation comes to its end. One that loops never does. */
  onFinish(listener: (name: string) => void): Unsubscribe;
  /** Called at the frames that have an `event`. */
  onEvent(listener: (event: string, animation: string) => void): Unsubscribe;
}
