import type { Rect } from '../../math.ts';
import { Rect as Rects } from '../../math.ts';
import { type Affine, compose, createAffine } from '../affine.ts';
import { placeRect } from '../bounds.ts';
import type { NodeState } from '../node-state.ts';
import type { ElementState } from './element.ts';
import type { UiAnchor } from './settings.ts';

interface Size {
  readonly width: number;
  readonly height: number;
}

/** The box and the words of a toggle are apart by this part of the size of the text, unless it has a gap. */
const TOGGLE_GAP = 0.4;
/** Pixels that a bar is long, and that an input is wide, unless the game says otherwise. */
const BAR_LENGTH = 200;

/** Where a side is held: at the start, in the middle or at the end. */
const across = (anchor: UiAnchor | null, fallback: number): number =>
  anchor === null ? fallback : /left$/i.test(anchor) ? 0 : /right$/i.test(anchor) ? 1 : 0.5;
const down = (anchor: UiAnchor | null, fallback: number): number =>
  anchor === null ? fallback : /^top/.test(anchor) ? 0 : /^bottom/.test(anchor) ? 1 : 0.5;

export function toggleGap({ gap, fontSize }: ElementState): number {
  return gap === 0 ? fontSize * TOGGLE_GAP : gap;
}

/** The elements right below a node. Nodes in between that are no elements hold them together. */
export function elementsBelow(state: NodeState): ElementState[] {
  return inOrder(state.children.filter(({ visible, isOn, destroyed }) => visible && isOn && !destroyed)).flatMap(
    (child) => (child.ui === null ? elementsBelow(child) : [child.ui]),
  );
}

/** Later ones and those with a higher z are in front. */
function inOrder(states: readonly NodeState[]): readonly NodeState[] {
  return states.some(({ z }) => z !== 0) ? states.toSorted((one, other) => one.z - other.z) : states;
}

/** Works out where the elements of a scene are. */
export class Layout {
  /** The elements that are shown, each before those below it, which are in front of it. */
  readonly elements: ElementState[] = [];
  /** For each element of this layout, how large it wants to be. */
  readonly #sizes = new Map<ElementState, Size>();

  /** `screen` is all of the picture, and `safe` the part that no notch covers. Both in pixels before `scale`. */
  update(root: NodeState, screen: Rect, safe: Rect, scale: number): void {
    this.elements.length = 0;
    this.#sizes.clear();
    const at = createAffine();
    at.a = at.d = scale;
    for (const element of elementsBelow(root)) {
      const area = element.anchor === 'fill' ? screen : safe;
      this.#place(element, this.#hold(element, area), at, null, opacityAbove(element), true);
    }
  }

  // How large everything wants to be. `limit` is how wide text can be before it breaks into lines.

