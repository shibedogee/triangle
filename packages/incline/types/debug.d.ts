import type { Color, Point } from './math.js';
import type { Unsubscribe } from './events.js';

/** How to draw a help line. */
export interface DebugStyle {
  /** Default a bright green. */
  readonly color?: Color;
  /** Seconds that it stays. Default 0: one frame. */
  readonly duration?: number;
}

/** What the last frame took. Times are in milliseconds. */
export interface GameStats {
  /** Frames per second, averaged over half a second. */
  readonly fps: number;
  /** All the work of the engine and the scripts, without what the browser and the GPU do. */
  readonly frameMs: number;
  /** Hooks, listeners, and taking nodes to their bodies. */
  readonly scriptsMs: number;
  /** The physics steps. */
  readonly physicsMs: number;
  /** Getting the picture ready. */
  readonly renderMs: number;
  /** Telling the browser what to play, and from where. */
  readonly audioMs: number;
  /** How often the GPU was told to draw. Fewer is faster. */
  readonly drawCalls: number;
  /** Sprites in view. */
  readonly sprites: number;
  /** Bodies in the physics world. */
  readonly bodies: number;
  /** Pairs of shapes that touch each other. */
  readonly contacts: number;
  /** Clips that play, those of songs too. */
  readonly voices: number;
}

/**
 * Helps to find out what a game does. In a release export these calls do nothing, except `error`.
 * `console.log` works too, and stays in a release export.
 */
export declare const Debug: {
  /** False in a release export. */
  readonly enabled: boolean;
  /** Writes to the console of the editor, with the script and line that called it. */
  log(...values: unknown[]): void;
  /** Writes a warning. */
  warn(...values: unknown[]): void;
  /** Writes an error. The game goes on. */
  error(...values: unknown[]): void;
  /** Throws an error with this message unless the condition is true. */
  assert(condition: unknown, message: string): asserts condition;
  /** Shows a value in the Watch panel while the game plays. */
  watch(label: string, read: () => unknown): Unsubscribe;
  /** Draws a line in the world. */
  line(from: Point, to: Point, style?: DebugStyle): void;
  /** Draws a circle in the world. */
  circle(center: Point, radius: number, style?: DebugStyle): void;
  /** Draws a rectangle in the world. `center` is its middle. */
  box(center: Point, width: number, height: number, style?: DebugStyle): void;
  /** Writes text in the world. */
  text(at: Point, text: string, style?: DebugStyle): void;
  /** Shows the shapes of all bodies. */
  showColliders: boolean;
  /** Shows navigation meshes, and the ways that characters with an `agent` are going. */
  showNavigation: boolean;
  /** What the last frame took. */
  readonly stats: GameStats;
  /** Runs a function and shows its time in the Profiler under this name. */
  measure<T>(label: string, run: () => T): T;
};
