import type { Unsubscribe } from './events.js';

/**
 * What the whole game remembers, such as coins and lives. A project fills this in as it does
 * `ProjectNames`.
 */
export interface GameState {
  /** Values that the project doesn't describe. */
  [key: string]: any;
}

/** The running game. */
export declare const Game: {
  /** The name from the project settings. */
  readonly name: string;
  /** The version from the project settings. */
  readonly version: string;
  /**
   * Values that stay when the scene changes: `Game.state.coins += 1`. They are gone when the page
   * is closed, unless `Save` stores them. A page or program that embeds the game can give the first
   * values, and can read and change all of them.
   */
  readonly state: GameState;
  /** Whether the game is paused. */
  readonly paused: boolean;
  /**
   * Stops time: physics, timers, tweens, animations, and the hooks of all nodes without
   * `runsWhenPaused`. The picture and the music stay.
   */
  pause(): void;
  /** Goes on after a pause. */
  resume(): void;
  /** Puts `state` back to how it began, which is empty, and loads the start scene again. */
  restart(): Promise<void>;
  /** Called when the game is paused or goes on. */
  onPauseChange(listener: (paused: boolean) => void): Unsubscribe;
};
