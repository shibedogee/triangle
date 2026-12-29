import type { AssetPath } from './names.js';
import type { Color, Rect } from './math.js';
import type { TextAlign } from './graphics.js';
import type { Signal } from './events.js';
import { SceneNode } from './node.js';

/** The kinds of elements, which are the names of their classes. */
export type UiType =
  | 'Label' | 'Button' | 'Picture' | 'Panel'
  | 'Row' | 'Column' | 'Grid' | 'ScrollArea'
  | 'Toggle' | 'Slider' | 'ProgressBar' | 'TextInput';

/** Which part of the screen, or of the element above, an element holds on to. */
export type UiAnchor =
  | 'topLeft' | 'top' | 'topRight'
  | 'left' | 'center' | 'right'
  | 'bottomLeft' | 'bottom' | 'bottomRight'
  | 'fill';

/**
 * What a scene file can say about an element, beside what it can say about every node. Each has the
 * name of the property that scripts change. A setting that the element's kind doesn't use, such as
 * `value` on a label, is an error.
 */
export interface UiSettings {
  /**
   * Default `topLeft`. In a row, `top`, `center` and `bottom` say where the element is across it, in
   * a column `left`, `center` and `right`, and `fill` takes the room that the others leave.
   */
  readonly anchor?: UiAnchor;
  /** Pixels to the right of the anchor. With `fill`, what stays free at the left and right. Default 0. */
  readonly x?: number;
  /** Pixels below the anchor. With `fill`, what stays free at the top and bottom. Default 0. */
  readonly y?: number;
  /** Pixels. By default as large as what is in it. */
  readonly width?: number;
  /** Pixels. By default as large as what is in it. */
  readonly height?: number;
  /** Pixels between the edge and what is in it. Default 10 for a button, 8 for a text input, or else 0. */
  readonly padding?: number;
  /**
   * `#RRGGBB` or an image, which is stretched with its corners kept. Null is nothing. By default
   * panels, buttons, sliders, progress bars and text inputs have a dark color.
   */
  readonly background?: string | AssetPath | null;
  /** How many pixels at each side of a background image are kept as they are. Default a third of it. */
  readonly edge?: number;
  /**
   * Rounds the corners of a background color, in pixels. Default 6 for a button, toggle, slider,
   * progress bar and text input, or else 0.
   */
  readonly corner?: number;
  /** The words of a label, button, toggle or text input. */
  readonly text?: string;
  /** Of these words. Default the project's font. */
  readonly font?: AssetPath;
  /** Height of a line in pixels. Default 24. */
  readonly fontSize?: number;
  /** `#RRGGBB`. Of the words, or of the bar of a slider, progress bar or scroll area. Default white. */
  readonly color?: string;
  /** Where the words of a label or button are. Default `center` for a button, or else `left`. */
  readonly align?: TextAlign;
  /** The image of a picture. */
  readonly texture?: AssetPath;
  /** Pixels between what is in a row, column or grid, or between the box of a toggle and its words. */
  readonly gap?: number;
  /** How many elements a grid has side by side. Default 2. */
  readonly columns?: number;
  /** What an empty text input shows. */
  readonly placeholder?: string;
  /** How many letters fit in a text input. Default as many as you like. */
  readonly maxLength?: number;
  /** The smallest value of a slider or progress bar. Default 0. */
  readonly min?: number;
  /** The largest value of a slider or progress bar. Default 1. */
  readonly max?: number;
  /** A slider goes from one multiple of this to the next. Default 0: any number. */
  readonly stepSize?: number;
  /** Where a slider or progress bar is. Default 0. */
  readonly value?: number;
  /** Whether a toggle is on. Default false. */
  readonly checked?: boolean;
  /**
   * Gives keys and the gamepad to a button, toggle, slider or text input when it appears, such as to
   * the first button of a menu.
   */
  readonly autofocus?: boolean;
}

/**
 * What all elements of the game's user interface have. An element is a node of its own, drawn in
 * front of the world, and doesn't move with the camera. Its places and sizes are pixels of the game's
 * resolution, not meters. Each kind is a class with the settings that fit it, and a script extends
 * the class of its node:
 *
 *     // TypeScript, and JavaScript without `override`
 *     export default class Start extends Button {
 *       override onClick() { Scenes.load('scenes/level_01.scene'); }
 *     }
 *
 *     # CoffeeScript
 *     export default class Start extends Button
 *       onClick: -> Scenes.load 'scenes/level_01.scene'
 *
 * Other scripts find it like any node. TypeScript wants to know the class:
 *
 *     this.scene.find<Label>('Coins')!.text = `${Game.state.coins} / 3`;
 *     this.scene.find<Button>('Start')!.clicked.on(() => Scenes.load('scenes/level_01.scene'));
 *
 * `new Button()` makes one, and `add` puts it in the scene. Its anchor and the elements above say
 * where it is. Its rotation and scale turn and scale it around its middle. Below an element only
 * elements are shown. Elements also react while the game is paused.
 */
export declare abstract class UiElement extends SceneNode {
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
  /** Pixels between the edge and what is in it. */
  padding: number;
  /** A color or an image, which has to be loaded. Null is nothing. */
  background: Color | AssetPath | null;
  /** How many pixels at each side of a background image are kept as they are. Null is a third of it. */
  edge: number | null;
  /** Rounds the corners of a background color, in pixels. */
  corner: number;
  /** Where it was on the screen in the last picture. */
  readonly bounds: Rect;

