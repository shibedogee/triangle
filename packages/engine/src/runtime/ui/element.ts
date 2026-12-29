import type { Color } from '../../color.ts';
import type { Rect } from '../../math.ts';
import { type Affine, createAffine } from '../affine.ts';
import type { Assets } from '../assets.ts';
import { placeRect } from '../bounds.ts';
import {
  boolean,
  type Check,
  color,
  integer,
  notNegative,
  number,
  object,
  oneOf,
  optional,
  pair,
  parseColor,
  type Place,
  positive,
  text,
} from '../files/check.ts';
import type { NodeState } from '../node-state.ts';
import type { NodeContext, PartHooks } from '../parts.ts';
import { current } from '../running.ts';
import { Signal, type Unsubscribe } from '../signal.ts';
import { Sprite } from '../sprite.ts';
import { type TextAlign, TextBlock } from '../text-block.ts';
import { checkAlign, words } from '../text.ts';

const KINDS = [
  'panel', 'label', 'image', 'button', 'toggle', 'slider', 'progress', 'input', 'row', 'column', 'grid', 'scroll',
] as const;

/**
 * What an element of the user interface is.
 *
 * - `panel`: a box with a color or an image
 * - `label`: text
 * - `image`: an image
 * - `button`: can be clicked
 * - `toggle`: is on or off
 * - `slider`: chooses a number by dragging
 * - `progress`: shows a number as a bar
 * - `input`: one line to type in
 * - `row`, `column`, `grid`: put the elements below side by side, one under the other, or both
 * - `scroll`: shows a part of what is below, which can be scrolled
 */
export type UiKind = (typeof KINDS)[number];

const ANCHORS = [
  'topLeft', 'top', 'topRight', 'left', 'center', 'right', 'bottomLeft', 'bottom', 'bottomRight', 'fill',
] as const;

/** Which part of the screen, or of the element above, an element holds on to. */
export type UiAnchor = (typeof ANCHORS)[number];

/** What an element is made from. Sizes are pixels of the game's resolution, not meters. */
export interface UiDef {
  readonly kind: UiKind;
  /**
   * Default `topLeft`. In a row, `top`, `center` and `bottom` say where the element is across it,
   * in a column `left`, `center` and `right`, and `fill` takes the room that the others leave.
   */
  readonly anchor?: UiAnchor;
  /** Pixels away from the anchor. With `fill`, what stays free at each side. Default [0, 0]. */
  readonly offset?: readonly [x: number, y: number];
  /** Pixels. By default as large as what is in it. */
  readonly size?: readonly [width: number, height: number];
  /** Like `size`, for one of the two alone. */
  readonly width?: number;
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
  readonly font?: string;
  /** Height of a line in pixels. Default 24. */
  readonly fontSize?: number;
  /** `#RRGGBB`. Default white. */
  readonly color?: string;
  /** Where the text is. Default `center` for a button, or else `left`. */
  readonly align?: TextAlign;
  /** `#RRGGBB` or an image, which is stretched with its corners kept. */
  readonly background?: string;
  /** How many pixels at each side of a background image are kept as they are. Default a third of it. */
  readonly edge?: number;
  /** Rounds the corners of a background color. Pixels. Default 6 for a button, toggle, input, slider and progress. */
  readonly corner?: number;
  /** The number of a slider or progress bar. Default 0. */
  readonly value?: number;
  readonly min?: number;
  /** Default 1. */
  readonly max?: number;
  /** A slider goes from one multiple of this to the next. Default 0: any number. */
  readonly stepSize?: number;
  /** Whether a toggle is on. */
  readonly checked?: boolean;
  /** False makes it gray and ignores clicks, here and below. */
  readonly enabled?: boolean;
  /** Gives keys and the gamepad to it when it appears, such as to the first button of a menu. */
  readonly focused?: boolean;
}

const checkBackground: Check = (value, at) => {
  if (typeof value === 'string' && value.startsWith('#')) color(value, at);
  else text(value, at);
};