  #sizeOf(element: ElementState, limit: number): Size {
    const known = this.#sizes.get(element);
    if (known !== undefined) return known;
    const { width, height, padding } = element;
    const inner = Math.max((width ?? limit) - 2 * padding, 0);
    const own = this.#ownSize(element, inner);
    const below = this.#sizeBelow(element, inner);
    const size = {
      width: width ?? Math.max(own.width, below.width) + 2 * padding,
      height: height ?? Math.max(own.height, below.height) + 2 * padding,
    };
    this.#sizes.set(element, size);
    return size;
  }

  /** Without what is below it. */
  #ownSize(element: ElementState, limit: number): Size {
    const { type, text, fontSize, box } = element;
    if (type === 'Label' || type === 'Button' || type === 'Toggle') {
      const { words } = element;
      const extra = type === 'Toggle' ? fontSize + toggleGap(element) : 0;
      words.text = text;
      words.align = type === 'Toggle' ? 'left' : element.align;
      const width = text === '' ? 0 : words.fullWidth;
      const room = Math.max(limit - extra, fontSize);
      words.wrap = width > room + 0.01 ? room : null;
      if (type === 'Toggle' && text === '') return { width: fontSize, height: fontSize };
      return { width: Math.min(width, room) + extra, height: text === '' ? 0 : words.height };
    }
    if (type === 'Slider' || type === 'TextInput') return { width: BAR_LENGTH, height: fontSize };
    if (type === 'ProgressBar') return { width: BAR_LENGTH, height: fontSize / 2 };
    return box.image ?? { width: 0, height: 0 };
  }

  #sizeBelow(element: ElementState, limit: number): Size {
    const { type, gap, box } = element;
    const below = elementsBelow(box.owner);
    if (below.length === 0) return { width: 0, height: 0 };
    const isScroll = type === 'ScrollArea';
    const cells = type === 'Grid' ? (limit - (element.columns - 1) * gap) / element.columns : limit;
    const sizes = below.map((each) => this.#sizeOf(each, cells));
    const total = (lengths: readonly number[]): number =>
      lengths.reduce((sum, length) => sum + length, 0) + gap * (lengths.length - 1);
    const widths = sizes.map(({ width }) => width);
    const heights = sizes.map(({ height }) => height);
    let size: Size;
    if (type === 'Row') size = { width: total(widths), height: Math.max(...heights) };
    else if (type === 'Column') size = { width: Math.max(...widths), height: total(heights) };
    else if (type === 'Grid') {
      const { columns, rows } = this.#cells(element, below);
      size = { width: total(columns), height: total(rows) };
    } else {
      // Room for what holds on to a side, and for what is pushed away from the middle on both sides.
      const room = (length: number, offset: number, isBoth: boolean): number =>
        length + Math.max(isBoth ? 2 * Math.abs(offset) : offset, 0);
      size = {
        width: Math.max(...below.map(({ anchor, x }, i) => room(widths[i]!, across(anchor, 0) === 1 ? -x : x, across(anchor, 0) === 0.5))),
        height: Math.max(...below.map(({ anchor, y }, i) => room(heights[i]!, down(anchor, 0) === 1 ? -y : y, down(anchor, 0) === 0.5))),
      };
    }
    if (isScroll) {
      box.contentWidth = size.width;
      box.contentHeight = size.height;
    }
    return size;
  }

  /** The widths of the columns and the heights of the rows of a grid. */
  #cells({ columns: count }: ElementState, below: readonly ElementState[]): { columns: number[]; rows: number[] } {
    const columns: number[] = Array.from({ length: Math.min(count, below.length) }, () => 0);
    const rows: number[] = [];
    below.forEach((element, index) => {
      const { width, height } = this.#sizes.get(element)!;
      const column = index % count;
      const row = Math.floor(index / count);
      columns[column] = Math.max(columns[column] ?? 0, width);
      rows[row] = Math.max(rows[row] ?? 0, height);
    });
    return { columns, rows };
  }

  // Where everything goes

  /** Where an element is that holds on to a part of `area`. */
  #hold(element: ElementState, area: Rect): Rect {
    const { anchor, x, y, width, height } = element;
    if (anchor === 'fill') {
      return {
        x: area.x + x,
        y: area.y + y,
        width: width ?? Math.max(area.width - 2 * x, 0),
        height: height ?? Math.max(area.height - 2 * y, 0),
      };
    }
    const size = this.#sizeOf(element, area.width);
    return {
      x: area.x + (area.width - size.width) * across(anchor, 0) + x,
      y: area.y + (area.height - size.height) * down(anchor, 0) + y,
      ...{ width: size.width, height: size.height },
    };
  }

  /** `rect` is inside the element above, whose top left corner is at `parent`. */
  #place(element: ElementState, rect: Rect, parent: Readonly<Affine>, clip: Rect | null, alpha: number, enabled: boolean): void {
    const { box, padding, type } = element;
    const { owner } = box;
    const { width, height } = rect;
    // An element that fills an area was never asked for its size, but its text has to know.
    this.#sizeOf(element, width);
    // The scale and the rotation of the node turn it around its middle.
    compose(box.at, parent, rect.x + width / 2, rect.y + height / 2, owner.rotation, owner.scaleX, owner.scaleY, owner.skew);
    const { a, b, c, d } = box.at;
    box.at.tx -= (a * width + c * height) / 2;
    box.at.ty -= (b * width + d * height) / 2;
    box.width = width;
    box.height = height;
    box.clip = clip;
    box.alpha = alpha * owner.opacity;
    box.isEnabled = enabled && element.enabled;
    this.elements.push(element);

    const below = elementsBelow(owner);
    if (below.length === 0) return;
    const inner = {
      x: padding,
      y: padding,
      width: Math.max(width - 2 * padding, 0),
      height: Math.max(height - 2 * padding, 0),
    };
    if (type === 'ScrollArea') {
      this.#sizeBelow(element, inner.width);
      clip = visiblePart(element, clip);
      this.#scroll(element, inner);
    }
    const rects = this.#arrange(element, below, inner);
    below.forEach((each, index) => {
      this.#place(each, rects[index]!, box.at, clip, box.alpha, box.isEnabled);
    });
  }

  #scroll({ box }: ElementState, inner: { x: number; y: number; width: number; height: number }): void {
    const stop = (at: number, content: number, room: number): number =>
      Math.min(Math.max(at, 0), Math.max(content - room, 0));
    box.scrollX = stop(box.scrollX, box.contentWidth, inner.width);
    box.scrollY = stop(box.scrollY, box.contentHeight, inner.height);
    inner.x -= box.scrollX;
    inner.y -= box.scrollY;
    inner.width = Math.max(inner.width, box.contentWidth);
    inner.height = Math.max(inner.height, box.contentHeight);
  }

  #arrange(element: ElementState, below: readonly ElementState[], inner: Rect): Rect[] {
    const { type, gap } = element;
    for (const each of below) this.#sizeOf(each, inner.width);
    if (type === 'Row' || type === 'Column') return this.#line(below, inner, gap, type === 'Row');
    if (type === 'Grid') return this.#grid(element, below, inner);
    return below.map((each) => this.#hold(each, inner));
  }

  #line(below: readonly ElementState[], inner: Rect, gap: number, isRow: boolean): Rect[] {
    const sizes = below.map((each) => this.#sizes.get(each)!);
    const length = isRow ? inner.width : inner.height;
    const used = sizes.reduce((sum, { width, height }) => sum + (isRow ? width : height), gap * (below.length - 1));
    const greedy = below.filter(({ anchor }) => anchor === 'fill').length;
    const more = greedy === 0 ? 0 : Math.max(length - used, 0) / greedy;
    let at = isRow ? inner.x : inner.y;
    return below.map((each, index) => {
      const size = sizes[index]!;
      const extra = each.anchor === 'fill' ? more : 0;
      const rect = isRow
        ? { ...crosswise(each, size.height, inner.y, inner.height, true), x: at, width: size.width + extra }
        : { ...crosswise(each, size.width, inner.x, inner.width, false), y: at, height: size.height + extra };
      at += (isRow ? rect.width! : rect.height!) + gap;
      return { x: rect.x! + each.x, y: rect.y! + each.y, width: rect.width!, height: rect.height! };
    });
  }

  #grid(element: ElementState, below: readonly ElementState[], inner: Rect): Rect[] {
    const { gap, columns: count } = element;
    const { columns, rows } = this.#cells(element, below);
    // A grid that is larger than it has to be gives the rest to all of them.
    const share = (lengths: number[], room: number): void => {
      const rest = room - lengths.reduce((sum, length) => sum + length, gap * (lengths.length - 1));
      if (rest > 0) lengths.forEach((length, index) => (lengths[index] = length + rest / lengths.length));
    };
    share(columns, inner.width);
    share(rows, inner.height);
    const start = (lengths: readonly number[], index: number): number =>
      lengths.slice(0, index).reduce((sum, length) => sum + length + gap, 0);
    return below.map((each, index) => {
      const column = index % count;
      const row = Math.floor(index / count);
      const size = this.#sizes.get(each)!;
      const horizontal = crosswise(each, size.width, inner.x + start(columns, column), columns[column]!, false);
      const vertical = crosswise(each, size.height, inner.y + start(rows, row), rows[row]!, true);
      return { x: horizontal.x! + each.x, y: vertical.y! + each.y, width: horizontal.width!, height: vertical.height! };
    });
  }
}

/** Fills one side of a cell, unless the element has a size of its own there. Images are never stretched. */
function crosswise(element: ElementState, size: number, start: number, room: number, isVertical: boolean): Partial<Rect> {
  const { ownAnchor, type } = element;
  const own = isVertical ? element.height : element.width;
  const isFixed = own !== null || (type === 'Picture' && ownAnchor !== 'fill');
  const length = isFixed ? size : room;
  const at = start + (room - length) * (isVertical ? down(ownAnchor, 0.5) : across(ownAnchor, 0));
  return isVertical ? { y: at, height: length } : { x: at, width: length };
}

/** The part of the screen where the inside of an element can be seen. */
function visiblePart({ box }: ElementState, clip: Rect | null): Rect {
  const around = placeRect({ x: 0, y: 0, width: box.width, height: box.height }, box.at);
  return clip === null ? around : (Rects.intersection(around, clip) ?? { ...around, width: 0, height: 0 });
}

/** Nodes above that are no elements can be faded too. */
function opacityAbove({ box }: ElementState): number {
  let opacity = 1;
  for (let { parent } = box.owner; parent !== null; parent = parent.parent) opacity *= parent.opacity;
  return opacity;
}