  /** False makes it gray and ignores clicks, here and below. Scripts and timers go on. */
  enabled: boolean;
  /** Whether the pointer is over it. */
  readonly hovered: boolean;
  /** Whether keys and the gamepad go to it. */
  readonly focused: boolean;
  /** Sends keys and the gamepad to it. */
  focus(): void;

  /**
   * A method to write: called when it is clicked, tapped, or chosen with a key or the gamepad. An
   * element that does nothing with the pointer, such as a label, lets it through to what is behind,
   * unless its script has this method or somebody listens to `clicked`.
   */
  onClick(): void;
  /** For other scripts: `button.clicked.on(() => …)`. After `onClick`. */
  readonly clicked: Signal<void>;
}

/** Text. */
export declare class Label extends UiElement {
  /** The words. */
  text: string;
  /** The file of the font. It has to be loaded. */
  font: AssetPath;
  /** Height of a line in pixels. */
  fontSize: number;
  /** The color of the words. */
  color: Color;
  /** Where the words are. */
  align: TextAlign;
}

/** Can be clicked. It holds its words, or the elements below it. */
export declare class Button extends UiElement {
  /** The words. */
  text: string;
  /** The file of the font. It has to be loaded. */
  font: AssetPath;
  /** Height of a line in pixels. */
  fontSize: number;
  /** The color of the words. */
  color: Color;
  /** Where the words are. */
  align: TextAlign;
  /** Whether it has the focus when it appears. */
  autofocus: boolean;
}

/** An image. */
export declare class Picture extends UiElement {
  /** The file of the image. It has to be loaded. */
  texture: AssetPath | null;
}

/** A box with a color or an image, for what is below it. */
export declare class Panel extends UiElement {}

/** Puts the elements below side by side. */
export declare class Row extends UiElement {
  /** Pixels between them. */
  gap: number;
}

/** Puts the elements below one under the other. */
export declare class Column extends UiElement {
  /** Pixels between them. */
  gap: number;
}

/** Puts the elements below in rows and columns. */
export declare class Grid extends UiElement {
  /** Pixels between them. */
  gap: number;
  /** How many are side by side. */
  columns: number;
}

/** Shows a part of what is below, which can be scrolled. */
export declare class ScrollArea extends UiElement {
  /** The color of its bar. */
  color: Color;
  /** How far it is scrolled to the right, in pixels. It stops at the ends. */
  scrollX: number;
  /** How far it is scrolled down, in pixels. It stops at the ends. */
  scrollY: number;
}

/** Is on or off. */
export declare class Toggle extends UiElement {
  /** Whether it is on. */
  checked: boolean;
  /** The words beside its box. */
  text: string;
  /** The file of the font. It has to be loaded. */
  font: AssetPath;
  /** Height of a line in pixels. The box is as high. */
  fontSize: number;
  /** The color of the words. */
  color: Color;
  /** Pixels between the box and the words. */
  gap: number;
  /** Whether it has the focus when it appears. */
  autofocus: boolean;

  /** A method to write: called when the player switches it. Not when a script does. */
  onChange(): void;
  /** For other scripts: `toggle.changed.on(({ checked }) => …)`. */
  readonly changed: Signal<Toggle>;
}

/** Chooses a number by dragging. */
export declare class Slider extends UiElement {
  /** The number. It stays between `min` and `max`. */
  value: number;
  /** The smallest value. */
  min: number;
  /** The largest value. */
  max: number;
  /** It goes from one multiple of this to the next. 0 is any number. */
  stepSize: number;
  /** The color of the part up to the value. */
  color: Color;
  /** Whether it has the focus when it appears. */
  autofocus: boolean;

  /** A method to write: called when the player moves it. Not when a script does. */
  onChange(): void;
  /** For other scripts: `slider.changed.on(({ value }) => …)`. */
  readonly changed: Signal<Slider>;
}

/** Shows a number as a bar. */
export declare class ProgressBar extends UiElement {
  /** The number. It stays between `min` and `max`. */
  value: number;
  /** Where the bar is empty. */
  min: number;
  /** Where the bar is full. */
  max: number;
  /** The color of the bar. */
  color: Color;
}

/** One line to type in. */
export declare class TextInput extends UiElement {
  /** What was typed. */
  text: string;
  /** What it shows while it is empty. */
  placeholder: string;
  /** How many letters fit in it. */
  maxLength: number;
  /** The file of the font. It has to be loaded. */
  font: AssetPath;
  /** Height of the line in pixels. */
  fontSize: number;
  /** The color of the words. */
  color: Color;
  /** Whether it has the focus when it appears. */
  autofocus: boolean;

  /** A method to write: called when the player changes the text. Not when a script does. */
  onChange(): void;
  /** A method to write: called when Enter is pressed in it. */
  onSubmit(text: string): void;
  /** For other scripts: `input.changed.on(({ text }) => …)`. */
  readonly changed: Signal<TextInput>;
  /** For other scripts: `input.submitted.on((text) => …)`. */
  readonly submitted: Signal<string>;
}

/** The user interface as a whole. */
export declare const Ui: {
  /** The element that has the focus, or null. */
  readonly focused: UiElement | null;
  /** Takes the focus away, so that the game gets all keys again. */
  blur(): void;
  /**
   * Whether arrow keys and the gamepad move the focus from element to element. Default true. The
   * focus goes to the nearest element in that direction. As long as nothing has the focus, only keys
   * and buttons that no action uses give it to an element. Of clicks, only one on a `TextInput`
   * does.
   */
  navigation: boolean;
  /** Makes everything larger or smaller, for players who need it. Default 1. */
  scale: number;
  /** Whether the pointer is over an element, so that a click there doesn't also shoot. */
  readonly pointerOver: boolean;
};
