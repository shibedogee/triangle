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
  /** 0 and 1 are x and y of the left stick, 2 and 3 of the right one. */
  | { readonly gamepadAxis: number }
  /** A tap on half of the screen. */
  | { readonly touch: 'left' | 'right' };

/** The bindings of an axis: to -1, to 1, and those that give any value between. */
export interface AxisBindings {
  /** Lead to -1, which is left or up. */
  readonly negative?: readonly Binding[];
  /** Lead to 1, which is right or down. */
  readonly positive?: readonly Binding[];
  /** Give any value between. */
  readonly analog?: readonly Binding[];
}

/** The mouse, a finger or a pen. */
export interface Pointer {
  /** Stays the same from touching the screen to letting go. */
  readonly id: number;
  /** What it is. */
  readonly kind: 'mouse' | 'touch' | 'pen';
  /** Pixels of the game's resolution, from the left. */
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
  /** Shakes it, if it can. Both strengths are 0 to 1. */
  rumble(seconds: number, strong?: number, weak?: number): void;
}

/** What the player used last. */
export type InputDevice = 'keyboard' | 'touch' | 'gamepad';

/**
 * The player's input. Actions such as `jump` are set up in the project settings, so that keys,
 * touch and gamepads all work without extra code.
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
  /** Seconds that the button has been held, or 0. */
  heldFor(name: ButtonName): number;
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
  /** How far the wheel was turned in this frame. Positive is down. */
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
  bind(name: ButtonName, bindings: readonly Binding[]): void;
  /** Changes an axis and remembers it for the next visit. */
  bindAxis(name: AxisName, bindings: AxisBindings): void;
  /** Goes back to the project settings, for one action or for all. */
  resetBindings(name?: ButtonName | AxisName): void;
  /** Waits for the next key or button, for a settings menu. Escape gives null. */
  nextBinding(): Promise<Binding | null>;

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
  /** Whether a pointer is over it. */
  readonly hovered: boolean;
  /** Whether it is being dragged. */
  readonly dragging: boolean;
  /** Called when it is pressed and let go. */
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
