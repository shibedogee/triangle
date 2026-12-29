import { Button } from './button.ts';

/** What the game reads of a gamepad. The browser's `Gamepad` fits. */
export interface GamepadState {
  readonly id?: string;
  /** Only `standard` pads are used, because the others number their buttons as they like. */
  readonly mapping: string;
  readonly axes: readonly number[];
  /** When something has changed last, as `performance.now()` has it. */
  readonly timestamp?: number;
  readonly buttons: readonly { readonly pressed: boolean; readonly value?: number }[];
  readonly vibrationActuator?: {
    playEffect(
      type: 'dual-rumble',
      options: { readonly duration: number; readonly strongMagnitude: number; readonly weakMagnitude: number },
    ): Promise<unknown>;
  } | null;
}

/** Sticks rarely rest at exactly 0, so this much is ignored, and the rest is stretched to 0..1. */
const DEAD_ZONE = 0.15;
/** Browsers know no longer rumble. */
const LONGEST_RUMBLE = 5;

function withoutDeadZone(value: number): number {
  const size = Math.min(Math.abs(value), 1);
  return size <= DEAD_ZONE ? 0 : (Math.sign(value) * (size - DEAD_ZONE)) / (1 - DEAD_ZONE);
}

/** A gamepad with the standard layout. */
export class Gamepad {
  /** 0 for the first one. */
  readonly index: number;
  readonly #surface: { readonly inStep: boolean };
  readonly #buttons: Button[] = [];
  #state: GamepadState;

  constructor(index: number, state: GamepadState, surface: { readonly inStep: boolean }) {
    this.index = index;
    this.#state = state;
    this.#surface = surface;
  }

  /** The name that the browser gives it. */
  get name(): string {
    return this.#state.id ?? '';
  }

  /** A stick, -1 to 1. 0 and 1 are x and y of the left one, 2 and 3 of the right one. */
  axis(index: number): number {
    return withoutDeadZone(this.#state.axes[index] ?? 0);
  }

  /** How far a button is pressed, 0 to 1. Only the triggers, 6 and 7, know anything between. */
  value(button: number): number {
    const state = this.#state.buttons[button];
    return state === undefined ? 0 : (state.value ?? Number(state.pressed));
  }

  /** Whether a button is held. */
  down(button: number): boolean {
    return this.#buttons[button]?.down(this.#surface.inStep) ?? false;
  }

  /** True in the frame in which the button went down. */
  pressed(button: number): boolean {
    return this.#buttons[button]?.pressed(this.#surface.inStep) ?? false;
  }

  /** Shakes it, if it can. Both strengths are 0 to 1. */
  rumble(seconds: number, strong = 1, weak = strong): void {
    const size = (value: number): number => Math.min(Math.max(value, 0), 1);
    const duration = Math.min(Math.max(seconds, 0), LONGEST_RUMBLE) * 1000;
    // A pad that can't do it, or that is gone, is no reason to stop.
    this.#state.vibrationActuator
      ?.playEffect('dual-rumble', { duration, strongMagnitude: size(strong), weakMagnitude: size(weak) })
      .catch(() => {});
  }

  /** Takes what the browser says now. Returns the buttons that went down since the last time. */
  read(state: GamepadState): number[] {
    this.#state = state;
    return state.buttons.flatMap(({ pressed }, index) => {
      const button = (this.#buttons[index] ??= new Button());
      const isNew = pressed && !button.down(false);
      button.hold('pad', pressed);
      return isNew ? [index] : [];
    });
  }

  /** Whether the player does anything with it. */
  get busy(): boolean {
    return [0, 1, 2, 3].some((axis) => Math.abs(this.axis(axis)) > 0.2);
  }

  releaseAll(): void {
    this.#state = { ...this.#state, id: this.name, mapping: 'standard', axes: [], buttons: [] };
    for (const button of this.#buttons) button.releaseAll();
  }

  beginFrame(seconds: number): void {
    for (const button of this.#buttons) button.beginFrame(seconds);
  }

  endStep(): void {
    for (const button of this.#buttons) button.endStep();
  }

  forgetChanges(): void {
    for (const button of this.#buttons) button.forgetChanges();
  }
}
