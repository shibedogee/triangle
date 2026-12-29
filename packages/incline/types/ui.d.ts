import type { AssetPath } from './names.js';
import type { Color, Rect } from './math.js';
import type { Node2D } from './node.js';
import type { TextAlign } from './graphics.js';
import type { Unsubscribe } from './events.js';

/** What an element of the user interface is. */
export type UiKind =
  /** A box with a color or an image. */
  | 'panel'
  /** Text. */
  | 'label'
  /** An image. */
  | 'image'
  /** Can be clicked. */
  | 'button'
  /** Is on or off. */
  | 'toggle'
  /** Chooses a number by dragging. */
  | 'slider'
  /** Shows a number as a bar. */
  | 'progress'
  /** One line to type in. */
  | 'input'
  /** Puts the elements below side by side. */
  | 'row'
  /** Puts the elements below one under the other. */
  | 'column'
  /** Puts the elements below in rows and columns. */
  | 'grid'
  /** Shows a part of what is below, which can be scrolled. */
  | 'scroll';

/** Which part of the screen, or of the element above, an element holds on to. */
export type UiAnchor =
  | 'topLeft' | 'top' | 'topRight'
  | 'left' | 'center' | 'right'
  | 'bottomLeft' | 'bottom' | 'bottomRight'
  | 'fill';

/** What an element is made from. Sizes are pixels of the game's resolution, not meters. */
export interface UiDef {
  /** What it is. */
  readonly kind: UiKind;
  /**
   * Default `topLeft`. In a row, `top`, `center` and `bottom` say where the element is across it, in
   * a column `left`, `center` and `right`, and `fill` takes the room that the others leave.
   */
  readonly anchor?: UiAnchor;
  /** Pixels away from the anchor. With `fill`, what stays free at each side. Default [0, 0]. */
  readonly offset?: readonly [x: number, y: number];
  /** Pixels. By default as large as what is in it. */
  readonly size?: readonly [width: number, height: number];
  /** Like `size`, for the width alone. */
  readonly width?: number;
  /** Like `size`, for the height alone. */
  readonly height?: number;
  /** Pixels between the edge and what is in it. Default 10 for a button, 8 for an input, or else 0. */
  readonly padding?: number;
  /** Pixels between the elements of a row, column or grid. Default 0. */
  readonly gap?: number;
  /** How many elements a grid has side by side. Default 2. */
  readonly columns?: number;
  /** The words of a label, button, toggle or input. */
  readonly text?: string;
  /** What an empty input shows. */
  readonly placeholder?: string;
  /** How many letters fit in an input. Default as many as you like. */
  readonly maxLength?: number;
  /** Default the project's font. */
  readonly font?: AssetPath;
  /** Height of a line in pixels. Default 24. */
  readonly fontSize?: number;
  /** `#RRGGBB`. Default white. */
  readonly color?: string;
  /** Where the text is. Default `center` for a button, or else `left`. */
  readonly align?: TextAlign;
  /**
   * `#RRGGBB` or an image, which is stretched with its corners kept. By default panels, buttons,
   * sliders, progress bars and inputs have a dark one.
   */
  readonly background?: string | AssetPath;
  /** How many pixels at each side of a background image are kept as they are. Default a third of it. */
  readonly edge?: number;
  /**
   * Rounds the corners of a background color, in pixels. Default 6 for a button, toggle, slider,
   * progress bar and input, or else 0.
   */
  readonly corner?: number;
  /** The number of a slider or progress bar. Default 0. */
  readonly value?: number;
  /** Default 0. */
  readonly min?: number;
  /** Default 1. */
  readonly max?: number;
  /** A slider goes from one multiple of this to the next. Default 0: any number. */
  readonly stepSize?: number;
  /** Whether a toggle is on. Default false. */
  readonly checked?: boolean;
  /** False makes it gray and ignores clicks, here and below. Default true. */
  readonly enabled?: boolean;
  /** Gives keys and the gamepad to it when it appears, such as to the first button of a menu. */
  readonly focused?: boolean;
}

