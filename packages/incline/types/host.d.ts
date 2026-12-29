import type { Unsubscribe } from './events.js';

/**
 * What the game runs in, when something embeds it: a web page, or a program in Go, C, Python or any
 * other language. `docs/embedding.md` describes that side.
 *
 *     Host.send('score', { points: 5 });
 *     this.own(Host.on('difficulty', (level) => { this.speed = level * 2; }));
 *
 * Whatever is sent goes through JSON: numbers, texts, lists and plain objects arrive as they were,
 * dates arrive as texts, and nodes can't be sent.
 */
export declare const Host: {
  /** False for a game that just runs in a page of its own. `send` does nothing then. */
  readonly connected: boolean;
  /** Tells the page or program something. */
  send(name: string, data?: unknown): void;
  /**
   * Calls the listener each time the page or program sends a message with this name. A message that
   * nobody listens to is lost, so listen in `onReady`.
   */
  on(name: string, listener: (data: any) => void): Unsubscribe;
  /** Calls the listener the next time only. */
  once(name: string, listener: (data: any) => void): Unsubscribe;
};
