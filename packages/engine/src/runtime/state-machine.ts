import { NameError } from '../errors.ts';
import { Signal } from './signal.ts';

/** What to do in one state of a `StateMachine`. All of it can be left out. */
export interface StateDef {
  readonly enter?: (from: string | null) => void;
  readonly update?: (dt: number) => void;
  readonly exit?: (to: string) => void;
}

/** Keeps track of what something is doing, such as an enemy that patrols, chases and attacks. */
export class StateMachine<State extends string> {
  readonly #states: Readonly<Record<State, StateDef>>;
  readonly #changed = new Signal<{ to: State; from: State }>();
  #current: State;
  #time = 0;
  #started = false;

  /** The first state begins with the first `update` or `go`. */
  constructor(states: Readonly<Record<State, StateDef>>, first: State) {
    this.#states = states;
    this.#current = first;
    this.#find(first);
  }

  get current(): State {
    return this.#current;
  }

  /** Seconds since the state began. */
  get time(): number {
    return this.#time;
  }

  /** Goes to another state. Does nothing if it is in that state already. */
  go(state: State): void {
    const next = this.#find(state);
    this.#start();
    const from = this.#current;
    if (state === from) return;
    this.#find(from).exit?.(state);
    this.#current = state;
    this.#time = 0;
    next.enter?.(from);
    this.#changed.emit({ to: state, from });
  }

  /** Runs the present state. */
  update(dt: number): void {
    this.#start();
    this.#time += dt;
    this.#find(this.#current).update?.(dt);
  }

  /** Called after each change of state. */
  onChange(listener: (state: State, from: State) => void): () => void {
    return this.#changed.on(({ to, from }) => listener(to, from));
  }

  #start(): void {
    if (this.#started) return;
    this.#started = true;
    this.#find(this.#current).enter?.(null);
  }

  #find(state: State): StateDef {
    if (Object.hasOwn(this.#states, state)) return this.#states[state];
    throw new NameError(`There is no state "${state}". The states are: ${Object.keys(this.#states).join(', ')}`, 'state', state, Object.keys(this.#states));
  }
}