/**
 * An element of the game's user interface. It is drawn on top of the world and doesn't move with
 * the camera. All kinds have the same properties. Setting one that the kind doesn't use, such as
 * `value` on a label, throws an error.
 *
 * The anchor and the elements above say where it is, not the node's `position`. The node's rotation
 * and scale turn and scale it around its middle. Below an element only elements are shown. Elements
 * also react while the game is paused.
 *
 *     this.scene.find('Coins').ui.text = `${Game.state.coins} / 3`;
 *     this.scene.find('Start').ui.onClick(() => Scenes.load('scenes/level_01.scene'));
 */
export interface UiElement {
  /** What it is. */
  readonly kind: UiKind;
  /** What it holds on to. */
  anchor: UiAnchor;
  /** Pixels to the right of the anchor. */
  x: number;
  /** Pixels below the anchor. */
  y: number;
  /** Pixels. Null is as large as what is in it. */
  width: number | null;
  /** Pixels. Null is as large as what is in it. */
  height: number | null;
  /** Where it was on the screen in the last picture. */
  readonly bounds: Rect;
  /** Pixels between the edge and what is in it. */
  padding: number;
  /** Pixels between the elements of a row, column or grid. */
  gap: number;
  /** How many elements a grid has side by side. */
  columns: number;
  /** How far a `scroll` is scrolled to the right, in pixels. It stops at the ends. */
  scrollX: number;
  /** How far a `scroll` is scrolled down, in pixels. It stops at the ends. */
  scrollY: number;

  /** The words of a label, button or toggle, or what was typed in an input. */
  text: string;
  /** What an empty input shows. */
  placeholder: string;
  /** How many letters fit in an input. */
  maxLength: number;
  /** The file of the font. It has to be loaded. */
  font: AssetPath;
  /** Where the text is. */
  align: TextAlign;
  /** The color of the text, or of the bar. */
  color: Color;
  /** Height of a line in pixels. */
  fontSize: number;
  /** A color or an image. Null is nothing. */
  background: Color | AssetPath | null;
  /** Rounds the corners of a background color, in pixels. */
  corner: number;
  /** The number of a slider or progress bar. It stays between `min` and `max`. */
  value: number;
  /** The smallest value. */
  min: number;
  /** The largest value. */
  max: number;
  /** A slider goes from one multiple of this to the next. 0 is any number. */
  stepSize: number;
  /** Whether a toggle is on. */
  checked: boolean;

  /** False makes it gray and ignores clicks, here and below. */
  enabled: boolean;
  /** Whether the pointer is over it. */
  readonly hovered: boolean;
  /** Whether keys and the gamepad go to it. */
  readonly focused: boolean;
  /** Sends keys and the gamepad to it. */
  focus(): void;

  /**
   * Called when it is clicked, tapped, or chosen with a key or the gamepad. An element that does
   * nothing with the pointer, such as a label, lets it through to what is behind until somebody
   * listens.
   */
  onClick(listener: () => void): Unsubscribe;
  /** Called when the player changes a toggle, slider or input. Not when a script does. */
  onChange(listener: (element: UiElement) => void): Unsubscribe;
  /** Called when Enter is pressed in an input. */
  onSubmit(listener: (text: string) => void): Unsubscribe;
}

/** The user interface as a whole. */
export declare const Ui: {
  /** The node of the element that has the focus, or null. */
  readonly focused: Node2D | null;
  /** Takes the focus away, so that the game gets all keys again. */
  blur(): void;
  /**
   * Whether arrow keys and the gamepad move the focus from element to element. Default true. The
   * focus goes to the nearest element in that direction. As long as nothing has the focus, only keys
   * and buttons that no action uses give it to an element. Of clicks, only one on an input does.
   */
  navigation: boolean;
  /** Makes everything larger or smaller, for players who need it. Default 1. */
  scale: number;
  /** Whether the pointer is over an element, so that a click there doesn't also shoot. */
  readonly pointerOver: boolean;
};
