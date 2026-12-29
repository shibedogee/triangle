import { EventHub } from './events.ts';
import { current } from './running.ts';
import type { Unsubscribe } from './signal.ts';

/** Told of each message from the scripts, by the page that embeds the game. */
export type MessageListener = (name: string, data: unknown) => void;

/**
 * What a message carries is a copy that went through JSON, so that a game gets the same from a page
 * as from a program in another language.
 */
export function copyOf(data: unknown): unknown {
  const text = JSON.stringify(data) as string | undefined;
  return text === undefined ? null : JSON.parse(text);
}

/** Names also go through programs and lines of text that end at such signs. */
function checkName(name: string): void {
  if (typeof name !== 'string' || name === '' || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new TypeError('A message needs a name, of letters, digits and the like');
  }
}

/** The messages between one game and what embeds it. */
export class HostMessages {
  readonly #listeners = new EventHub();
  readonly #tell: MessageListener | undefined;
  readonly #onError: (error: Error) => void;

  /** `tell` is missing for a game that nothing embeds. */
  constructor(tell: MessageListener | undefined, onError: (error: Error) => void) {
    this.#tell = tell;
    this.#onError = onError;
  }

  get connected(): boolean {
    return this.#tell !== undefined;
  }

  signal(name: string): ReturnType<EventHub['signal']> {
    checkName(name);
    return this.#listeners.signal(name);
  }

  /** From the scripts to the page. */
  send(name: string, data: unknown): void {
    checkName(name);
    const copy = copyOf(data);
    try {
      this.#tell?.(name, copy);
    } catch (error) {
      // The script did nothing wrong.
      this.#onError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  /** From the page to the scripts. */
  receive(name: string, data: unknown): void {
    checkName(name);
    this.#listeners.emit(name, copyOf(data));
  }

  clear(): void {
    this.#listeners.clear();
  }
}

const host = (): HostMessages => current('Host').host;

/** What the game runs in: a page of its own, or a program in any language. Scripts import it as `Host`. */
export const Host = Object.freeze({
  get connected(): boolean {
    return host().connected;
  },
  send: (name: string, data?: unknown): void => host().send(name, data),
  on: (name: string, listener: (data: any) => void): Unsubscribe => host().signal(name).on(listener),
  once: (name: string, listener: (data: any) => void): Unsubscribe => host().signal(name).once(listener),
});
