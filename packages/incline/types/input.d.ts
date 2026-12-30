import type { AxisName, ButtonName } from './names.js';
import type { Rect, Vec2 } from './math.js';
import type { Unsubscribe } from './events.js';

/** What makes an action happen. */
export type Binding =
  /** A key by its place on the keyboard, as `KeyboardEvent.code` names it. */
  | { readonly key: string }
  /** 0 is the left button, 1 the middle and 2 the right one. */
  | { readonly mouse: number }
  /** Of the standard gamepad: 0 to 3 are the bottom, right, left and top button. */
  | { readonly gamepadButton: number }
  /** 0 and 1 are x and y of the left stick, 2 and 3 of the right one. Only for `analog`. */
  | { readonly gamepadAxis: number }
  /** A finger on half of the screen. */
  | { readonly touch: 'left' | 'right' };

/** A binding as it can be written down. A text is a key, so `'Space'` is short for `{ key: 'Space' }`. */
export type BindingDef = string | Binding;

/**
 * The bindings of an axis: to -1, to 1, and those that give any value between. A trigger of a
 * gamepad leads as far to -1 or 1 as it is pressed.
 */
export interface AxisBindings<T extends BindingDef = Binding> {
  /** Lead to -1, which is left or up. */
  readonly negative?: readonly T[];
  /** Lead to 1, which is right or down. */
  readonly positive?: readonly T[];
  /** Give any value between: the sticks of a gamepad. */
  readonly analog?: readonly T[];
}

/** The mouse, a finger or a pen. */
export interface Pointer {
  /** Stays the same from touching the screen to letting go. */
  readonly id: number;
  /** What it is. */
  readonly kind: 'mouse' | 'touch' | 'pen';
  /**
   * Pixels of the game's resolution, from the left. In the frame in which a button went down or was let go, `x` and `y`
   * are where that happened, even if the pointer has moved on since. The next frame has the rest of the way.
   */
  readonly x: number;
  /** Pixels of the game's resolution, from the top. */
  readonly y: number;
  /** Where it is in the world, for the current camera. */
  readonly world: Readonly<Vec2>;
  /** How far it has moved since the last frame, in pixels. */
  readonly moved: Readonly<Vec2>;
  /** Whether a button is held or the screen is touched. */
  readonly down: boolean;
  /** True in the frame in which it went down. */
  readonly pressed: boolean;
  /** True in the frame in which it was let go. */
  readonly released: boolean;
  /** Which button went down last: 0 is left, 1 middle, 2 right. */
  readonly button: number;
  /** False for a mouse that has left the picture. */
  readonly inside: boolean;
  /** When it went down or was let go last, in seconds as `Time.clock` counts them. For `song.timeOf(pointer)`. */
  readonly time: number;
}

/** A gamepad with the standard layout. */
export interface Gamepad {
  /** 0 for the first one. */
  readonly index: number;
  /** The name that the browser gives it. */
  readonly name: string;
  /** A stick, -1 to 1. 0 and 1 are x and y of the left one, 2 and 3 of the right one. */
  axis(index: number): number;
  /** Whether a button is held. */
  down(button: number): boolean;
  /** True in the frame in which the button went down. */
  pressed(button: number): boolean;
  /** How far a button is pressed, 0 to 1. Only the triggers, 6 and 7, know anything between. */
  value(button: number): number;
  /** Shakes it, if it can. Both strengths are 0 to 1. */
  rumble(seconds: number, strong?: number, weak?: number): void;
}

/** A button that went down or was let go. */
export interface ButtonEvent {
  /** The name of the action. */
  readonly button: ButtonName;
  /** True when it went down, false when it was let go. */
  readonly down: boolean;
  /** When the player did it, in seconds as `Time.clock` counts them. More exact than the frame that hears of it. */
  readonly time: number;
}

/** What the player used last. The mouse counts as part of the keyboard. */
export type InputDevice = 'keyboard' | 'touch' | 'gamepad';

/**
 * The player's input. Actions such as `jump` are set up in the project settings, so that keys,
 * touch and gamepads all work without extra code.
 *
 * A click on an element of the user interface doesn't also set off an action. While an element has
 * the focus, it keeps the keys and buttons that move the focus and choose.
 */
