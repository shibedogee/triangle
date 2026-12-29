import { current } from './running.ts';
import { Signal, type Unsubscribe } from './signal.ts';

/** The events that a project sends through `Events`, with the types of their values. */
export interface GameEvents {}

/** The events of one game, by name. */
export class EventHub {
  readonly #signals = new Map<string, Signal<unknown>>();

  signal(name: string): Signal<unknown> {
    let signal = this.#signals.get(name);
    if (signal === undefined) {
      signal = new Signal();
      this.#signals.set(name, signal);
    }
    return signal;
  }

  emit(name: string, value: unknown): void {
    this.#signals.get(name)?.emit(value);
  }

  clear(): void {
    for (const signal of this.#signals.values()) signal.clear();
    this.#signals.clear();
  }
}

interface EventsApi {
  on<K extends keyof GameEvents>(name: K, listener: (value: GameEvents[K]) => void): Unsubscribe;
  on(name: string, listener: (value: any) => void): Unsubscribe;
  once<K extends keyof GameEvents>(name: K, listener: (value: GameEvents[K]) => void): Unsubscribe;
  once(name: string, listener: (value: any) => void): Unsubscribe;
  emit<K extends keyof GameEvents>(name: K, value: GameEvents[K]): void;
  emit(name: string, value?: unknown): void;
}

/** Events for the whole game, by name, for scripts that don't know each other. */
export const Events: EventsApi = Object.freeze({
  on: (name: string, listener: (value: any) => void) => current('Events').events.signal(name).on(listener),
  once: (name: string, listener: (value: any) => void) => current('Events').events.signal(name).once(listener),
  emit: (name: string, value?: unknown) => current('Events').events.emit(name, value),
});
