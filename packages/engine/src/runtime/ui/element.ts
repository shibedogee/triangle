import { type Color } from '../../color.ts';
import type { Rect } from '../../math.ts';
import { type Affine, createAffine } from '../affine.ts';
import { placeRect } from '../bounds.ts';
import { parseColor, type Place } from '../files/check.ts';
import type { NodeDef } from '../files/scene-file.ts';
import { engineClassOf } from '../node.ts';
import type { NodeState } from '../node-state.ts';
import type { NodeContext, PartHooks } from '../parts.ts';
import { current } from '../running.ts';
import { Signal } from '../signal.ts';
import { Sprite } from '../sprite.ts';
import { type TextAlign, TextBlock } from '../text-block.ts';
import type { UiElement } from './elements.ts';
import { hasSetting, UI_SETTINGS, type UiAnchor, type UiSettings, type UiType } from './settings.ts';

/** How each kind looks unless the game says otherwise. */
const DEFAULTS: Partial<Record<UiType, { background?: number; padding?: number; corner?: number }>> = {
  Panel: { background: 0x20242f },
  Button: { background: 0x3a4256, padding: 10, corner: 6 },
  Toggle: { corner: 6 },
  Slider: { background: 0x3a4256, corner: 6 },
  ProgressBar: { background: 0x20242f, corner: 6 },
  TextInput: { background: 0x14171f, padding: 8, corner: 6 },
};

/** The methods that a script can write to hear of what the player does. */
type ElementHook = 'onClick' | 'onChange' | 'onSubmit';

/** Where an element is and what the player does with it, from picture to picture. */
export class UiBox {
  readonly owner: NodeState;
  /** Pixels, in the last picture. */
  width = 0;
  height = 0;
  /** From its top left corner to the screen. */
  readonly at: Affine = createAffine();
  /** The part of the screen that a `ScrollArea` above lets through. Null is all. */
  clip: Rect | null = null;
  /** Together with the elements above. */
  alpha = 1;
  isEnabled = true;
  hovered = false;
  pressed = false;
  /** The size of what is in a `ScrollArea`. */
  contentWidth = 0;
  contentHeight = 0;
  scrollX = 0;
  scrollY = 0;
  /** An image as the background. */
  picture: Sprite | null = null;
  /** What a `Picture` shows. */
  image: Sprite | null = null;
  /** The part of an input that fits, or its placeholder. */
  line: TextBlock | null = null;

  constructor(owner: NodeState) {
    this.owner = owner;
  }
}

/**
 * What the engine keeps for an element of the user interface. It has the settings of all kinds. The
 * classes that scripts see, in elements.ts, each show those that fit them.
 */
export class ElementState implements PartHooks {
  readonly type: UiType;
  readonly box: UiBox;
  /** Where images and fonts come from. Null is the running game. */
  context: NodeContext | null = null;

  x = 0;
  y = 0;
  width: number | null = null;
  height: number | null = null;
  padding: number;
  corner: number;
  align: TextAlign;
  color: Color = 0xffffff;
  enabled = true;
  gap = 0;
  placeholder = '';
  maxLength = Infinity;
  min = 0;
  max = 1;
  stepSize = 0;
  checked = false;
  autofocus = false;

  readonly clicked = new Signal<void>();
  readonly changed = new Signal<any>();
  readonly submitted = new Signal<string>();

  #anchor: UiAnchor | null = null;
  #background: Color | string | null;
  #edge: number | null = null;
  #texture: string | null = null;
  #columns = 2;
  #text = '';
  #value = 0;
  #font: string | null = null;
  #fontSize = 24;
  #words: TextBlock | null = null;

  constructor(type: UiType, owner: NodeState) {
    const { background = null, padding = 0, corner = 0 } = DEFAULTS[type] ?? {};
    this.type = type;
    this.box = new UiBox(owner);
    this.#background = background;
    this.padding = padding;
    this.corner = corner;
    this.align = type === 'Button' ? 'center' : 'left';
  }

  get node(): UiElement {
    return this.box.owner.node as UiElement;
  }

