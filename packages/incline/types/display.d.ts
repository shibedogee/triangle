import type { Edges } from './graphics.js';
import type { Unsubscribe } from './events.js';

/** The game's picture on the page. */
export declare const Display: {
  /**
   * Width of the picture in pixels of the game's resolution. With the aspect "Forced" in the project
   * settings it is always that of the resolution. With "Adaptive" it depends on the player's screen,
   * can be a fraction, and changes when the window does.
   */
  readonly width: number;
  /** Height of the picture in pixels of the game's resolution. It changes as `width` does. */
  readonly height: number;
  /** Pixels at each side that a notch or a rounded corner can cover. */
  readonly safeArea: Edges;
  /** Called when `width`, `height` or `safeArea` change, such as when a phone is turned. */
  onResize(listener: () => void): Unsubscribe;
  /** Whether the game fills the whole screen. */
  readonly fullscreen: boolean;
  /**
   * Fills the whole screen, or ends that. Browsers allow it only from a click or key press.
   * The promise gives whether it worked.
   */
  setFullscreen(on: boolean): Promise<boolean>;
  /** Which way a phone is held. */
  readonly orientation: 'landscape' | 'portrait';
  /** False while the player looks at another tab. The game is paused then unless set otherwise. */
  readonly visible: boolean;
  /** Called when the player leaves the tab or comes back. */
  onVisibleChange(listener: (visible: boolean) => void): Unsubscribe;
};

/** A file that the player has chosen. */
export interface PlayerFile {
  /** Its name with the ending, such as `level.csv`. */
  readonly name: string;
  /** What is in it. */
  readonly bytes: Uint8Array;
  /** What is in it, as text. */
  text(): string;
}

/** The player's browser and device. */
export declare const Device: {
  /** Whether it has a touch screen. */
  readonly touch: boolean;
  /** The languages the player prefers, such as `en-US`, the best one first. */
  readonly languages: readonly string[];
  /** Whether the player asked for less movement. Leave out shaking and flashing then. */
  readonly reducedMotion: boolean;
  /** Whether it is connected to the internet. */
  readonly online: boolean;
  /** Vibrates a phone, if it can. */
  vibrate(seconds: number): void;
  /** Opens a page in a new tab. Browsers allow it only from a click or key press. */
  openUrl(url: string): void;
  /** Puts text on the clipboard. The promise gives whether it worked. */
  copyText(text: string): Promise<boolean>;
  /**
   * Lets the player choose a file on their computer, and gives it, or null if they choose none. `endings` are those that it
   * may have, such as `['.csv', '.txt']`. Browsers allow it only from a click or key press.
   */
  openFile(endings?: readonly string[]): Promise<PlayerFile | null>;
  /**
   * Gives the player a file. Native games ask where to put it, and browsers put it with the downloads. The promise gives
   * whether it was saved, as far as the game can know.
   */
  saveFile(name: string, data: string | Uint8Array): Promise<boolean>;
};