/** The kinds that each setting is for, if it isn't for all. */
const USES: Partial<Record<keyof UiDef, readonly UiKind[]>> = {
  gap: ['row', 'column', 'grid', 'toggle'],
  columns: ['grid'],
  text: ['label', 'button', 'toggle', 'input'],
  placeholder: ['input'],
  maxLength: ['input'],
  value: ['slider', 'progress'],
  min: ['slider', 'progress'],
  max: ['slider', 'progress'],
  stepSize: ['slider'],
  checked: ['toggle'],
};

const checkKeys = object<UiDef>({
  kind: oneOf(...KINDS),
  anchor: optional(oneOf(...ANCHORS)),
  offset: optional(pair(number)),
  size: optional(pair(notNegative)),
  width: optional(notNegative),
  height: optional(notNegative),
  padding: optional(notNegative),
  gap: optional(notNegative),
  columns: optional(integer(1, Infinity)),
  text: optional(words),
  placeholder: optional(words),
  maxLength: optional(integer(1, Infinity)),
  font: optional(text),
  fontSize: optional(positive),
  color: optional(color),
  align: optional(checkAlign),
  background: optional(checkBackground),
  edge: optional(notNegative),
  corner: optional(notNegative),
  value: optional(number),
  min: optional(number),
  max: optional(number),
  stepSize: optional(notNegative),
  checked: optional(boolean),
  enabled: optional(boolean),
  focused: optional(boolean),
});

export const checkUi: Check = (value, at) => {
  checkKeys(value, at);
  const def = value as UiDef;
  for (const [key, kinds] of Object.entries(USES)) {
    if (def[key as keyof UiDef] !== undefined && !kinds.includes(def.kind)) {
      at.key(key).fail(`is not for a ${def.kind}, only for: ${kinds.join(', ')}`);
    }
  }
};

/** How each kind looks unless the game says otherwise. */
const DEFAULTS: Partial<Record<UiKind, { background?: number; padding?: number; corner?: number }>> = {
  panel: { background: 0x20242f },
  button: { background: 0x3a4256, padding: 10, corner: 6 },
  toggle: { corner: 6 },
  slider: { background: 0x3a4256, corner: 6 },
  progress: { background: 0x20242f, corner: 6 },
  input: { background: 0x14171f, padding: 8, corner: 6 },
};

/** What the engine keeps for an element from picture to picture. */
export class UiBox {
  readonly owner: NodeState;
  readonly assets: Assets;
  /** Pixels, in the last picture. */
  width = 0;
  height = 0;
  /** From its top left corner to the screen. */
  readonly at: Affine = createAffine();
  /** The part of the screen that a `scroll` above lets through. Null is all. */
  clip: Rect | null = null;
  /** Together with the elements above. */
  alpha = 1;
  isEnabled = true;
  hovered = false;
  pressed = false;
  /** The size of what is in a `scroll`. */
  contentWidth = 0;
  contentHeight = 0;
  scrollX = 0;
  scrollY = 0;

  readonly clicked = new Signal<void>();
  readonly changed = new Signal<UiElement>();
  readonly submitted = new Signal<string>();
  /** The words, and an image behind them. */
  readonly words: TextBlock;
  picture: Sprite | null = null;
  /** The part of an input that fits, or its placeholder. */
  line: TextBlock | null = null;

  constructor(owner: NodeState, assets: Assets, font: string, fontSize: number) {
    this.owner = owner;
    this.assets = assets;
    this.words = new TextBlock(assets, font, fontSize);
  }
}

/**
 * An element of the game's user interface. It is drawn on top of the world and doesn't move with
 * the camera. All kinds have the same properties. Setting one that the kind doesn't use, such as
 * `value` on a label, throws an error.
 */
export class UiElement implements PartHooks {
  readonly kind: UiKind;
  /** Pixels to the right of the anchor. */
  x: number;
  /** Pixels below the anchor. */
  y: number;
  /** Pixels. Null is as large as what is in it. */
  width: number | null;
  height: number | null;
  padding: number;
  /** Rounds the corners of a background color. */
  corner: number;
  /** Where the text is. */
  align: TextAlign;
  /** 0xRRGGBB. The color of the text, or of the bar. */
  color: Color;
  /** False makes it gray and ignores clicks, here and below. */
  enabled: boolean;
  /** For the engine. */
  readonly box: UiBox;