export declare const Input: {
  /** -1 to 1. The keys count as all or nothing, a stick as anything between. */
  axis(name: AxisName): number;
  /** Two axes as a direction, at most 1 long, so that walking diagonally isn't faster. */
  vector(horizontal: AxisName, vertical: AxisName): Vec2;
  /** True while the button is held. */
  down(name: ButtonName): boolean;
  /**
   * True in the one frame after the button went down. In `onFixedUpdate` and contact listeners it
   * is true in exactly one physics step instead, however many steps a frame has.
   */
  pressed(name: ButtonName): boolean;
  /** Like `pressed`, for when the button is let go. */
  released(name: ButtonName): boolean;
  /** Seconds that the button has been held, or 0. In the frame of letting go, how long it was. */
  heldFor(name: ButtonName): number;
  /**
   * What the buttons did since the last frame, or since the last physics step in `onFixedUpdate`, in the order in
   * which it happened. Without names, all buttons. Unlike `pressed`, it has two quick presses in one frame as two,
   * and the exact moment of each.
   */
  events(...names: ButtonName[]): readonly ButtonEvent[];
  /** Does as if the player used an action, such as from your own touch buttons. -1 to 1. */
  setVirtual(name: ButtonName | AxisName, value: number): void;

  /** Whether a key is held, by its `KeyboardEvent.code`. Prefer actions: players can change them. */
  keyDown(code: string): boolean;
  /** True in the frame in which the key went down. */
  keyPressed(code: string): boolean;
  /** The mouse, or the first finger. */
  readonly pointer: Pointer;
  /** The mouse and all fingers that touch the screen. */
  readonly pointers: readonly Pointer[];
  /**
   * How far the wheel was turned in this frame, in pixels. Positive is down. The page scrolls with
   * the wheel until a script has read this once.
   */
  readonly wheel: number;
  /** The gamepads that are connected. */
  readonly gamepads: readonly Gamepad[];
  /** What the player used last, to show the right hints. */
  readonly device: InputDevice;
  /** Called when the player goes on with something else. */
  onDeviceChange(listener: (device: InputDevice) => void): Unsubscribe;

  /** What a button is bound to now. */
  bindings(name: ButtonName): readonly Binding[];
  /** What an axis is bound to now. */
  axisBindings(name: AxisName): AxisBindings;
  /** Changes a button and remembers it for the next visit. */
  bind(name: ButtonName, bindings: readonly BindingDef[]): void;
  /** Changes an axis and remembers it for the next visit. */
  bindAxis(name: AxisName, bindings: AxisBindings<BindingDef>): void;
  /** Goes back to the project settings, for one action or for all. */
  resetBindings(name?: ButtonName | AxisName): void;
  /** Waits for the next key or button, for a settings menu. Escape gives null. */
  nextBinding(): Promise<Binding | null>;
  /** What to call a binding in a menu, in English, such as `W` or `Left mouse button`. */
  nameOf(binding: Binding): string;

  /** How the mouse looks: a CSS cursor such as `crosshair`, or `none`. */
  cursor: string;
};

/** Which part of a node reacts to the pointer. */
export interface PointerAreaDef {
  /** The node's picture, its body, or a rectangle in meters around it. Default `sprite`. */
  readonly area?: 'sprite' | 'body' | Rect;
  /** Lets the player drag the node. Default false. */
  readonly draggable?: boolean;
  /** Default `pointer`, a hand. */
  readonly cursor?: string;
}

/**
 * Clicks, touches and drags on a node. The node that is drawn last gets them, and only that one.
 * An element of the user interface in front of it comes first.
 */
export interface PointerArea {
  /** False lets the pointer through to what is behind. */
  enabled: boolean;
  /** Lets the player drag the node. A body is pulled and not teleported. */
  draggable: boolean;
  /** How the mouse looks over it: a CSS cursor. */
  cursor: string;
  /** Whether a pointer is over it. */
  readonly hovered: boolean;
  /** Whether it is being dragged. */
  readonly dragging: boolean;
  /** Called when a finger or the left button is pressed on it and let go there. */
  onClick(listener: (pointer: Pointer) => void): Unsubscribe;
  /** Called when a button or finger goes down on it. */
  onDown(listener: (pointer: Pointer) => void): Unsubscribe;
  /** Called when the button or finger is let go, wherever that is. */
  onUp(listener: (pointer: Pointer) => void): Unsubscribe;
  /** Called when the pointer comes over it. */
  onEnter(listener: (pointer: Pointer) => void): Unsubscribe;
  /** Called when the pointer leaves it. */
  onLeave(listener: (pointer: Pointer) => void): Unsubscribe;
  /** Called at the end of a drag. */
  onDrop(listener: (pointer: Pointer) => void): Unsubscribe;
}
