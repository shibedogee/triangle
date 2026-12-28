/** Stops a listener. Every `on…(listener)` in this API returns one. Calling it twice is fine. */
export type Unsubscribe = () => void;

/** Something with an end, which a node can take care of with `node.own(…)`. */
export type Owned = Unsubscribe | { stop(): void } | { destroy(): void };

/**
 * An event that a script offers to others:
 *
 *     readonly died = new Signal<number>();
 *     // … this.died.emit(this.score);
 *     // elsewhere: player.died.on((score) => { … });
 */
export declare class Signal<T = void> {
  /** Calls the listener each time, in the order in which listeners were added. */
  on(listener: (value: T) => void): Unsubscribe;
  /** Calls the listener the next time only. */
  once(listener: (value: T) => void): Unsubscribe;
  /** Waits for the next time: `const score = await player.died.next()`. */
  next(): Promise<T>;
  /** Tells all listeners. One that throws is reported, and the others still hear of it. */
  emit(value: T): void;
  /** Removes all listeners. */
  clear(): void;
}

/**
 * The events that a project sends through `Events`, each with the type of its value. A project
 * fills this in as it does `ProjectNames`. Events that aren't listed work too.
 */
export interface GameEvents {}

/**
 * Events for the whole game, by name, for scripts that don't know each other. Listeners stay when
 * the scene changes, so let the node take care of them: `this.own(Events.on('coin', …))`.
 */
export declare const Events: {
  /** Calls the listener each time the event is sent. */
  on<K extends keyof GameEvents>(name: K, listener: (value: GameEvents[K]) => void): Unsubscribe;
  /** Calls the listener each time the event is sent. */
  on(name: string, listener: (value: any) => void): Unsubscribe;
  /** Calls the listener the next time only. */
  once<K extends keyof GameEvents>(name: K, listener: (value: GameEvents[K]) => void): Unsubscribe;
  /** Calls the listener the next time only. */
  once(name: string, listener: (value: any) => void): Unsubscribe;
  /** Sends an event. */
  emit<K extends keyof GameEvents>(name: K, value: GameEvents[K]): void;
  /** Sends an event. */
  emit(name: string, value?: unknown): void;
};
