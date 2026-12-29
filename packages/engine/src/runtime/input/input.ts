import type { Vec2 } from '../../math.ts';
import { Vec2 as Vec } from '../../math.ts';
import { NameError } from '../../errors.ts';
import { Place } from '../files/check.ts';
import type { InputAction } from '../files/project-file.ts';
import { api, current } from '../running.ts';
import { Signal, type Unsubscribe } from '../signal.ts';
import {
  type AxisBindings,
  type Binding,
  type BindingDef,
  checkAxisBindings,
  checkBindings,
  checkKey,
  nameOf,
  readAxisBindings,
  readBindings,
  sourceOf,
} from './bindings.ts';
import { Button } from './button.ts';
import { Gamepad, type GamepadState } from './gamepad.ts';
import { Pointer, type PointerKind } from './pointer.ts';

const VIRTUAL = 'virtual';

/** What the player used last. The mouse counts as part of the keyboard. */
export type InputDevice = 'keyboard' | 'touch' | 'gamepad';

/** A button that went down or was let go. */
export interface ButtonEvent {
  /** The name of the action. */
  readonly button: string;
  /** True if it went down, false if it was let go. */
  readonly down: boolean;
  /** When that was, in seconds on the clock of `Time.clock`. */
  readonly time: number;
}

interface ButtonAction {
  readonly kind: 'button';
  readonly button: Button;
  bindings: readonly Binding[];
}

interface AxisAction {
  readonly kind: 'axis';
  readonly negative: Button;
  readonly positive: Button;
  bindings: Required<AxisBindings>;
  /** Values that are not on or off: sticks and triggers, and what the page sets. */
  stick: number;
  virtual: number;
}

type Action = ButtonAction | AxisAction;

function buttonsOf(action: Action): readonly Button[] {
  return action.kind === 'button' ? [action.button] : [action.negative, action.positive];
}

/** Where the bindings that the player has changed stay until the next visit. */
export interface BindingStore {
  read(): unknown;
  write(saved: Readonly<Record<string, unknown>> | null): void;
}

/**
 * The state of all input of one game.
 *
 * A press is seen by one frame and, separately, by one physics step. Frames without a step keep it
 * for the next step, and in a frame with several steps only the first one sees it. So a jump in
 * `onFixedUpdate` happens once, whatever the frame rate is.
 */
export class InputState {
  readonly #definitions: Readonly<Record<string, InputAction>>;
  readonly #store: BindingStore | null;
  readonly #actions = new Map<string, Action>();
  /** The names of the actions that the player has changed. */
  readonly #changed = new Set<string>();
  /** The buttons of the actions, by what they are bound to. */
  readonly #bound = new Map<string, Button[]>();
  /** Everything that an action is bound to. */
  readonly #sources = new Set<string>();

  /** The names of the actions that are buttons. */
  readonly #names = new Map<Button, string>();
  /** What happened to them, for the next frame, this frame, and the next step. */
  #events: Readonly<Record<'waiting' | 'frame' | 'step', readonly ButtonEvent[]>> = { waiting: [], frame: [], step: [] };
  /** When the gamepads were read last. */
  #padsReadAt = 0;

  /** All keys that were ever pressed, and those that scripts have asked for by their code. */
  readonly #keys = new Map<string, Button>();
  readonly #asked = new Set<string>();
  readonly #pads = new Map<number, Gamepad>();
  readonly #pointers = new Map<number, Pointer>();
  /** Fingers that were lifted, which one more frame gets to see. */
  readonly #lifted = new Set<number>();
  #pointer: Pointer;
  #wheel = { waiting: 0, frame: 0 };
  #inStep = false;

  #device: InputDevice = 'keyboard';
  #used: InputDevice | null = null;
  readonly deviceChanged = new Signal<InputDevice>();
  /** What waits for the next key or button, and what came. Those keys do nothing else until they are let go. */
  #waiting: ((binding: Binding | null) => void) | null = null;
  #caught: Binding | null | undefined;
  readonly #swallowed = new Set<string>();

