import type { AspectRules, FittedPicture } from './aspect.ts';
import type { Page } from './display.ts';
import type { InputState } from './input/input.ts';

export interface ScreenOptions {
  readonly canvas: HTMLCanvasElement;
  /** The size of the game's picture as it is now. It changes with what `follow` tells. */
  readonly picture: FittedPicture;
  readonly rules: AspectRules;
  /** Gets what the player does. */
  readonly input: InputState;
  /** With `focus`, keys count only while the canvas has it. */
  readonly keys: 'page' | 'focus';
}

/** Where a game is shown and played: a canvas on a page, or the window of a native game. */
export interface GameScreen {
  readonly page: Page;
  /** Reads what has no events, before each frame. */
  poll(): void;
  /** Tells how many physical pixels the picture has and what size that is for the game, now and whenever it changes. */
  follow(resize: (width: number, height: number, picture: FittedPicture) => void): void;
  /** Stops listening. The page can still be asked until its own `disconnect`. */
  disconnect(): void;
}

export type ConnectScreen = (options: ScreenOptions) => GameScreen;
