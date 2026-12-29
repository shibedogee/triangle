/**
 * The elements of the user interface, as scripts see them. Each kind is a class that a script can
 * extend, with the settings that fit it. What the engine keeps for them is in element.ts.
 */
import type { Color } from '../../color.ts';
import type { Rect } from '../../math.ts';
import { addEngineClass, engineClassOf, SceneNode, stateOf } from '../node.ts';
import { current } from '../running.ts';
import type { Signal } from '../signal.ts';
import type { TextAlign } from '../text-block.ts';
import type { NodeType } from '../files/scene-file.ts';
import { ElementState } from './element.ts';
import type { UiAnchor, UiType } from './settings.ts';

const TYPES = new Map<unknown, UiType>();

const uiOf = (element: SceneNode): ElementState => stateOf(element).ui!;

/**
 * What all elements of the user interface have. An element is drawn in front of the world and
 * doesn't move with the camera. Its sizes and places are pixels of the game's resolution.
 */
export abstract class UiElement extends SceneNode {
  constructor(name?: string) {
    const type = TYPES.get(engineClassOf(new.target));
    if (type === undefined) throw new TypeError('UiElement is what all elements have. Use one of them, such as Button');
    super(name ?? type);
    const state = stateOf(this);
    state.ui = new ElementState(type, state);
    state.hooks = [state.ui];
  }

  /** Called when it is clicked, tapped, or chosen with a key or the gamepad. */
  onClick(): void {}

  /** The same, for others: `button.clicked.on(() => …)`. */
  get clicked(): Signal<void> {
    return uiOf(this).clicked;
  }

  /** Where it was on the screen in the last picture. */
  get bounds(): Rect {
    return uiOf(this).bounds;
  }

  /** Whether the pointer is over it. */
  get hovered(): boolean {
    return uiOf(this).box.hovered;
  }

  /** Whether keys and the gamepad go to it. */
  get focused(): boolean {
    return current('focused').ui.focused === uiOf(this);
  }

  /** Sends keys and the gamepad to it. */
  focus(): void {
    uiOf(this).focus();
  }

  /** False makes it gray and ignores clicks, here and below. Scripts go on. */
  override get enabled(): boolean {
    return uiOf(this).enabled;
  }

  override set enabled(enabled: boolean) {
    uiOf(this).enabled = enabled;
  }
}

/** What all elements have beside the above. */
export interface UiElement {
  /** What it holds on to. */
  anchor: UiAnchor;
  /** Pixels to the right of the anchor. */
  x: number;
  /** Pixels below the anchor. */
  y: number;
  /** Pixels. Null is as large as what is in it. */
  width: number | null;
  height: number | null;
  padding: number;
  /** A color or an image. Null is nothing. */
  background: Color | string | null;
  /** How many pixels at each side of a background image are kept as they are. Null is a third of it. */
  edge: number | null;
  /** Rounds the corners of a background color. */
  corner: number;
}

/** Text. */
export class Label extends UiElement {}
export interface Label {
  text: string;
  font: string;
  /** Height of a line in pixels. */
  fontSize: number;
  color: Color;
  align: TextAlign;
}

/** Can be clicked. */
export class Button extends UiElement {}
export interface Button {
  text: string;
  font: string;
  fontSize: number;
  color: Color;
  align: TextAlign;
  autofocus: boolean;
}

/** An image. */
export class Picture extends UiElement {}
export interface Picture {
  /** The path of the image, which has to be loaded. */
  texture: string | null;
}

/** A box with a color or an image. */
export class Panel extends UiElement {}

/** Puts the elements below side by side. */
export class Row extends UiElement {}
export interface Row {
  gap: number;
}

/** Puts the elements below one under the other. */
export class Column extends UiElement {}
export interface Column {
  gap: number;
}

/** Puts the elements below in rows and columns. */
export class Grid extends UiElement {}
export interface Grid {
  gap: number;
  /** How many elements are side by side. */
  columns: number;
}

