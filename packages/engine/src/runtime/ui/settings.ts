/** The kinds of elements that the user interface has, and what a scene file can say about each. */
import {
  boolean,
  type Check,
  color,
  integer,
  notNegative,
  number,
  oneOf,
  type Place,
  positive,
  text,
  words,
} from '../files/check.ts';
import type { TextAlign } from '../text-block.ts';

export const UI_TYPES = [
  'Label', 'Button', 'Picture', 'Panel', 'Row', 'Column', 'Grid', 'ScrollArea', 'Toggle', 'Slider', 'ProgressBar', 'TextInput',
] as const;

/** The kinds of elements, by the names of their classes. */
export type UiType = (typeof UI_TYPES)[number];

export const isUiType = (type: string | undefined): type is UiType => (UI_TYPES as readonly (string | undefined)[]).includes(type);

const ANCHORS = [
  'topLeft', 'top', 'topRight', 'left', 'center', 'right', 'bottomLeft', 'bottom', 'bottomRight', 'fill',
] as const;

/** Which part of the screen, or of the element above, an element holds on to. */
export type UiAnchor = (typeof ANCHORS)[number];

/**
 * What a scene file can say about an element, beside what it can say about every node. Each has the
 * name of the property that scripts change. Sizes are pixels of the game's resolution, not meters.
 */
export interface UiSettings {
  /**
   * Default `topLeft`. In a row, `top`, `center` and `bottom` say where the element is across it,
   * in a column `left`, `center` and `right`, and `fill` takes the room that the others leave.
   */
  readonly anchor?: UiAnchor;
  /** Pixels to the right of the anchor. With `fill`, what stays free at the left and right. Default 0. */
  readonly x?: number;
  /** Pixels below the anchor. With `fill`, what stays free at the top and bottom. Default 0. */
  readonly y?: number;
  /** Pixels. By default as large as what is in it. */
  readonly width?: number;
  readonly height?: number;
  /** Pixels between the edge and what is in it. Default 10 for a button, 8 for a text input, or else 0. */
  readonly padding?: number;
  /** `#RRGGBB`, or an image that is stretched with its corners kept. Null is nothing. */
  readonly background?: string | null;
  /** How many pixels at each side of a background image are kept as they are. Default a third of it. */
  readonly edge?: number;
  /** Rounds the corners of a background color. Pixels. Default 0 for what holds others, pictures and labels, or else 6. */
  readonly corner?: number;
  /** The words of a label, button, toggle or text input. */
  readonly text?: string;
  /** Default the project's font. */
  readonly font?: string;
  /** Height of a line in pixels. Default 24. */
  readonly fontSize?: number;
  /** `#RRGGBB`. Of the words, or of the bar. Default white. */
  readonly color?: string;
  /** Where the words of a label or button are. Default `left`, or `center` for a button. */
  readonly align?: TextAlign;
  /** The image of a picture. */
  readonly texture?: string;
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
  /** Default 1. */
  readonly max?: number;
  /** A slider goes from one multiple of this to the next. Default 0: any number. */
  readonly stepSize?: number;
  /** Where a slider or progress bar is. Default 0. */
  readonly value?: number;
  /** Whether a toggle is on. */
  readonly checked?: boolean;
  /** Gives keys and the gamepad to it when it appears, such as to the first button of a menu. */
  readonly autofocus?: boolean;
}

const checkBackground: Check = (value, at) => {
  if (value === null) return;
  if (typeof value === 'string' && value.startsWith('#')) color(value, at);
  else text(value, at);
};

const WITH_WORDS: readonly UiType[] = ['Label', 'Button', 'Toggle', 'TextInput'];
const WITH_VALUE: readonly UiType[] = ['Slider', 'ProgressBar'];

/** The checks, and the kinds that each setting is for if it isn't for all. What limits others comes first. */
const SETTINGS: Readonly<Record<keyof UiSettings, readonly [check: Check, types?: readonly UiType[]]>> = {
  anchor: [oneOf(...ANCHORS)],
  x: [number],
  y: [number],
  width: [notNegative],
  height: [notNegative],
  padding: [notNegative],
  edge: [notNegative],
  background: [checkBackground],
  corner: [notNegative],
  font: [text, WITH_WORDS],
  fontSize: [positive, WITH_WORDS],
  color: [color, [...WITH_WORDS, ...WITH_VALUE, 'ScrollArea']],
  align: [oneOf('left', 'center', 'right'), ['Label', 'Button']],
  texture: [text, ['Picture']],
  gap: [notNegative, ['Row', 'Column', 'Grid', 'Toggle']],
  columns: [integer(1, Infinity), ['Grid']],
  placeholder: [words, ['TextInput']],
  maxLength: [integer(1, Infinity), ['TextInput']],
  text: [words, WITH_WORDS],
  min: [number, WITH_VALUE],
  max: [number, WITH_VALUE],
  stepSize: [notNegative, ['Slider']],
  value: [number, WITH_VALUE],
  checked: [boolean, ['Toggle']],
  autofocus: [boolean, ['Button', 'Toggle', 'Slider', 'TextInput']],
};

export const UI_SETTINGS = Object.keys(SETTINGS) as readonly (keyof UiSettings)[];

export const isUiSetting = (key: string): key is keyof UiSettings => Object.hasOwn(SETTINGS, key);

export const hasSetting = (type: UiType, key: keyof UiSettings): boolean => SETTINGS[key][1]?.includes(type) ?? true;

/** Checks one setting of an element of this kind. */
export function checkSetting(type: UiType, key: keyof UiSettings, value: unknown, at: Place): void {
  const [check, types = UI_TYPES] = SETTINGS[key];
  if (!types.includes(type)) at.key(key).fail(`is not for a ${type}, only for: ${types.join(', ')}`);
  check(value, at.key(key));
}
