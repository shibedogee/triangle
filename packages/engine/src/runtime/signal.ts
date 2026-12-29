import type { NodeState } from './node-state.ts';
import { activeNode, callScript } from './running.ts';

/** Stops a listener. Calling it twice is fine. */
export type Unsubscribe = () => void;

interface Entry<T> {
  readonly listener: (value: T) => void;
  readonly once: boolean;
  /** The node that listens, for error messages. */
  readonly owner: NodeState | null;
  removed: boolean;
}

/**
 * An event that a script offers to others:
 *
 *     readonly died = new Signal<number>();
 */
export class Signal<T = void> {
  /** Replaced and never changed, so listeners can come and go while they are called. */
  #entries: readonly Entry<T>[] = [];

  /** Calls the listener each time, in the order in which listeners were added. */
  on(listener: (value: T) => void): Unsubscribe {
    return this.#add(listener, false);
  }

  /** Calls the listener the next time only. */
  once(listener: (value: T) => void): Unsubscribe {
    return this.#add(listener, true);
  }

  /** Waits for the next time. */
  next(): Promise<T> {
    return new Promise((resolve) => {
      this.once(resolve);
    });
  }

  /** Tells all listeners. One that throws is reported, and the others still hear of it. */
  emit(value: T): void {
    for (const entry of this.#entries) {
      if (entry.removed) continue;
      if (entry.once) this.#remove(entry);
      callScript(entry.owner, 'a listener', () => entry.listener(value));
    }
  }

  /** Whether anybody listens. */
  get used(): boolean {
    return this.#entries.length > 0;
  }

  /** Removes all listeners. */
  clear(): void {
    for (const entry of this.#entries) entry.removed = true;
    this.#entries = [];
  }

  #add(listener: (value: T) => void, once: boolean): Unsubscribe {
    if (typeof listener !== 'function') throw new TypeError('A listener must be a function');
    const entry: Entry<T> = { listener, once, owner: activeNode(), removed: false };
    this.#entries = [...this.#entries, entry];
    return () => this.#remove(entry);
  }

  #remove(entry: Entry<T>): void {
    if (entry.removed) return;
    entry.removed = true;
    this.#entries = this.#entries.filter((other) => other !== entry);
  }
}
