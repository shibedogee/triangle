import type { Vec2 } from '../math.ts';
import type { NodeState } from './node-state.ts';
import { place, refresh, reshape } from './transform.ts';

/** A point that acts on its node when it is changed. */
export interface LivePoint extends Vec2 {
  set(x: number, y: number): void;
}

export class Position implements LivePoint {
  readonly #state: NodeState;

  constructor(state: NodeState) {
    this.#state = state;
  }

  get x(): number {
    refresh(this.#state);
    return this.#state.x;
  }

  set x(x: number) {
    refresh(this.#state);
    place(this.#state, x, this.#state.y, this.#state.rotation);
  }

  get y(): number {
    refresh(this.#state);
    return this.#state.y;
  }

  set y(y: number) {
    refresh(this.#state);
    place(this.#state, this.#state.x, y, this.#state.rotation);
  }

  set(x: number, y: number): void {
    refresh(this.#state);
    place(this.#state, x, y, this.#state.rotation);
  }
}

export class Scale implements LivePoint {
  readonly #state: NodeState;

  constructor(state: NodeState) {
    this.#state = state;
  }

  get x(): number {
    return this.#state.scaleX;
  }

  set x(x: number) {
    reshape(this.#state, x, this.#state.scaleY, this.#state.skew);
  }

  get y(): number {
    return this.#state.scaleY;
  }

  set y(y: number) {
    reshape(this.#state, this.#state.scaleX, y, this.#state.skew);
  }

  set(x: number, y: number): void {
    reshape(this.#state, x, y, this.#state.skew);
  }
}
