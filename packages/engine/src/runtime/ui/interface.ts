import type { Vec2 } from '../../math.ts';
import { Rect } from '../../math.ts';
import type { View } from '../../render/types.ts';
import { type Placement, poseToLocal } from '../affine.ts';
import type { DisplayState, TextField } from '../display.ts';
import type { InputState } from '../input/input.ts';
import type { Pointer } from '../input/pointer.ts';
import { stateOf } from '../node.ts';
import { api, current } from '../running.ts';
import type { SceneTree } from '../scene-tree.ts';
import type { ElementState } from './element.ts';
import type { UiElement } from './elements.ts';
import { Layout } from './layout.ts';
import { type Caret, UiPainter } from './paint.ts';

/** Pixels that a pointer goes before it scrolls what it holds instead of clicking it. */
const SCROLL_START = 8;
/** Seconds until a key that is held moves the focus again, and from then on. */
const FIRST_REPEAT = 0.4;
const NEXT_REPEAT = 0.12;
/** Seconds in which scrolling that was let go gets slow. */
const GLIDE = 0.25;

const CONFIRM = ['Enter', 'NumpadEnter', 'Space'] as const;
const ARROWS: Readonly<Record<string, readonly [x: number, y: number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const PAD_ARROWS: readonly (readonly [button: number, x: number, y: number])[] = [
  [12, 0, -1],
  [13, 0, 1],
  [14, -1, 0],
  [15, 1, 0],
];
const KEYS = [...CONFIRM, ...Object.keys(ARROWS), 'Tab'];
/** What an element with the focus keeps from the actions of the game. */
const TAKEN = new Set([...KEYS, 'gamepad 0', 'gamepad 12', 'gamepad 13', 'gamepad 14', 'gamepad 15', 'stick 0', 'stick 1']);

/** What a pointer that went down on an element does. */
interface Grip {
  readonly element: ElementState;
  readonly start: Vec2;
  /** The `ScrollArea` that moves along with the pointer. */
  scroll: ElementState | null;
}

/** The user interface of a running game: where its elements are, and what the player does with them. */
export class UiState {
  /** Whether arrow keys and the gamepad move the focus from element to element. */
  navigation = true;
  #scale = 1;
  #focused: ElementState | null = null;
  readonly #display: DisplayState;
  readonly #input: InputState;
  readonly #layouts = new Map<SceneTree, Layout>();
  readonly #painter: UiPainter;
  /** The scenes of the last picture, the lowest first. */
  #trees: readonly SceneTree[] = [];
  readonly #grips = new Map<Pointer, Grip>();
  /** A `ScrollArea` that goes on after it was let go, in pixels per second. */
  #gliding: { readonly element: ElementState; speedX: number; speedY: number } | null = null;
  /** The direction that is held, and seconds until it counts again. */
  #held = '';
  #repeat = 0;
  /** `last` is what both had in the last frame, to see which of them has changed. */
  #field: { readonly element: ElementState; readonly field: TextField; last: string } | null = null;
  #time = 0;

  /** With `onPixels`, everything but the letters of a font file is drawn on whole pixels of the game. */
  constructor(display: DisplayState, input: InputState, onPixels = false) {
    this.#painter = new UiPainter(onPixels ? 1 : 0);
    this.#display = display;
    this.#input = input;
    input.isCovered = (x, y) => this.find(x, y) !== null;
    // Phones show their keyboard only while they tell of the finger, and not in the next frame.
    input.onLift = (x, y) => {
      const element = this.find(x, y);
      if (element?.type !== 'TextInput' || !element.box.isEnabled) return;
      for (const grip of this.#grips.values()) if (grip.element === element) this.focus(element);
    };
  }

  /** Makes everything larger or smaller, for players who need it. */
  get scale(): number {
    return this.#scale;
  }

  set scale(scale: number) {
    if (!(scale > 0)) throw new RangeError(`The scale of the user interface must be above 0, not ${scale}`);
    this.#scale = scale;
  }

  // Places

  /** Works out where the elements of a scene are now. */
  arrange(tree: SceneTree): readonly ElementState[] {
    let layout = this.#layouts.get(tree);
    if (layout === undefined) this.#layouts.set(tree, (layout = new Layout()));
    if (!tree.hasInterface) {
      layout.elements.length = 0;
      return layout.elements;
    }
    const { width, height, safeArea } = this.#display;
    const scale = this.#scale;
    const screen = { x: 0, y: 0, width: width / scale, height: height / scale };
    const safe = {
      x: safeArea.left / scale,
      y: safeArea.top / scale,
      width: (width - safeArea.left - safeArea.right) / scale,
      height: (height - safeArea.top - safeArea.bottom) / scale,
    };
    layout.update(stateOf(tree.root), screen, safe, scale);
    return layout.elements;
  }

  /** The element in front at a point of the picture, as it was last drawn, if it is in the way of a click. */
  find(x: number, y: number): ElementState | null {
    for (const tree of this.#trees.toReversed()) {
      const found = this.#layouts.get(tree)?.elements.findLast((element) => element.covers && isAt(element, x, y));
      if (found !== undefined) return found;
    }
    return null;
  }

  /** Whether the pointer is over an element. */
  get pointerOver(): boolean {
    const { pointer } = this.#input;
    return this.#grips.has(pointer) || (pointer.inside && this.find(pointer.x, pointer.y) !== null);
  }

  // Focus

  get focused(): ElementState | null {
    return this.#focused;
  }

  focus(element: ElementState | null): void {
    if (element === this.#focused) return;
    if (this.#field !== null) {
      this.#field.field.close();
      this.#field = null;
    }
    this.#focused = element;
    if (element === null) return;
    this.#reveal(element);
    if (element.type !== 'TextInput') return;
    const { text, maxLength } = element;
    this.#field = { element, field: this.#display.page.openField({ text, maxLength }), last: text };
    this.#time = 0;
  }

  /** Scrolls so that an element can be seen. */
  #reveal(element: ElementState): void {
    for (const scroll of scrollsAbove(element)) {
      const { box } = scroll;
      const inside = scroll.bounds;
      const { x, y, width, height } = element.bounds;
      const toShow = (start: number, length: number, from: number, room: number): number =>
        start < from ? start - from : start + length > from + room ? Math.min(start + length - from - room, start - from) : 0;
      box.scrollX += toShow(x, width, inside.x, inside.width) / this.#scale;
      box.scrollY += toShow(y, height, inside.y, inside.height) / this.#scale;
    }
  }

  /** What the focus can go to, in the scene on top that has anything. */
  get #choices(): readonly ElementState[] {
    for (const tree of this.#trees.toReversed()) {
      const elements = this.#layouts.get(tree)?.elements ?? [];
      const choices = elements.filter((element) => {
        if (!element.reacts || !element.box.isEnabled || element.box.alpha <= 0) return false;
        const { x, y } = Rect.center(element.bounds);
        const { clip } = element.box;
        if (clip !== null && !Rect.contains(clip, x, y)) return true;
        // A menu in front keeps the focus away from what it hides.
        const front = this.find(x, y);
        return front === null || front === element || isBelow(front, element) || isBelow(element, front);
      });
      if (choices.length > 0) return choices;
    }
    return [];
  }

  // Each frame

  /** Lets the player use the elements. `seconds` is real time. */
  update(trees: readonly SceneTree[], seconds: number): void {
    this.#trees = trees;
    for (const tree of this.#layouts.keys()) if (!trees.includes(tree)) this.#layouts.delete(tree);
    this.#time += seconds;
    const focused = this.#focused;
    if (focused !== null && (focused.box.owner.destroyed || !this.#isShown(focused))) this.focus(null);
    this.#point(seconds);
    this.#type();
    if (this.navigation) this.#navigate(seconds);
    this.#takeKeys();
  }

  #isShown(element: ElementState): boolean {
    const { tree } = element.box.owner;
    const elements = tree === null ? undefined : this.#layouts.get(tree)?.elements;
    // Before its first picture nobody knows.
    return elements === undefined || !this.#trees.includes(tree!) || elements.length === 0 || (elements.includes(element) && element.box.isEnabled);
  }

  #point(seconds: number): void {
    const input = this.#input;
    const { pointers } = input;
    const over = new Set<ElementState>();
    let wheelOver: ElementState | null = null;
    for (const pointer of this.#grips.keys()) if (!pointers.includes(pointer)) this.#letGo(pointer, null);
    for (const pointer of pointers) {
      const found = this.find(pointer.x, pointer.y);
      const grip = this.#grips.get(pointer);
      if (found !== null && (grip === undefined || grip.element === found)) over.add(found);
      if (pointer.kind === 'mouse') wheelOver = found;
      if (pointer.pressed && pointer.button === 0 && grip === undefined && found !== null) this.#take(pointer, found);
      this.#drag(pointer, seconds);
      if (pointer.released) this.#letGo(pointer, found);
    }
    for (const tree of this.#trees) {
      for (const element of this.#layouts.get(tree)?.elements ?? []) {
        element.box.hovered = over.has(element);
        element.box.pressed = false;
      }
    }
    for (const { element, scroll } of this.#grips.values()) element.box.pressed = scroll === null && over.has(element);

    const [scroll] = wheelOver === null ? [] : scrollsAbove(wheelOver, true);
    input.scrolls = scroll !== undefined;
    if (scroll !== undefined && input.wheel !== 0) scroll.box.scrollY += input.wheel / this.#scale;
    this.#glide(seconds);
  }

  #take(pointer: Pointer, element: ElementState): void {
    this.#gliding = null;
    this.#grips.set(pointer, { element, start: { x: pointer.x, y: pointer.y }, scroll: null });
    // Clicking beside an input ends typing.
    if (this.#field !== null && this.#field.element !== element) this.focus(null);
  }

  #drag(pointer: Pointer, seconds: number): void {
    const grip = this.#grips.get(pointer);
    if (grip === undefined) return;
    const { element, start } = grip;
    if (element.type === 'Slider') {
      const { x, y } = pointer.moved;
      if (element.box.isEnabled && (pointer.pressed || x !== 0 || y !== 0)) this.#slideTo(element, pointer);
      return;
    }
    if (grip.scroll === null) {
      if (Math.hypot(pointer.x - start.x, pointer.y - start.y) < SCROLL_START) return;
      const [scroll] = scrollsAbove(element, true);
      if (scroll === undefined) return;
      grip.scroll = scroll;
    }
    const { x, y } = pointer.moved;
    grip.scroll.box.scrollX -= x / this.#scale;
    grip.scroll.box.scrollY -= y / this.#scale;
    if (seconds > 0) {
      this.#gliding = { element: grip.scroll, speedX: -x / this.#scale / seconds, speedY: -y / this.#scale / seconds };
    }
  }

  #glide(seconds: number): void {
    const gliding = this.#gliding;
    if (gliding === null || [...this.#grips.values()].some(({ scroll }) => scroll === gliding.element)) return;
    gliding.element.box.scrollX += gliding.speedX * seconds;
    gliding.element.box.scrollY += gliding.speedY * seconds;
    const slower = Math.exp(-seconds / GLIDE);
    gliding.speedX *= slower;
    gliding.speedY *= slower;
    if (Math.hypot(gliding.speedX, gliding.speedY) < 5) this.#gliding = null;
  }

  #slideTo(element: ElementState, pointer: Pointer): void {
    const { box, min, max } = element;
    const inside: Placement = { x: 0, y: 0, rotation: 0 };
    if (!poseToLocal(inside, box.at, { x: pointer.x, y: pointer.y, rotation: 0 })) return;
    // The knob stays inside, so it is half its width away from the end when it is there.
    const knob = Math.min(box.height, box.width) / 2;
    const part = Math.min(Math.max((inside.x - knob) / Math.max(box.width - 2 * knob, 1), 0), 1);
    this.#setValue(element, min + part * (max - min));
  }

  #setValue(element: ElementState, value: number): void {
    const before = element.value;
    element.value = value;
    if (element.value !== before) element.tell('onChange');
  }

  #letGo(pointer: Pointer, found: ElementState | null): void {
    const grip = this.#grips.get(pointer);
    this.#grips.delete(pointer);
    if (grip === undefined || grip.scroll !== null || grip.element !== found) return;
    if (found.type === 'TextInput') {
      if (!found.box.isEnabled) return;
      this.focus(found);
      if (this.#field === null) return;
      const letter = this.#painter.letterAt(found, pointer.x, pointer.y);
      this.#field.field.selection = [letter, letter];
      this.#time = 0;
    } else {
      this.#click(found);
    }
  }

  #click(element: ElementState): void {
    if (!element.box.isEnabled) return;
    if (element.type === 'Toggle') {
      element.checked = !element.checked;
      element.tell('onChange');
    }
    element.tell('onClick');
  }

  /** Brings what the player has typed into the element. */
  #type(): void {
    if (this.#field === null) return;
    const { element, field } = this.#field;
    if (element.text !== this.#field.last) {
      // A script has set it.
      field.text = element.text;
    } else if (field.text !== element.text) {
      const before = element.text;
      element.text = field.text;
      this.#time = 0;
      if (element.text !== before) element.tell('onChange');
    }
    this.#field.last = element.text;
    for (const key of field.takeKeys()) {
      if (this.#field?.field !== field) return;
      if (key === 'Enter') element.tell('onSubmit');
      else if (key === 'Escape') this.focus(null);
      else if (key === 'Tab' || key === 'BackTab') this.#step(key === 'Tab' ? 1 : -1);
      else this.#move(ARROWS[key]!);
    }
    if (this.#field?.field === field) field.place(element.bounds);
  }

  // Keys and the gamepad

  #navigate(seconds: number): void {
    if (this.#field !== null) return;
    const input = this.#input;
    const focused = this.#focused;
    /** Without the focus on anything, only keys that the game doesn't use can start with it. */
    const isFree = (source: string): boolean => focused !== null || !input.hasAction(source);

    const direction = this.#direction(isFree);
    if (direction !== null) {
      const [x, y] = direction;
      const key = `${x} ${y}`;
      this.#repeat = key === this.#held ? this.#repeat - seconds : 0;
      if (this.#repeat <= 0) {
        this.#repeat += key === this.#held ? NEXT_REPEAT : FIRST_REPEAT;
        if (focused?.type === 'Slider' && x !== 0) this.#slideBy(focused, x);
        else this.#move(direction);
      }
      this.#held = key;
    } else {
      this.#held = '';
    }
    if (input.sees('Tab') && isFree('Tab')) this.#step(input.isDown('ShiftLeft') || input.isDown('ShiftRight') ? -1 : 1);
    if (focused === null || focused !== this.#focused) return;
    if (CONFIRM.some((key) => input.sees(key)) || input.gamepads.some((pad) => pad.pressed(0))) this.#click(focused);
  }

  #direction(isFree: (source: string) => boolean): readonly [number, number] | null {
    const input = this.#input;
    for (const [key, direction] of Object.entries(ARROWS)) {
      if (input.isDown(key) && isFree(key)) return direction;
    }
    for (const pad of input.gamepads) {
      for (const [button, x, y] of PAD_ARROWS) if (pad.down(button) && isFree(`gamepad ${button}`)) return [x, y];
      const [x, y] = [isFree('stick 0') ? pad.axis(0) : 0, isFree('stick 1') ? pad.axis(1) : 0];
      if (Math.max(Math.abs(x), Math.abs(y)) > 0.5) {
        return Math.abs(x) > Math.abs(y) ? [Math.sign(x), 0] : [0, Math.sign(y)];
      }
    }
    return null;
  }

  #slideBy(element: ElementState, direction: number): void {
    const { min, max, stepSize, value } = element;
    this.#setValue(element, Math.min(Math.max(value + direction * (stepSize || (max - min) / 20), min), max));
  }

  /** The focus goes to the element that is nearest in a direction. */
  #move([x, y]: readonly [number, number]): void {
    const choices = this.#choices;
    const focused = this.#focused;
    if (focused === null) {
      this.focus(choices[0] ?? null);
      return;
    }
    const from = focused.bounds;
    let best: ElementState | null = null;
    let least = Infinity;
    for (const element of choices) {
      if (element === focused) continue;
      const to = element.bounds;
      // How far it is ahead, from edge to edge, and how far beside.
      const start = Rect.center(from);
      const end = Rect.center(to);
      if ((end.x - start.x) * x + (end.y - start.y) * y <= 0.5) continue;
      const gap = (a: number, aLength: number, b: number, bLength: number): number => Math.max(b - a - aLength, a - b - bLength, 0);
      const gapX = gap(from.x, from.width, to.x, to.width);
      const gapY = gap(from.y, from.height, to.y, to.height);
      const [ahead, beside] = x === 0 ? [gapY, gapX] : [gapX, gapY];
      // Right behind each other, the one whose middle is nearer.
      const middle = x === 0 ? Math.abs(end.x - start.x) : Math.abs(end.y - start.y);
      const distance = ahead + 3 * beside + middle / 100;
      if (distance < least) {
        least = distance;
        best = element;
      }
    }
    if (best !== null) this.focus(best);
  }

  /** The next one or the one before, in the order of the scene. */
  #step(by: 1 | -1): void {
    const choices = this.#choices;
    if (choices.length === 0) return;
    const at = this.#focused === null ? -1 : choices.indexOf(this.#focused);
    const next = at === -1 ? (by === 1 ? 0 : choices.length - 1) : (at + by + choices.length) % choices.length;
    this.focus(choices[next]!);
  }

  /** Keeps the keys that the elements use from the page, and with the focus also from the game's actions. */
  #takeKeys(): void {
    const input = this.#input;
    const reacts = this.#trees.some((tree) => this.#layouts.get(tree)?.elements.some((element) => element.reacts));
    if (!this.navigation || (this.#focused === null && !reacts)) {
      input.claimed = NOTHING;
    } else {
      input.claimed = this.#focused === null ? new Set(KEYS.filter((key) => !CONFIRM.includes(key as 'Enter') && !input.hasAction(key))) : TAKEN;
    }
  }

  // Pictures

  /** Call before the views of a picture. */
  begin(): void {
    this.#painter.begin();
  }

  /** What is in front of a scene. `density` is how many pixels of the canvas make one of the game. */
  views(tree: SceneTree, density: number): View[] {
    const elements = this.arrange(tree);
    if (elements.length === 0) return [];
    // A finger needs no hint where the keys go.
    const focused = this.#input.device === 'touch' ? null : this.#focused;
    return this.#painter.views(elements, this.#display, density, focused, this.#caret);
  }

  get #caret(): Caret | null {
    if (this.#field === null) return null;
    const { element, field } = this.#field;
    const [from, to] = field.selection;
    return { element, from, to, visible: this.#time % 1 < 0.6 };
  }

  /** What the mouse should look like, or null for what the game has set. */
  get cursor(): string | null {
    const { pointer } = this.#input;
    if (pointer.kind !== 'mouse' || !pointer.inside) return null;
    const element = this.#grips.get(pointer)?.element ?? this.find(pointer.x, pointer.y);
    if (element === null) return null;
    if (!element.box.isEnabled || !element.reacts) return 'default';
    return element.type === 'TextInput' ? 'text' : 'pointer';
  }

  /** Lets go of everything, before the game starts over or ends. */
  reset(): void {
    this.focus(null);
    this.#grips.clear();
    this.#gliding = null;
    this.#layouts.clear();
  }
}

const NOTHING: ReadonlySet<string> = new Set();

function isAt({ box }: ElementState, x: number, y: number): boolean {
  if (box.clip !== null && !Rect.contains(box.clip, x, y)) return false;
  const inside: Placement = { x: 0, y: 0, rotation: 0 };
  return (
    box.alpha > 0 &&
    poseToLocal(inside, box.at, { x, y, rotation: 0 }) &&
    Rect.contains({ x: 0, y: 0, width: box.width, height: box.height }, inside.x, inside.y)
  );
}

function isBelow(element: ElementState, above: ElementState): boolean {
  for (let state = element.box.owner.parent; state !== null; state = state.parent) if (state.ui === above) return true;
  return false;
}

/** The nearest first. */
function scrollsAbove(element: ElementState, withItself = false): ElementState[] {
  const found: ElementState[] = withItself && element.type === 'ScrollArea' ? [element] : [];
  for (let state = element.box.owner.parent; state !== null; state = state.parent) {
    if (state.ui?.type === 'ScrollArea') found.push(state.ui);
  }
  return found;
}

const ui = (): UiState => current('Ui').ui;

/** The user interface as a whole. */
export const Ui = api({
  /** The element that has the focus, or null. */
  get focused(): UiElement | null {
    return ui().focused?.node ?? null;
  },
  /** Takes the focus away from whatever has it. */
  blur: (): void => ui().focus(null),
  /**
   * Whether arrow keys and the gamepad move the focus from element to element. Default true. The
   * focus goes to the nearest element in that direction.
   */
  get navigation(): boolean {
    return ui().navigation;
  },
  set navigation(on: boolean) {
    ui().navigation = on;
  },
  /** Makes everything larger or smaller, for players who need it. Default 1. */
  get scale(): number {
    return ui().scale;
  },
  set scale(scale: number) {
    ui().scale = scale;
  },
  /** Whether the pointer is over an element. Actions with mouse buttons don't happen then anyway. */
  get pointerOver(): boolean {
    return ui().pointerOver;
  },
});