/** Shows a part of what is below, which can be scrolled. */
export class ScrollArea extends UiElement {
  /** How far it is scrolled, in pixels. It stops at the ends. */
  get scrollX(): number {
    return uiOf(this).box.scrollX;
  }

  set scrollX(x: number) {
    uiOf(this).box.scrollX = x;
  }

  get scrollY(): number {
    return uiOf(this).box.scrollY;
  }

  set scrollY(y: number) {
    uiOf(this).box.scrollY = y;
  }
}
export interface ScrollArea {
  /** Of the bar. */
  color: Color;
}

/** Is on or off. */
export class Toggle extends UiElement {
  /** Called when the player switches it. Not when a script does. */
  onChange(): void {}

  get changed(): Signal<Toggle> {
    return uiOf(this).changed;
  }
}
export interface Toggle {
  checked: boolean;
  text: string;
  font: string;
  fontSize: number;
  color: Color;
  gap: number;
  autofocus: boolean;
}

/** Chooses a number by dragging. */
export class Slider extends UiElement {
  /** Called when the player moves it. Not when a script does. */
  onChange(): void {}

  get changed(): Signal<Slider> {
    return uiOf(this).changed;
  }
}
export interface Slider {
  value: number;
  min: number;
  max: number;
  stepSize: number;
  color: Color;
  autofocus: boolean;
}

/** Shows a number as a bar. */
export class ProgressBar extends UiElement {}
export interface ProgressBar {
  value: number;
  min: number;
  max: number;
  color: Color;
}

/** One line to type in. */
export class TextInput extends UiElement {
  /** Called when the player types. Not when a script changes the text. */
  onChange(): void {}

  /** Called when Enter is pressed in it. */
  onSubmit(_text: string): void {}

  get changed(): Signal<TextInput> {
    return uiOf(this).changed;
  }

  get submitted(): Signal<string> {
    return uiOf(this).submitted;
  }
}
export interface TextInput {
  text: string;
  placeholder: string;
  maxLength: number;
  font: string;
  fontSize: number;
  color: Color;
  autofocus: boolean;
}

/** Gives a class properties that read and write what the engine keeps for the element. */
function define<T extends UiElement>(type: { readonly prototype: T }, names: readonly (keyof T & keyof ElementState)[]): void {
  for (const name of names) {
    Object.defineProperty(type.prototype, name, {
      configurable: true,
      get(this: UiElement) {
        return uiOf(this)[name];
      },
      set(this: UiElement, value: never) {
        (uiOf(this) as Record<typeof name, unknown>)[name] = value;
      },
    });
  }
}

const TEXT = ['text', 'font', 'fontSize', 'color'] as const;

define(UiElement, ['anchor', 'x', 'y', 'width', 'height', 'padding', 'background', 'edge', 'corner']);
define(Label, [...TEXT, 'align']);
define(Button, [...TEXT, 'align', 'autofocus']);
define(Picture, ['texture']);
define(Row, ['gap']);
define(Column, ['gap']);
define(Grid, ['gap', 'columns']);
define(ScrollArea, ['color']);
define(Toggle, [...TEXT, 'checked', 'gap', 'autofocus']);
define(Slider, ['value', 'min', 'max', 'stepSize', 'color', 'autofocus']);
define(ProgressBar, ['value', 'min', 'max', 'color']);
define(TextInput, [...TEXT, 'placeholder', 'maxLength', 'autofocus']);

const CLASSES: Readonly<Record<UiType, new (name?: string) => UiElement>> = {
  Label, Button, Picture, Panel, Row, Column, Grid, ScrollArea, Toggle, Slider, ProgressBar, TextInput,
};

addEngineClass(UiElement);
for (const [type, Class] of Object.entries(CLASSES)) {
  addEngineClass(Class);
  TYPES.set(Class, type as UiType);
}

/** The class that the nodes of a kind are made of. Its scripts have to extend it. */
export const classOf = (type: UiType): new (name?: string) => UiElement => CLASSES[type];

/** What a node has to be for a script. */
export const typeOfScript = (Script: Function): NodeType => TYPES.get(engineClassOf(Script)) ?? 'Node2D';
