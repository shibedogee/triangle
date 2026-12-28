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
  /** Default `topLeft`. Inside a row, column or grid it isn't used. */
  readonly anchor?: UiAnchor;
  /** Pixels away from the anchor. Default [0, 0]. */
  readonly offset?: readonly [x: number, y: number];
  /** Pixels. By default as large as what is in it. */
  readonly size?: readonly [width: number, height: number];
  /** Pixels between the edge and what is in it. Default 0. */
  readonly padding?: number;
  /** Pixels between the elements of a row, column or grid. Default 0. */
  readonly gap?: number;
  /** The words of a label, button, toggle or input. */
  readonly text?: string;
  /** Default the project's font. */
  readonly font?: AssetPath;
  /** Pixels. Default 24. */
  readonly fontSize?: number;
  /** `#RRGGBB`. Default white. */
  readonly color?: string;
  /** Default `left`. */
  readonly align?: TextAlign;
  /** `#RRGGBB` or an image, which is stretched with its corners kept. */
  readonly background?: string | AssetPath;
  /** The number of a slider or progress bar. Default 0. */
  readonly value?: number;
  /** Default 0. */
  readonly min?: number;
  /** Default 1. */
  readonly max?: number;
}

/**
 * An element of the game's user interface. It is drawn on top of the world and doesn't move with
 * the camera. All kinds have the same properties. Setting one that the kind doesn't use, such as
 * `value` on a label, throws an error.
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
  /** Where it is on the screen now. */
  readonly bounds: Rect;

  /** The words of a label, button or toggle, or what was typed in an input. */
  text: string;
  /** The color of the text, or of the bar. */
  color: Color;
  /** Pixels. */
  fontSize: number;
  /** A color or an image. Null is nothing. */
  background: Color | AssetPath | null;
  /** The number of a slider or progress bar. */
  value: number;
  /** The smallest value. */
  min: number;
  /** The largest value. */
  max: number;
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

  /** Called when it is clicked, tapped, or chosen with a key or the gamepad. */
  onClick(listener: () => void): Unsubscribe;
  /** Called when the player changes a toggle, slider or input. Not when a script does. */
  onChange(listener: (element: UiElement) => void): Unsubscribe;
  /** Called when Enter is pressed in an input. */
  onSubmit(listener: (text: string) => void): Unsubscribe;
}

/** The user interface as a whole. */
export declare const Ui: {
  /** The element that has the focus, or null. */
  readonly focused: Node2D | null;
  /**
   * Whether arrow keys and the gamepad move the focus from element to element. Default true. The
   * focus goes to the nearest element in that direction.
   */
  navigation: boolean;
  /** Makes everything larger or smaller, for players who need it. Default 1. */
  scale: number;
  /** Whether the pointer is over an element, so that a click there doesn't also shoot. */
  readonly pointerOver: boolean;
};
