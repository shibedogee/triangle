type Listener<A extends unknown[]> = (...args: A) => void;

interface Entry<A extends unknown[]> {
  readonly listener: Listener<A>;
  removed: boolean;
}

/**
 * The listeners of one body or joint for one kind of event. The list is replaced and never
 * changed, so a loop over it is safe when a listener adds or removes others.
 */
export class Listeners<A extends unknown[]> {
  #entries: readonly Entry<A>[] = [];

  get isEmpty(): boolean {
    return this.#entries.length === 0;
  }

  add(listener: Listener<A>): () => void {
    const entry: Entry<A> = { listener, removed: false };
    this.#entries = [...this.#entries, entry];
    return () => {
      entry.removed = true;
      this.#entries = this.#entries.filter((other) => other !== entry);
    };
  }

  /**
   * Calls them as long as `subject` lives. An error in one of them must not hide the event from
   * the others, so errors go into a list.
   */
  call(subject: { readonly alive: boolean }, errors: unknown[], ...args: A): void {
    for (const entry of this.#entries) {
      if (!subject.alive) break;
      if (entry.removed) continue;
      try {
        entry.listener(...args);
      } catch (error) {
        errors.push(error);
      }
    }
  }
}
