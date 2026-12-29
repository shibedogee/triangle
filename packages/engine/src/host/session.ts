import type { Game } from '../runtime/game.ts';
import type { GameOptions } from '../runtime/launch.ts';
import { errorOf, type HostChannel, type HostMessage } from './channel.ts';

/** Goes up when an older program could not talk to a newer game any more. */
export const PROTOCOL = 1;

/** How the program wants the game to begin. */
export type HostedStart = Pick<GameOptions, 'state' | 'renderer' | 'paused'>;

type HostedGame = Pick<Game, 'name' | 'version' | 'backend' | 'state' | 'pause' | 'resume' | 'restart' | 'destroy' | 'send'>;

export interface HostedScreen {
  /** The size of the game in the page, in CSS pixels. 0 and 0 fill the page. */
  resize(width: number, height: number): void;
}

const RENDERERS = ['auto', 'webgpu', 'webgl2'];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Lets a program control the game of a page, and hear what it does. */
export class HostSession {
  readonly #channel: HostChannel;
  readonly #screen: HostedScreen;
  readonly #start: Promise<HostedStart>;
  #begin!: (start: HostedStart) => void;
  #refuse!: (error: unknown) => void;
  #game: HostedGame | null = null;
  /** What came before there was a game. */
  #waiting: HostMessage[] = [];

  constructor(channel: HostChannel, screen: HostedScreen) {
    this.#channel = channel;
    this.#screen = screen;
    this.#start = new Promise((resolve, reject) => {
      this.#begin = resolve;
      this.#refuse = reject;
    });
    // Nobody may be waiting yet.
    this.#start.catch(() => {});
    channel.onMessage = (message) => this.#receive(message);
  }

  /** Says that the page is there, and waits until the program sends `load`. */
  begin(): Promise<HostedStart> {
    this.#channel.post({ type: 'ready', data: { protocol: PROTOCOL } });
    return this.#start;
  }

  /** For `startGame`. */
  readonly listeners = {
    onMessage: (name: string, data: unknown): void => this.#channel.post({ type: 'message', name, data }),
    onProgress: (done: number): void => this.#channel.post({ type: 'progress', data: done }),
    onError: (error: Error): void => {
      console.error(error);
      this.#report(error, false);
    },
  };

  /** The game is there. From now on the program controls it. */
  attach(game: HostedGame): void {
    this.#game = game;
    this.#channel.post({ type: 'loaded', name: game.name, data: { version: game.version, renderer: game.backend } });
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const message of waiting) this.#receive(message);
  }

  /** There will be no game. */
  fail(error: unknown): void {
    this.#report(errorOf(error), true);
  }

  #report({ message }: Error, fatal: boolean): void {
    this.#channel.post({ type: 'error', data: { message, fatal } });
  }

  #receive(message: HostMessage): void {
    try {
      if (message.type === 'load') this.#begin(this.#readStart(message.data));
      else if (message.type === 'resize') this.#resize(message.data);
      else if (this.#game === null) this.#waiting.push(message);
      else this.#control(this.#game, message);
    } catch (error) {
      if (message.type === 'load') this.#refuse(error);
      else this.#report(errorOf(error), false);
    }
  }

  #readStart(data: unknown = {}): HostedStart {
    if (!isObject(data)) throw new Error('The host sent "load" without an object');
    const { state, renderer, paused } = data;
    if (state !== undefined && !isObject(state)) throw new Error('The host sent "load" with a state that is no object');
    if (renderer !== undefined && !RENDERERS.includes(renderer as string)) {
      throw new Error(`The host sent "load" with the renderer ${JSON.stringify(renderer)}. It must be auto, webgpu or webgl2`);
    }
    return {
      ...(state !== undefined && { state }),
      ...(renderer !== undefined && { renderer: renderer as NonNullable<HostedStart['renderer']> }),
      ...(paused !== undefined && { paused: paused === true }),
    };
  }

  #resize(data: unknown = { width: 0, height: 0 }): void {
    const { width, height } = isObject(data) ? data : {};
    const isSize = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value < 1e5;
    if (!isSize(width) || !isSize(height)) throw new Error('The host sent "resize" without a width and a height');
    this.#screen.resize(width, height);
  }

  #control(game: HostedGame, { type, name, data }: HostMessage): void {
    switch (type) {
      case 'start':
        return void game.resume();
      case 'pause':
        return void game.pause();
      case 'restart':
        return void game.restart().catch((error: unknown) => this.#report(errorOf(error), false));
      case 'stop':
        return void game.destroy();
      case 'message':
        if (typeof name !== 'string') throw new Error('The host sent a message without a name');
        return void game.send(name, data);
      case 'setState':
        if (!isObject(data)) throw new Error('The host sent "setState" without an object');
        return void Object.assign(game.state, data);
      case 'getState':
        return void this.#channel.post({ type: 'state', data: game.state });
      default:
        throw new Error(`The host sent "${type}", which this game does not know`);
    }
  }
}
