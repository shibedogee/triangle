import type { ContactListener } from './types.ts';

interface Entry<T> {
  readonly listener: ContactListener<T>;
  removed: boolean;
}

/**
 * The listeners of one body for one kind of event. `entries` is replaced and never changed, so
 * a loop over it is safe when a listener adds or removes others.
 */
export class ContactListeners<T> {
  entries: readonly Entry<T>[] = [];

  add(listener: ContactListener<T>): () => void {
    const entry: Entry<T> = { listener, removed: false };
    this.entries = [...this.entries, entry];
    return () => {
      entry.removed = true;
      this.entries = this.entries.filter((other) => other !== entry);
    };
  }
}