  #anchor: UiAnchor | null;
  #background: Color | string | null = null;
  readonly #edge: number | null;
  #gap: number;
  #columns: number;
  #text = '';
  #placeholder: string;
  #maxLength: number;
  #min: number;
  #max: number;
  #stepSize: number;
  #value = 0;
  #checked: boolean;
  readonly #startsFocused: boolean;

  constructor(def: UiDef, box: UiBox) {
    const { kind, offset = [0, 0], size } = def;
    const defaults = DEFAULTS[kind] ?? {};
    this.kind = kind;
    this.box = box;
    [this.x, this.y] = offset;
    this.width = def.width ?? size?.[0] ?? null;
    this.height = def.height ?? size?.[1] ?? null;
    this.padding = def.padding ?? defaults.padding ?? 0;
    this.corner = def.corner ?? defaults.corner ?? 0;
    this.align = def.align ?? (kind === 'button' ? 'center' : 'left');
    this.color = parseColor(def.color ?? '#ffffff');
    this.enabled = def.enabled ?? true;
    this.#anchor = def.anchor ?? null;
    this.#edge = def.edge ?? null;
    this.#gap = def.gap ?? 0;
    this.#columns = def.columns ?? 2;
    this.#placeholder = def.placeholder ?? '';
    this.#maxLength = def.maxLength ?? Infinity;
    this.#min = def.min ?? 0;
    this.#max = def.max ?? 1;
    this.#stepSize = def.stepSize ?? 0;
    this.#checked = def.checked ?? false;
    this.#startsFocused = def.focused ?? false;
    if (def.text !== undefined) this.text = def.text;
    if (def.value !== undefined) this.value = def.value;
    this.background = def.background?.startsWith('#')
      ? parseColor(def.background)
      : (def.background ?? defaults.background ?? null);
  }