  /** The time now, as `performance.now()` and the events of the browser have it. */
  now: () => number = () => performance.now();
  /** Whether scripts want the exact moments of buttons, so that gamepads are read more often. */
  usesEvents = false;
  /** Where a pixel of the picture is in the world. */
  toWorld: (x: number, y: number) => Vec2 = (x, y) => ({ x, y });
  /** Whether something of the user interface is there, which keeps the pointer from the actions. */
  isCovered: (x: number, y: number) => boolean = () => false;
  /** The width of the picture in pixels, for bindings to a half of the screen. */
  width = 1;
  /** Called at once when a button or finger is let go, for what browsers allow only then. */
  onLift: (x: number, y: number) => void = () => {};
  /** Whether scripts use the wheel, so that it doesn't scroll the page. */
  usesWheel = false;
  /** Whether the wheel would scroll a part of the user interface now. */
  scrolls = false;
  /** Keys and the like that the user interface uses. The actions don't get them. */
  claimed: ReadonlySet<string> = new Set();
  /** How the mouse looks: a CSS cursor. */
  cursor = 'default';
  /** What is written on the player's keyboard, where the browser tells. */
  keyNames: ReadonlyMap<string, string> | null = null;

  readonly #surface: { readonly inStep: boolean; readonly toWorld: (x: number, y: number) => Vec2 };

