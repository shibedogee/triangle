import type { InputAction } from './files/project-file.ts';

/** What the game reads of a gamepad. The browser's `Gamepad` fits. */
export interface GamepadState {
  /** Only `standard` pads are used, because the others number their buttons as they like. */
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean }[];
}

/** Sticks rarely rest at exactly 0, so this much is ignored, and the rest is stretched to 0..1. */
const DEAD_ZONE = 0.15;

const GAMEPAD = 'gamepad';
const VIRTUAL = 'virtual';

function withoutDeadZone(value: number): number {
  const size = Math.min(Math.abs(value), 1);
  return size <= DEAD_ZONE ? 0 : (Math.sign(value) * (size - DEAD_ZONE)) / (1 - DEAD_ZONE);
}

/**
 * Something that is down while any of its sources (keys, a gamepad, the page) is. Presses and
 * releases are kept until a frame, and also until a physics step, has had the chance to see them.
 */
class Button {
  readonly #sources = new Set<string>();
  readonly #waiting = { pressed: false, released: false };
  readonly #frame = { pressed: false, released: false };
  readonly #step = { pressed: false, released: false };

  hold(source: string, on: boolean): void {
    if (on === this.#sources.has(source)) return;
    if (on) {
      if (this.#sources.size === 0) this.#waiting.pressed = true;
      this.#sources.add(source);
    } else {
      this.#sources.delete(source);
      if (this.#sources.size === 0) this.#waiting.released = true;
    }
  }

  releaseAll(): void {
    if (this.#sources.size > 0) this.#waiting.released = true;
    this.#sources.clear();
  }

  beginFrame(): void {
    const { pressed, released } = this.#waiting;
    this.#frame.pressed = pressed;
    this.#frame.released = released;
    this.#step.pressed ||= pressed;
    this.#step.released ||= released;
    this.#waiting.pressed = false;
    this.#waiting.released = false;
  }

  endStep(): void {
    this.#step.pressed = false;
    this.#step.released = false;
  }

  forgetChanges(): void {
    this.beginFrame();
    this.#frame.pressed = false;
    this.#frame.released = false;
    this.endStep();
  }

  pressed(inStep: boolean): boolean {
    return inStep ? this.#step.pressed : this.#frame.pressed;
  }

  released(inStep: boolean): boolean {
    return inStep ? this.#step.released : this.#frame.released;
  }

  /** Also true if it was let go before anyone could see it down. */
  down(inStep: boolean): boolean {
    return this.#sources.size > 0 || this.pressed(inStep);
  }
}

interface ButtonAction {
  readonly kind: 'button';
  readonly button: Button;
  readonly gamepadButtons: readonly number[];
}

interface AxisAction {
  readonly kind: 'axis';
  readonly negative: Button;
  readonly positive: Button;
  readonly gamepadAxis: number | null;
  /** Values that are not on or off: a stick and what the page sets. */
  stick: number;
  virtual: number;
}

type Action = ButtonAction | AxisAction;

function buttonsOf(action: Action): readonly Button[] {
  return action.kind === 'button' ? [action.button] : [action.negative, action.positive];
}

/**
 * The state of all input actions of one game.
 *
 * A press is seen by one frame and, separately, by one physics step. Frames without a step keep it
 * for the next step, and in a frame with several steps only the first one sees it. So a jump in
 * `onFixedUpdate` happens once, whatever the frame rate is.
 */
export class InputState {
  readonly #actions = new Map<string, Action>();
  readonly #keys = new Map<string, Button[]>();
  readonly #buttons: readonly Button[];
  readonly #usesGamepad: boolean;
  #inStep = false;

  constructor(actions: Readonly<Record<string, InputAction>>) {
    for (const [name, definition] of Object.entries(actions)) {
      if (definition.kind === 'button') {
        const button = new Button();
        this.#bindKeys(definition.keys, button);
        const gamepadButtons = definition.gamepadButtons ?? [];
        this.#actions.set(name, { kind: 'button', button, gamepadButtons });
      } else {
        const negative = new Button();
        const positive = new Button();
        this.#bindKeys(definition.negative, negative);
        this.#bindKeys(definition.positive, positive);
        const gamepadAxis = definition.gamepadAxis ?? null;
        this.#actions.set(name, {
          kind: 'axis',
          negative,
          positive,
          gamepadAxis,
          stick: 0,
          virtual: 0,
        });
      }
    }
    const all = [...this.#actions.values()];
    this.#buttons = all.flatMap(buttonsOf);
    this.#usesGamepad = all.some((action) =>
      action.kind === 'button' ? action.gamepadButtons.length > 0 : action.gamepadAxis !== null,
    );
  }

  #bindKeys(keys: readonly string[] | undefined, button: Button): void {
    for (const key of keys ?? []) {
      const bound = this.#keys.get(key);
      if (bound === undefined) this.#keys.set(key, [button]);
      else bound.push(button);
    }
  }

  get usesGamepad(): boolean {
    return this.#usesGamepad;
  }

  /** Whether an action uses the key. `code` is `KeyboardEvent.code`. */
  isBound(code: string): boolean {
    return this.#keys.has(code);
  }

  setKey(code: string, down: boolean): void {
    for (const button of this.#keys.get(code) ?? []) button.hold(code, down);
  }

  setGamepads(pads: readonly (GamepadState | null)[]): void {
    const used = pads.filter((pad) => pad !== null && pad.mapping === 'standard');
    for (const action of this.#actions.values()) {
      if (action.kind === 'button') {
        const { button, gamepadButtons } = action;
        button.hold(
          GAMEPAD,
          gamepadButtons.some((index) => used.some((pad) => pad?.buttons[index]?.pressed)),
        );
      } else if (action.gamepadAxis !== null) {
        action.stick = 0;
        for (const pad of used) {
          const value = withoutDeadZone(pad?.axes[action.gamepadAxis] ?? 0);
          if (Math.abs(value) > Math.abs(action.stick)) action.stick = value;
        }
      }
    }
  }

  /**
   * Lets the page drive an action, for example from a button on a touch screen. A button is down
   * while the value isn't 0. An axis takes -1 to 1.
   */
  setVirtual(name: string, value: number): void {
    const action = this.#find(name);
    if (action.kind === 'button') action.button.hold(VIRTUAL, value !== 0);
    else action.virtual = Math.min(Math.max(value, -1), 1);
  }

  /** For when the game loses the focus: it won't hear of keys that are let go from then on. */
  releaseAll(): void {
    for (const button of this.#buttons) button.releaseAll();
    for (const action of this.#actions.values()) {
      if (action.kind !== 'axis') continue;
      action.stick = 0;
      action.virtual = 0;
    }
  }

  beginFrame(): void {
    for (const button of this.#buttons) button.beginFrame();
  }

  /** Everything read until `endStep` is for this physics step. */
  beginStep(): void {
    this.#inStep = true;
  }

  endStep(): void {
    this.#inStep = false;
    for (const button of this.#buttons) button.endStep();
  }

  /** Drops presses and releases that no frame has seen, such as those made during a pause. */
  forgetChanges(): void {
    for (const button of this.#buttons) button.forgetChanges();
  }

  axis(name: string): number {
    const action = this.#find(name);
    if (action.kind !== 'axis') throw wrongKind(name, 'a button', 'down, pressed or released');
    const inStep = this.#inStep;
    const keys = Number(action.positive.down(inStep)) - Number(action.negative.down(inStep));
    let value = keys;
    if (Math.abs(action.stick) > Math.abs(value)) value = action.stick;
    if (Math.abs(action.virtual) > Math.abs(value)) value = action.virtual;
    return value;
  }

  down(name: string): boolean {
    return this.#button(name).down(this.#inStep);
  }

  pressed(name: string): boolean {
    return this.#button(name).pressed(this.#inStep);
  }

  released(name: string): boolean {
    return this.#button(name).released(this.#inStep);
  }

  #button(name: string): Button {
    const action = this.#find(name);
    if (action.kind !== 'button') throw wrongKind(name, 'an axis', 'axis');
    return action.button;
  }

  #find(name: string): Action {
    const action = this.#actions.get(name);
    if (action !== undefined) return action;
    const known = [...this.#actions.keys()].join(', ') || 'none';
    throw new Error(`There is no input action "${name}". The project's actions are: ${known}`);
  }
}

function wrongKind(name: string, kind: string, instead: string): Error {
  return new Error(`The input action "${name}" is ${kind}. Use Input.${instead} for it`);
}

let running: InputState | null = null;

/** Makes `Input` read from this game. With several games on a page, each does it in its turn. */
export function bindInput(state: InputState): void {
  running = state;
}

export function unbindInput(state: InputState): void {
  if (running === state) running = null;
}

function current(): InputState {
  if (running === null) throw new Error('Input can only be used while a game runs');
  return running;
}

/** The player's input, by the names of the actions in the project file. */
export const Input = Object.freeze({
  /** -1 to 1. The keys count as all or nothing, a stick as anything between. */
  axis: (name: string): number => current().axis(name),
  /** True while the button is held. */
  down: (name: string): boolean => current().down(name),
  /**
   * True in the one frame after the button went down. In `onFixedUpdate` and contact listeners it
   * is true in exactly one physics step instead, however many steps a frame has.
   */
  pressed: (name: string): boolean => current().pressed(name),
  /** Like `pressed`, for when the button is let go. */
  released: (name: string): boolean => current().released(name),
});