  #need(setting: keyof UiDef): void {
    const kinds = USES[setting];
    if (kinds === undefined || kinds.includes(this.kind)) return;
    throw new Error(
      `"${this.box.owner.name}" is a ${this.kind}, which has no ${setting}. These have one: ${kinds.join(', ')}`,
    );
  }

  /** What it holds on to. */
  get anchor(): UiAnchor {
    return this.#anchor ?? 'topLeft';
  }

  set anchor(anchor: UiAnchor) {
    this.#anchor = anchor;
  }

  /** Null as long as nobody has chosen one, for rows and columns. */
  get ownAnchor(): UiAnchor | null {
    return this.#anchor;
  }

  /** Where it was on the screen in the last picture. */
  get bounds(): Rect {
    const { width, height, at, owner } = this.box;
    if (width === 0 && height === 0 && owner.tree !== null) current('Ui').ui.arrange(owner.tree);
    return placeRect({ x: 0, y: 0, width, height }, at);
  }

  /** The words of a label, button or toggle, or what was typed in an input. */
  get text(): string {
    return this.#text;
  }

  /** Takes numbers too, for scores. */
  set text(text: string) {
    this.#need('text');
    this.#text = this.kind === 'input' ? this.fit(String(text)) : String(text);
  }

  /** What can be typed: one line, and not too long. */
  fit(text: string): string {
    const line = text.replaceAll(/\s*\n\s*/g, ' ');
    return line.length > this.#maxLength ? line.slice(0, this.#maxLength) : line;
  }

  /** What an empty input shows. */
  get placeholder(): string {
    return this.#placeholder;
  }

  set placeholder(text: string) {
    this.#need('placeholder');
    this.#placeholder = String(text);
  }

  get maxLength(): number {
    return this.#maxLength;
  }

  set maxLength(count: number) {
    this.#need('maxLength');
    this.#maxLength = count;
  }

  get font(): string {
    return this.box.words.font;
  }

  /** The file has to be loaded. */
  set font(font: string) {
    this.box.words.font = font;
  }

  /** Height of a line in pixels. */
  get fontSize(): number {
    return this.box.words.size;
  }

  set fontSize(size: number) {
    if (!(size > 0)) throw new RangeError(`The size of text must be above 0, not ${size}`);
    this.box.words.size = size;
  }

  /** A color or an image. Null is nothing. */
  get background(): Color | string | null {
    return this.#background;
  }

  set background(background: Color | string | null) {
    const { box } = this;
    box.picture = null;
    if (typeof background === 'string') {
      const texture = box.assets.texture(background);
      box.picture = new Sprite(texture, 1, box.assets);
      Object.assign(box.picture.anchor, { x: 0, y: 0 });
      if (this.kind !== 'image') {
        const side = (length: number): number => Math.min(this.#edge ?? Math.floor(length / 3), length / 2);
        const [across, down] = [side(texture.width), side(texture.height)];
        box.picture.fit = 'nineSlice';
        box.picture.edges = { left: across, right: across, top: down, bottom: down };
      }
    }
    this.#background = background;
  }

  /** Pixels between the elements of a row, column or grid. */
  get gap(): number {
    return this.#gap;
  }

  set gap(gap: number) {
    this.#need('gap');
    this.#gap = gap;
  }

  /** How many elements a grid has side by side. */
  get columns(): number {
    return this.#columns;
  }

  set columns(columns: number) {
    this.#need('columns');
    this.#columns = Math.max(Math.round(columns), 1);
  }

  /** The number of a slider or progress bar. It stays between `min` and `max`. */
  get value(): number {
    return Math.min(Math.max(this.#value, this.#min), Math.max(this.#min, this.#max));
  }

  set value(value: number) {
    this.#need('value');
    const step = this.#stepSize;
    // Without the second rounding, 3 steps of 0.1 would make 0.30000000000000004.
    this.#value =
      step === 0 ? value : Number((this.#min + Math.round((value - this.#min) / step) * step).toPrecision(12));
  }

  get min(): number {
    return this.#min;
  }

  set min(min: number) {
    this.#need('min');
    this.#min = min;
  }

  get max(): number {
    return this.#max;
  }

  set max(max: number) {
    this.#need('max');
    this.#max = max;
  }

  /** A slider goes from one multiple of this to the next. 0 is any number. */
  get stepSize(): number {
    return this.#stepSize;
  }

  set stepSize(size: number) {
    this.#need('stepSize');
    this.#stepSize = size;
  }

  /** Whether a toggle is on. */
  get checked(): boolean {
    return this.#checked;
  }

  set checked(checked: boolean) {
    this.#need('checked');
    this.#checked = Boolean(checked);
  }

  /** How far a `scroll` is scrolled, in pixels. It stops at the ends. */
  get scrollX(): number {
    return this.box.scrollX;
  }

  set scrollX(x: number) {
    this.box.scrollX = x;
  }

  get scrollY(): number {
    return this.box.scrollY;
  }

  set scrollY(y: number) {
    this.box.scrollY = y;
  }

  /** Whether the pointer is over it. */
  get hovered(): boolean {
    return this.box.hovered;
  }

  /** Whether keys and the gamepad go to it. */
  get focused(): boolean {
    return current('Ui').ui.focused === this;
  }

  /** Sends keys and the gamepad to it. */
  focus(): void {
    current('Ui').ui.focus(this);
  }

  /** Called when it is clicked, tapped, or chosen with a key or the gamepad. */
  onClick(listener: () => void): Unsubscribe {
    return this.box.clicked.on(listener);
  }

  /** Called when the player changes a toggle, slider or input. Not when a script does. */
  onChange(listener: (element: UiElement) => void): Unsubscribe {
    return this.box.changed.on(listener);
  }

  /** Called when Enter is pressed in an input. */
  onSubmit(listener: (text: string) => void): Unsubscribe {
    return this.box.submitted.on(listener);
  }

  /** Whether the player can do something with it, so that it can have the focus. */
  get reacts(): boolean {
    return ['button', 'toggle', 'slider', 'input'].includes(this.kind) || this.box.clicked.used;
  }

  /** Whether it keeps the pointer from what is behind it. */
  get covers(): boolean {
    return this.reacts || this.kind === 'scroll' || (this.kind === 'panel' && this.#background !== null);
  }

  enter(): void {
    if (this.#startsFocused) this.focus();
  }

  leave(): void {
    const { ui } = current('Ui');
    if (ui.focused === this) ui.focus(null);
    this.box.words.free();
    this.box.line?.free();
  }
}

export function makeUi(def: UiDef, owner: NodeState, _at: Place, { assets, project }: NodeContext): UiElement {
  return new UiElement(def, new UiBox(owner, assets, def.font ?? project.text.font, def.fontSize ?? 24));
}