  constructor(actions: Readonly<Record<string, InputAction>>, store: BindingStore | null = null) {
    this.#definitions = actions;
    this.#store = store;
    const input = this;
    this.#surface = {
      get inStep() {
        return input.#inStep;
      },
      toWorld: (x, y) => this.toWorld(x, y),
    };
    this.#pointer = new Pointer(-1, 'mouse', 0, 0, this.#surface);
    for (const [name, definition] of Object.entries(actions)) {
      if (definition.kind === 'button') {
        const button = new Button();
        this.#names.set(button, name);
        this.#actions.set(name, { kind: 'button', button, bindings: [] });
      } else {
        const buttons = { negative: new Button(), positive: new Button() };
        const bindings = { negative: [], positive: [], analog: [] };
        this.#actions.set(name, { kind: 'axis', ...buttons, bindings, stick: 0, virtual: 0 });
      }
      this.#setBindings(name, definition);
    }
    this.#restore();
  }

  // Bindings

  #setBindings(name: string, from: AxisBindings<BindingDef> & { readonly bindings?: readonly BindingDef[] }): void {
    const action = this.#find(name);
    if (action.kind === 'button') action.bindings = readBindings(from.bindings);
    else action.bindings = readAxisBindings(from);
    for (const button of buttonsOf(action)) if (button.releaseAll()) this.#tell(button, false);
  }

  /** Sorts the buttons of all actions by what they are bound to. */
  #connect(): void {
    this.#bound.clear();
    this.#sources.clear();
    const add = (button: Button, bindings: readonly Binding[], isAxis: boolean): void => {
      for (const binding of bindings) {
        this.#sources.add(sourceOf(binding));
        // An axis takes how far a trigger is pressed. See `#readSticks`.
        if (isAxis && 'gamepadButton' in binding) continue;
        const source = sourceOf(binding);
        const bound = this.#bound.get(source);
        if (bound === undefined) this.#bound.set(source, [button]);
        else if (!bound.includes(button)) bound.push(button);
      }
    };
    for (const action of this.#actions.values()) {
      if (action.kind === 'button') {
        add(action.button, action.bindings, false);
      } else {
        add(action.negative, action.bindings.negative, true);
        add(action.positive, action.bindings.positive, true);
        for (const stick of action.bindings.analog) this.#sources.add(sourceOf(stick));
      }
    }
  }

  /** Takes what the player has chosen before, as far as it still fits the game. */
  #restore(): void {
    const saved = this.#store?.read();
    if (typeof saved === 'object' && saved !== null) {
      for (const [name, value] of Object.entries(saved)) {
        const kind = this.#actions.get(name)?.kind;
        if (kind === undefined) continue;
        try {
          (kind === 'button' ? checkBindings : checkAxisBindings)(value, new Place(name));
        } catch {
          continue;
        }
        this.#setBindings(name, kind === 'button' ? { bindings: value } : value);
        this.#changed.add(name);
      }
    }
    this.#connect();
  }

  #save(): void {
    this.#connect();
    const changed = [...this.#changed].map((name) => [name, this.#find(name).bindings] as const);
    this.#store?.write(changed.length === 0 ? null : Object.fromEntries(changed));
  }

  bindings(name: string): readonly Binding[] {
    const action = this.#find(name);
    if (action.kind !== 'button') throw wrongKind(name, 'an axis', 'axisBindings');
    return action.bindings;
  }

  axisBindings(name: string): Required<AxisBindings> {
    const action = this.#find(name);
    if (action.kind !== 'axis') throw wrongKind(name, 'a button', 'bindings');
    return action.bindings;
  }

  bind(name: string, bindings: readonly BindingDef[]): void {
    this.bindings(name);
    checkBindings(bindings, new Place('Input.bind', 'bindings'));
    this.#setBindings(name, { bindings });
    this.#changed.add(name);
    this.#save();
  }

  bindAxis(name: string, bindings: AxisBindings<BindingDef>): void {
    this.axisBindings(name);
    checkAxisBindings(bindings, new Place('Input.bindAxis', 'bindings'));
    this.#setBindings(name, bindings);
    this.#changed.add(name);
    this.#save();
  }

  /** Goes back to the project's settings, for one action or for all. */
  resetBindings(name?: string): void {
    if (name !== undefined) this.#find(name);
    for (const each of name === undefined ? [...this.#changed] : [name]) {
      this.#setBindings(each, this.#definitions[each]!);
      this.#changed.delete(each);
    }
    this.#save();
  }

  nextBinding(): Promise<Binding | null> {
    this.#waiting?.(null);
    this.#caught = undefined;
    return new Promise((resolve) => {
      this.#waiting = resolve;
    });
  }

  /** Keeps something from the actions if a script waits for it. Escape is always for the script. */
  #catches(binding: Binding): boolean {
    if (this.#waiting === null) return false;
    this.#caught ??= 'key' in binding && binding.key === 'Escape' ? null : binding;
    this.#swallowed.add(sourceOf(binding));
    return true;
  }

  // What the browser tells

  /** Whether an action is bound to it. */
  hasAction(source: string): boolean {
    return this.#sources.has(source);
  }

  /** Whether the game uses the key. `code` is `KeyboardEvent.code`. */
  isBound(code: string): boolean {
    return this.#bound.has(code) || this.#asked.has(code) || this.claimed.has(code) || this.#waiting !== null;
  }

  #hold(source: string, on: boolean, ms = this.now()): void {
    for (const button of this.#bound.get(source) ?? []) if (button.hold(source, on)) this.#tell(button, on, ms);
  }

  #tell(of: Button, down: boolean, ms = this.now()): void {
    const button = this.#names.get(of);
    if (button === undefined) return;
    this.#events = { ...this.#events, waiting: [...this.#events.waiting, { button, down, time: ms / 1000 }] };
  }

  /** `ms` is when it happened, as `performance.now()` has it. */
  setKey(code: string, down: boolean, ms = this.now()): void {
    if (down) {
      this.#used = 'keyboard';
      if (this.#catches({ key: code })) return;
    }
    this.#swallowed.delete(code);
    let key = this.#keys.get(code);
    if (key === undefined) this.#keys.set(code, (key = new Button()));
    key.hold(code, down);
    if (!down || !this.claimed.has(code)) this.#hold(code, down, ms);
  }

  /**
   * Takes an event of the mouse, a finger or a pen. `buttons` is as in `PointerEvent`, and 0 when
   * a finger is lifted. `x` and `y` are pixels of the game's resolution. `ms` is when it happened.
   */
  setPointer(id: number, kind: PointerKind, x: number, y: number, buttons: number, ms = this.now()): void {
    let pointer = this.#pointers.get(id);
    const isNew = pointer === undefined || this.#lifted.has(id);
    if (pointer === undefined || isNew) {
      // A finger that is lifted was there before, unless the game lost the focus meanwhile.
      if (kind === 'touch' && buttons === 0) return;
      pointer = new Pointer(id, kind, x, y, this.#surface);
      this.#pointers.set(id, pointer);
      this.#lifted.delete(id);
    }
    const changes = pointer.set(x, y, buttons, ms / 1000);
    if (changes === null && !isNew) return;
    this.#used = kind === 'mouse' ? 'keyboard' : 'touch';
    // The first finger stays the main one until it is lifted.
    if (pointer !== this.#pointer && (this.#lifted.has(this.#pointer.id) || !this.#pointer.down)) {
      this.#pointer = pointer;
    }
    if (kind === 'touch' && buttons === 0) this.#lifted.add(id);
    for (const { button, down } of changes ?? []) {
      if (kind === 'touch') this.#touch(id, x, y, down, ms);
      else this.#click(button, x, y, down, ms);
      if (!down) this.onLift(x, y);
    }
  }

  #click(button: number, x: number, y: number, down: boolean, ms: number): void {
    if (down && this.#catches({ mouse: button })) return;
    const source = sourceOf({ mouse: button });
    this.#swallowed.delete(source);
    if (down && this.isCovered(x, y)) return;
    this.#hold(source, down, ms);
  }

  /** The finger that holds each half of the screen can be another one than the first. */
  readonly #sides = new Map<number, 'left' | 'right'>();

  #touch(id: number, x: number, y: number, down: boolean, ms: number): void {
    if (down) {
      if (this.isCovered(x, y)) return;
      this.#sides.set(id, x < this.width / 2 ? 'left' : 'right');
    }
    const side = this.#sides.get(id);
    if (side === undefined) return;
    if (!down) this.#sides.delete(id);
    this.#hold(`touch ${side}`, [...this.#sides.values()].includes(side), ms);
  }

  /** The mouse has left the picture. */
  exitPointer(id: number): void {
    const pointer = this.#pointers.get(id);
    // A finger leaves whenever it is lifted, which one more frame gets to see.
    if (pointer?.kind !== 'touch') pointer?.exit();
  }

  /** Pixels that a page would scroll. */
  turnWheel(pixels: number): void {
    this.#wheel.waiting += pixels;
  }

  setGamepads(states: readonly (GamepadState | null)[]): void {
    if (this.#pads.size === 0 && states.every((state) => state === null)) return;
    const now = this.now();
    // Some pads don't say when they have changed, or count from another moment.
    const changes = states.flatMap((state) => state?.timestamp ?? []).filter((ms) => ms > this.#padsReadAt && ms <= now);
    const changedAt = Math.min(...changes, now);
    this.#padsReadAt = now;
    const gone = new Set(this.#pads.keys());
    states.forEach((state, index) => {
      if (state === null || state.mapping !== 'standard') return;
      gone.delete(index);
      let pad = this.#pads.get(index);
      if (pad === undefined) this.#pads.set(index, (pad = new Gamepad(index, state, this.#surface)));
      for (const gamepadButton of pad.read(state)) {
        this.#used = 'gamepad';
        this.#catches({ gamepadButton });
      }
      if (pad.busy) this.#used = 'gamepad';
    });
    for (const index of gone) this.#pads.delete(index);
    for (let button = 0; button <= 16; button++) {
      const source = sourceOf({ gamepadButton: button });
      const down = [...this.#pads.values()].some((pad) => pad.value(button) > 0 && pad.down(button));
      if (!down) this.#swallowed.delete(source);
      this.#hold(source, down && this.#isFree(source), changedAt);
    }
    this.#readSticks();
  }

  /** Whether the actions can have it. */
  #isFree(source: string): boolean {
    return !this.#swallowed.has(source) && !this.claimed.has(source);
  }

  #readSticks(): void {
    const pads = [...this.#pads.values()];
    const strongest = (bindings: readonly Binding[]): number => {
      let most = 0;
      for (const binding of bindings) {
        for (const pad of pads) {
          let value = 0;
          if (!this.#isFree(sourceOf(binding))) continue;
          if ('gamepadAxis' in binding) value = pad.axis(binding.gamepadAxis);
          else if ('gamepadButton' in binding) value = pad.value(binding.gamepadButton);
          if (Math.abs(value) > Math.abs(most)) most = value;
        }
      }
      return most;
    };
    for (const action of this.#actions.values()) {
      if (action.kind !== 'axis') continue;
      const { negative, positive, analog } = action.bindings;
      const stick = strongest(analog);
      const triggers = strongest(positive) - strongest(negative);
      action.stick = Math.abs(triggers) > Math.abs(stick) ? triggers : stick;
    }
  }

  /**
   * Lets the page drive an action, for example from a button on a touch screen. A button is down
   * while the value isn't 0. An axis takes -1 to 1.
   */
  setVirtual(name: string, value: number): void {
    const action = this.#find(name);
    if (action.kind === 'button') {
      if (action.button.hold(VIRTUAL, value !== 0)) this.#tell(action.button, value !== 0);
    } else action.virtual = Math.min(Math.max(value, -1), 1);
  }

  /** For when the game loses the focus: it won't hear of keys that are let go from then on. */
  releaseAll(): void {
    for (const action of this.#actions.values()) {
      for (const button of buttonsOf(action)) if (button.releaseAll()) this.#tell(button, false);
      if (action.kind !== 'axis') continue;
      action.stick = 0;
      action.virtual = 0;
    }
    for (const key of this.#keys.values()) key.releaseAll();
    for (const pad of this.#pads.values()) pad.releaseAll();
    for (const pointer of this.#pointers.values()) {
      pointer.releaseAll();
      if (pointer.kind === 'touch') this.#lifted.add(pointer.id);
    }
    this.#sides.clear();
    this.#swallowed.clear();
  }

  // Frames and steps

  #everything(): { beginFrame(seconds: number): void; endStep(): void; forgetChanges(): void }[] {
    return [
      ...[...this.#actions.values()].flatMap(buttonsOf),
      ...this.#keys.values(),
      ...this.#pads.values(),
      ...this.#pointers.values(),
    ];
  }

  /** `seconds` have passed since the last frame, however fast the game runs. */
  beginFrame(seconds = 0): void {
    for (const id of this.#lifted) {
      // The frame before this one has shown that it was let go.
      if (this.#pointers.get(id)?.released) {
        this.#pointers.delete(id);
        this.#lifted.delete(id);
      }
    }
    for (const each of this.#everything()) each.beginFrame(seconds);
    const { waiting, step } = this.#events;
    if (waiting.length > 0 || this.#events.frame.length > 0) {
      this.#events = { waiting: [], frame: waiting, step: [...step, ...waiting] };
    }
    this.#wheel = { waiting: 0, frame: this.#wheel.waiting };
    const used = this.#used;
    this.#used = null;
    if (used !== null && used !== this.#device) {
      this.#device = used;
      this.deviceChanged.emit(used);
    }
    if (this.#caught !== undefined) {
      const resolve = this.#waiting;
      const caught = this.#caught;
      this.#waiting = null;
      this.#caught = undefined;
      resolve?.(caught);
    }
  }

  /** Everything read until `endStep` is for this physics step. */
  beginStep(): void {
    this.#inStep = true;
  }

  endStep(): void {
    this.#inStep = false;
    for (const each of this.#everything()) each.endStep();
    if (this.#events.step.length > 0) this.#events = { ...this.#events, step: [] };
  }

  /** Drops presses and releases that no frame has seen, such as those made during a pause. */
  forgetChanges(): void {
    for (const each of this.#everything()) each.forgetChanges();
    this.#events = { waiting: [], frame: [], step: [] };
    for (const id of this.#lifted) this.#pointers.delete(id);
    this.#lifted.clear();
    this.#wheel = { waiting: 0, frame: 0 };
  }

  // What scripts read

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

  heldFor(name: string): number {
    return this.#button(name).heldFor(this.#inStep);
  }

  /** What happened to some buttons, or to all, in its order. */
  events(names: readonly string[]): readonly ButtonEvent[] {
    this.usesEvents = true;
    for (const name of names) this.#button(name);
    const { frame, step } = this.#events;
    const all = this.#inStep ? step : frame;
    return names.length === 0 ? all : all.filter(({ button }) => names.includes(button));
  }

  keyDown(code: string): boolean {
    this.#ask(code);
    return this.#keys.get(code)?.down(this.#inStep) ?? false;
  }

  keyPressed(code: string): boolean {
    this.#ask(code);
    return this.sees(code);
  }

  /** `keyPressed` for the engine, which leaves the key to the page. */
  sees(code: string): boolean {
    return this.#keys.get(code)?.pressed(this.#inStep) ?? false;
  }

  /** `keyDown` for the engine. */
  isDown(code: string): boolean {
    return this.#keys.get(code)?.down(this.#inStep) ?? false;
  }

  #ask(code: string): void {
    if (this.#asked.has(code)) return;
    checkKey(code, new Place('Input.keyDown', 'code'));
    this.#asked.add(code);
  }

  get pointer(): Pointer {
    return this.#pointer;
  }

  /** The mouse while it is over the picture, and all fingers. */
  get pointers(): readonly Pointer[] {
    return [...this.#pointers.values()].filter(({ inside }) => inside);
  }

  get wheel(): number {
    return this.#wheel.frame;
  }

  get gamepads(): readonly Gamepad[] {
    return [...this.#pads.values()].sort((one, other) => one.index - other.index);
  }

  get device(): InputDevice {
    return this.#device;
  }

  /** What the player will probably use first. */
  set device(device: InputDevice) {
    this.#device = device;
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
    throw new NameError(`There is no input action "${name}". The project's actions are: ${known}`, 'action', name, this.#actions.keys());
  }
}

function wrongKind(name: string, kind: string, instead: string): Error {
  return new Error(`The input action "${name}" is ${kind}. Use Input.${instead} for it`);
}

const input = (): InputState => current('Input').input;

/** The player's input. Actions such as `jump` are set up in the project file. */
export const Input = api({
  /** -1 to 1. The keys count as all or nothing, a stick as anything between. */
  axis: (name: string): number => input().axis(name),
  /** Two axes as a direction, at most 1 long, so that walking diagonally isn't faster. */
  vector: (horizontal: string, vertical: string): Vec2 =>
    Vec.limit({ x: input().axis(horizontal), y: input().axis(vertical) }, 1),
  /** True while the button is held. */
  down: (name: string): boolean => input().down(name),
  /**
   * True in the one frame after the button went down. In `onFixedUpdate` and contact listeners it
   * is true in exactly one physics step instead, however many steps a frame has.
   */
  pressed: (name: string): boolean => input().pressed(name),
  /** Like `pressed`, for when the button is let go. */
  released: (name: string): boolean => input().released(name),
  /** Seconds that the button has been held, still when it is let go, or 0. */
  heldFor: (name: string): number => input().heldFor(name),
  /**
   * Each press and release of these buttons since the last frame, or since the last physics step in
   * `onFixedUpdate`, with the exact moment. In the order in which they happened. Without names, of all buttons.
   */
  events: (...names: string[]): readonly ButtonEvent[] => input().events(names),
  /** Does as if the player used an action, such as from your own touch buttons. -1 to 1. */
  setVirtual: (name: string, value: number): void => input().setVirtual(name, value),

  /** Whether a key is held, by its `KeyboardEvent.code`. Prefer actions: players can change them. */
  keyDown: (code: string): boolean => input().keyDown(code),
  /** True in the frame in which the key went down. */
  keyPressed: (code: string): boolean => input().keyPressed(code),
  /** The mouse, or the first finger. */
  get pointer(): Pointer {
    return input().pointer;
  },
  /** The mouse and all fingers that touch the screen. */
  get pointers(): readonly Pointer[] {
    return input().pointers;
  },
  /** How far the wheel was turned in this frame, in pixels that a page would scroll. Positive is down. */
  get wheel(): number {
    const state = input();
    state.usesWheel = true;
    return state.wheel;
  },
  /** The gamepads that are connected. */
  get gamepads(): readonly Gamepad[] {
    return input().gamepads;
  },
  /** What the player used last, to show the right hints. */
  get device(): InputDevice {
    return input().device;
  },
  /** Called when the player goes on with something else. */
  onDeviceChange: (listener: (device: InputDevice) => void): Unsubscribe => input().deviceChanged.on(listener),

  /** What a button is bound to now. */
  bindings: (name: string): readonly Binding[] => input().bindings(name),
  /** What an axis is bound to now. */
  axisBindings: (name: string): Required<AxisBindings> => input().axisBindings(name),
  /** Changes a button and remembers it for the next visit. */
  bind: (name: string, bindings: readonly BindingDef[]): void => input().bind(name, bindings),
  /** Changes an axis and remembers it for the next visit. */
  bindAxis: (name: string, bindings: AxisBindings<BindingDef>): void => input().bindAxis(name, bindings),
  /** Goes back to the project settings, for one action or for all. */
  resetBindings: (name?: string): void => input().resetBindings(name),
  /** Waits for the next key or button, for a settings menu. Escape gives null. */
  nextBinding: (): Promise<Binding | null> => input().nextBinding(),
  /** What to call a binding in a menu, in English, such as `W` or `Left mouse button`. */
  nameOf: (binding: Binding): string => nameOf(binding, input().keyNames),

  /** How the mouse looks: a CSS cursor such as `crosshair`, or `none`. */
  get cursor(): string {
    return input().cursor;
  },
  set cursor(cursor: string) {
    input().cursor = cursor;
  },
});