  get #context(): NodeContext {
    return this.context ?? current(`A ${this.type}`).scenes.context;
  }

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
    return placeRect({ x: 0, y: 0, width: this.box.width, height: this.box.height }, at);
  }

  /** Its text as a picture. */
  get words(): TextBlock {
    return (this.#words ??= new TextBlock(this.#context.assets, this.font, this.fontSize));
  }

  /** The part of a `TextInput` that is shown. */
  get line(): TextBlock {
    return (this.box.line ??= new TextBlock(this.#context.assets, this.font, this.fontSize));
  }

  get text(): string {
    return this.#text;
  }

  /** Takes numbers too, for scores. */
  set text(text: string) {
    this.#text = this.type === 'TextInput' ? this.fit(String(text)) : String(text);
  }

  /** What can be typed: one line, and not too long. */
  fit(text: string): string {
    const line = text.replaceAll(/\s*\n\s*/g, ' ');
    return line.length > this.maxLength ? line.slice(0, this.maxLength) : line;
  }

  get font(): string {
    return this.#font ?? this.#context.project.text.font;
  }

  set font(font: string) {
    // Without a game, as in the editor, nobody knows yet whether the file is there.
    if (this.#words !== null || this.context !== null) this.words.font = font;
    this.#font = font;
  }

  get fontSize(): number {
    return this.#fontSize;
  }

  set fontSize(size: number) {
    if (!(size > 0)) throw new RangeError(`The size of text must be above 0, not ${size}`);
    if (this.#words !== null) this.#words.size = size;
    this.#fontSize = size;
  }

  #sprite(path: string): Sprite {
    const { assets } = this.#context;
    const sprite = new Sprite(assets.texture(path), 1, assets);
    Object.assign(sprite.anchor, { x: 0, y: 0 });
    return sprite;
  }

  get background(): Color | string | null {
    return this.#background;
  }

  set background(background: Color | string | null) {
    const picture = typeof background === 'string' ? this.#sprite(background) : null;
    if (picture !== null) {
      const { width, height } = picture;
      const side = (length: number): number => Math.min(this.#edge ?? Math.floor(length / 3), length / 2);
      const [across, down] = [side(width), side(height)];
      picture.fit = 'nineSlice';
      picture.edges = { left: across, right: across, top: down, bottom: down };
    }
    this.box.picture = picture;
    this.#background = background;
  }

  get edge(): number | null {
    return this.#edge;
  }

  set edge(edge: number | null) {
    this.#edge = edge;
    if (this.box.picture !== null) this.background = this.#background;
  }

  get texture(): string | null {
    return this.#texture;
  }

  set texture(path: string | null) {
    this.box.image = path === null ? null : this.#sprite(path);
    this.#texture = path;
  }

  get columns(): number {
    return this.#columns;
  }

  set columns(columns: number) {
    this.#columns = Math.max(Math.round(columns), 1);
  }

  /** It stays between `min` and `max`. */
  get value(): number {
    return Math.min(Math.max(this.#value, this.min), Math.max(this.min, this.max));
  }

  set value(value: number) {
    const { stepSize: step, min } = this;
    // Without the second rounding, 3 steps of 0.1 would make 0.30000000000000004.
    this.#value = step === 0 ? value : Number((min + Math.round((value - min) / step) * step).toPrecision(12));
  }

  /** Calls the method of the script for something that the player did, and then those that listen. */
  tell(hook: ElementHook): void {
    const { node, box } = this;
    const what = this.text;
    const method = (node as unknown as Partial<Record<ElementHook, (text?: string) => unknown>>)[hook];
    if (typeof method === 'function') {
      current('Ui').errors.call(box.owner, hook, () => (hook === 'onSubmit' ? method.call(node, what) : method.call(node)));
    }
    if (hook === 'onClick') this.clicked.emit();
    else if (hook === 'onChange') this.changed.emit(node);
    else this.submitted.emit(what);
  }

  /** Whether the player can do something with it, so that it can have the focus. */
  get reacts(): boolean {
    if (['Button', 'Toggle', 'Slider', 'TextInput'].includes(this.type) || this.clicked.used) return true;
    const { node } = this;
    return node.onClick !== (engineClassOf(node.constructor).prototype as UiElement).onClick;
  }

  /** Whether it keeps the pointer from what is behind it. */
  get covers(): boolean {
    return this.reacts || this.type === 'ScrollArea' || (this.type === 'Panel' && this.#background !== null);
  }

  focus(): void {
    current('Ui').ui.focus(this);
  }

  enter(): void {
    if (this.autofocus) this.focus();
  }

  leave(): void {
    const { ui } = current('Ui');
    if (ui.focused === this) ui.focus(null);
    this.free();
  }

  free(): void {
    this.#words?.free();
    this.box.line?.free();
  }
}

/** Gives an element what its description says. `onProblem` is told what can't be used. */
export function applySettings(
  element: ElementState,
  def: Pick<NodeDef, keyof UiSettings>,
  onProblem: (key: keyof UiSettings, error: unknown) => void,
): void {
  const settings = element as unknown as Record<string, unknown>;
  for (const key of UI_SETTINGS) {
    const value = def[key];
    if (value === undefined || !hasSetting(element.type, key)) continue;
    const isColor = key === 'color' || (key === 'background' && typeof value === 'string' && value.startsWith('#'));
    try {
      settings[key] = isColor ? parseColor(value as string) : value;
    } catch (error) {
      onProblem(key, error);
    }
  }
}

/** The same for a running game, where a problem ends it. */
export function useSettings(element: ElementState, def: Pick<NodeDef, keyof UiSettings>, at: Place): void {
  applySettings(element, def, (key, error) => {
    at.key(key).fail(`can't be used: ${error instanceof Error ? error.message : String(error)}`, error);
  });
}
