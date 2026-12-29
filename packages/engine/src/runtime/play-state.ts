import { current } from './running.ts';
import { Signal, type Unsubscribe } from './signal.ts';

/** What the whole game remembers, such as coins and lives. A project fills this in. */
export interface GameState {
  [key: string]: any;
}

/** Whether a game is paused, and what it remembers from scene to scene. */
export class PlayState {
  readonly name: string;
  readonly version: string;
  readonly values: GameState = {};
  readonly changed = new Signal<boolean>();
  #paused = false;

  constructor(name: string, version: string) {
    this.name = name;
    this.version = version;
  }

  get paused(): boolean {
    return this.#paused;
  }

  set paused(paused: boolean) {
    if (paused === this.#paused) return;
    this.#paused = paused;
    this.changed.emit(paused);
  }

  /** For a game that starts over. */
  reset(): void {
    for (const key of Object.keys(this.values)) delete this.values[key];
    this.#paused = false;
  }
}

const play = (): PlayState => current('Game').play;

/** The running game. Scripts import it as `Game`. */
export const GameControl = Object.freeze({
  get name(): string {
    return play().name;
  },
  get version(): string {
    return play().version;
  },
  /** Values that stay when the scene changes: `Game.state.coins += 1`. */
  get state(): GameState {
    return play().values;
  },
  get paused(): boolean {
    return play().paused;
  },
  /**
   * Stops time: physics, timers, tweens, animations, and the hooks of all nodes without
   * `runsWhenPaused`. The picture and the music stay.
   */
  pause(): void {
    play().paused = true;
  },
  resume(): void {
    play().paused = false;
  },
  /** Empties `state` and loads the start scene again. */
  restart: (): Promise<void> => current('Game').scenes.restart(),
  onPauseChange: (listener: (paused: boolean) => void): Unsubscribe => play().changed.on(listener),
});
