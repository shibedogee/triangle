/** What scripts import, such as `Input`, acts on the game that is running. This is where it finds it. */
import type { AudioSystem } from '../audio/types.ts';
import type { Assets } from './assets.ts';
import type { DebugTools } from './debug.ts';
import type { DisplayState } from './display.ts';
import type { EventHub } from './events.ts';
import type { Project } from './files/project-file.ts';
import type { GraphicsState } from './graphics.ts';
import type { HostMessages } from './host.ts';
import type { InputState } from './input/input.ts';
import type { NodeState } from './node-state.ts';
import type { PlayState } from './play-state.ts';
import type { SceneStack } from './scenes.ts';
import type { HookName, ScriptErrors } from './script-errors.ts';
import type { Storage } from './save.ts';
import type { SongList } from './song.ts';
import type { GameTime } from './time.ts';
import type { TweenList } from './tween.ts';
import type { UiState } from './ui/interface.ts';

/** The parts of a running game that scripts can reach. */
export interface Services {
  readonly project: Project;
  readonly assets: Assets;
  readonly audio: AudioSystem;
  readonly debug: DebugTools;
  readonly display: DisplayState;
  readonly errors: ScriptErrors;
  readonly events: EventHub;
  readonly graphics: GraphicsState;
  readonly host: HostMessages;
  readonly input: InputState;
  readonly play: PlayState;
  readonly scenes: SceneStack;
  readonly songs: SongList;
  readonly storage: Storage;
  readonly time: GameTime;
  readonly tweens: TweenList;
  readonly ui: UiState;
}

let running: Services | null = null;

/** Makes scripts use this game. With several games on a page, each does it in its turn. */
export function bind(services: Services): void {
  running = services;
}

export function unbind(services: Services): void {
  if (running === services) running = null;
}

/**
 * For what scripts import: nothing in it can be replaced, but what has a setter can be set.
 * TypeScript takes everything in the result of `Object.freeze` as read-only.
 */
export function api<T extends object>(parts: T): T {
  Object.freeze(parts);
  return parts;
}

/** `name` is what the script used, for the message. */
export function current(name: string): Services {
  if (running === null) throw new Error(`${name} can only be used while a game runs`);
  return running;
}

/** The node whose hook or listener runs now, so that errors in what it leaves behind name it. */
export function activeNode(): NodeState | null {
  return running?.errors.active ?? null;
}

/** Who has left something behind that is called later, such as a listener or a timer. */
export class Author {
  readonly node: NodeState | null;
  readonly #version: number;

  constructor(node: NodeState | null = activeNode()) {
    this.node = node;
    this.#version = node?.version ?? 0;
  }

  /** True once the script has new code. What the old code has left behind then does nothing more. */
  get outdated(): boolean {
    return this.node !== null && this.node.version !== this.#version;
  }
}

/** Calls something that a script handed over. An error in it is reported and goes no further. */
export function callScript(owner: NodeState | null, what: HookName, call: () => unknown): void {
  if (running === null) {
    try {
      call();
    } catch (error) {
      console.error(error);
    }
    return;
  }
  running.errors.call(owner, what, call);
}
