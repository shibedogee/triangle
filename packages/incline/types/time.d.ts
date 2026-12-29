/** Something that happens later, from `after` or `every`. */
export interface Timer {
  /** Seconds until it happens next. */
  readonly remaining: number;
  /** False once it has happened for the last time or was stopped. */
  readonly active: boolean;
  /** While true, the time that remains stays the same. */
  paused: boolean;
  /** Ends it. */
  stop(): void;
}

/**
 * The game's clock. It stands still while the game is paused and follows `Time.scale`. Nodes have
 * their own `after`, `every`, `wait` and `nextFrame`, which end with the node. Prefer those.
 */
export declare const Time: {
  /** Seconds of play since the game started. */
  readonly now: number;
  /** Seconds since the last frame. Inside a physics step, the length of the step. */
  readonly delta: number;
  /**
   * Seconds on the exact clock of the player's device, on which `Input.events` have their times. It goes on during a
   * frame, a pause and a freeze. It doesn't start at 0, so only the difference of two times means something.
   */
  readonly clock: number;
  /** Seconds between physics steps: always 1/60. */
  readonly step: number;
  /** Counts the frames. */
  readonly frame: number;
  /** Frames per second, averaged over half a second. */
  readonly fps: number;
  /** 1 is normal, 0.5 half as fast. Animations, tweens and physics follow it. Sound doesn't. */
  scale: number;
  /** Stops play for a moment, so that a hit feels heavy. A second one doesn't add to the first. */
  freeze(seconds: number): void;
  /** Calls the function once, after this many seconds. */
  after(seconds: number, callback: () => void): Timer;
  /** Calls the function again and again. The first time is after `seconds`. */
  every(seconds: number, callback: () => void): Timer;
  /** `await Time.wait(2)` goes on after two seconds of play. */
  wait(seconds: number): Promise<void>;
  /** `await Time.nextFrame()` goes on in the next frame. */
  nextFrame(): Promise<void>;
};
