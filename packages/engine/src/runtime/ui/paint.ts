import { Color, multiplyColors } from '../../color.ts';
import { Rect } from '../../math.ts';
import type { View } from '../../render/types.ts';
import { type Affine, type Placement, poseToLocal } from '../affine.ts';
import { DrawList } from '../draw-list.ts';
import { Drawing } from '../drawing.ts';
import { snapCorner } from '../pixel-grid.ts';
import type { Sprite } from '../sprite.ts';
import type { TextBlock } from '../text-block.ts';
import type { ElementState } from './element.ts';
import { toggleGap } from './layout.ts';

/** What the player types into. */
export interface Caret {
  readonly element: ElementState;
  /** The first and the last letter that are chosen. Both are the same if there is only a cursor. */
  readonly from: number;
  readonly to: number;
  /** It blinks. */
  readonly visible: boolean;
}

/** What an element looked like in the last picture, to paint it again only when that has changed. */
interface Look {
  readonly shapes: Drawing;
  key: string;
  /** The letter at which an input begins to be shown. */
  first: number;
  /** The cursor of an input. */
  readonly caret: Drawing;
}

const RING = 0x8ab4ff;
const GRAY = 0x8a90a0;

/** What is left of the opacity of an element that is not enabled. */
const FADED = 0.45;
/** How wide the bar of a `ScrollArea` is. */
const BAR = 4;

/** Draws the elements of all scenes. */
export class UiPainter {
  readonly #looks = new WeakMap<ElementState, Look>();
  readonly #lists: DrawList[] = [];
  #used = 0;
  readonly #grid: number;

  /** `grid` is as in `Eye`, in pixels of the game. */
  constructor(grid = 0) {
    this.#grid = grid;
  }

  /** Call before the views of a picture. */
  begin(): void {
    this.#used = 0;
  }

  #lookOf(element: ElementState): Look {
    let look = this.#looks.get(element);
    if (look === undefined) {
      look = { shapes: new Drawing(), key: '', first: 0, caret: new Drawing() };
      this.#looks.set(element, look);
    }
    return look;
  }

  /**
   * One view for elements that can be seen whole, and more for the insides of a `ScrollArea`. `density`
   * is how many pixels of the canvas make one of the game.
   */
  views(
    elements: readonly ElementState[],
    screen: { readonly width: number; readonly height: number },
    density: number,
    focused: ElementState | null,
    caret: Caret | null,
  ): View[] {
    const views: View[] = [];
    const all: Rect = { x: 0, y: 0, width: screen.width, height: screen.height };
    let list: DrawList | null = null;
    let shown: Rect | null = null;
    for (const element of elements) {
      const { box } = element;
      const { clip } = box;
      if (box.alpha <= 0 || (clip !== null && !isIn(element, clip))) continue;
      if (list === null || !sameRect(clip, shown)) {
        shown = clip;
        const area = clip === null ? all : onPixels(clip, density);
        list = this.#lists[this.#used] ??= new DrawList();
        this.#used += 1;
        const { x, y, width, height } = area;
        const middle = Rect.center(area);
        list.begin({ x: middle.x, y: middle.y, width, height, sharpness: density, layers: null, grid: this.#grid });
        views.push({
          camera: { x: middle.x, y: middle.y, width, height, rotation: 0 },
          items: list.items,
          viewport: {
            ...{ x: x / screen.width, y: y / screen.height },
            ...{ width: width / screen.width, height: height / screen.height },
          },
        });
      }
      this.#paint(list, element, element === focused, caret?.element === element ? caret : null);
      list.trim();
    }
    return views;
  }

  #paint(list: DrawList, element: ElementState, focused: boolean, caret: Caret | null): void {
    const { box, type } = element;
    const { width, height, picture, image } = box;
    const at = placeOf(list, element);
    const alpha = box.isEnabled ? box.alpha : box.alpha * FADED;
    const shade = this.#shade(element);
    const draw = (sprite: Sprite, place: Readonly<Affine>, inset: number): void => {
      sprite.width = Math.max(width - 2 * inset, 0);
      sprite.height = Math.max(height - 2 * inset, 0);
      sprite.tint = shade === 1 ? 0xffffff : multiplyColors(0xffffff, Color.rgb(shade, shade, shade));
      sprite.alpha = alpha;
      sprite.draw(list, place, 0);
    };
    if (picture !== null) draw(picture, at, 0);
    const look = this.#lookOf(element);
    this.#build(look, element, shade, focused, picture === null);
    look.shapes.alpha = alpha;
    look.shapes.draw(list, at, 0);
    if (image !== null) draw(image, moved(at, element.padding, element.padding), element.padding);
    if (type === 'TextInput') this.#input(list, look, element, alpha, caret);
    else if (element.text !== '') this.#words(list, element, alpha);
  }

  /** How bright the background is. */
  #shade({ box, type }: ElementState): number {
    if (!box.isEnabled || !['Button', 'Toggle', 'Slider'].includes(type)) return 1;
    return box.pressed ? 0.8 : box.hovered ? 1.2 : 1;
  }

  /** The shapes behind the words. */
  #build(look: Look, element: ElementState, shade: number, focused: boolean, isFlat: boolean): void {
    const { type, box, background, color, value, min, max, corner, fontSize, padding } = element;
    const { width, height } = box;
    const checked = type === 'Toggle' && element.checked;
    const scrolled = type === 'ScrollArea' ? `${box.scrollY} ${box.contentHeight}` : '';
    const key = [width, height, scrolled, background, color, value, min, max, corner, fontSize, padding, shade, focused, checked].join();
    if (key === look.key) return;
    look.key = key;
    const { shapes } = look;
    shapes.clear();
    const paint = (base: Color): Color =>
      shade <= 1 ? multiplyColors(base, Color.rgb(shade, shade, shade)) : Color.mix(base, 0xffffff, (shade - 1) / 2);
    const back = typeof background === 'number' && isFlat ? paint(background) : null;
    const part = max === min ? 0 : (value - min) / (max - min);

    if (type === 'Slider') {
      const thick = Math.max(height / 4, 2);
      const knob = Math.min(height, width) / 2;
      const middle = knob + (width - 2 * knob) * part;
      const track = { x: 0, y: (height - thick) / 2, height: thick };
      if (back !== null) shapes.rect(track.x, track.y, width, thick, { fill: back, corner });
      if (middle > 0) shapes.rect(track.x, track.y, middle, thick, { fill: paint(color), corner });
      shapes.circle(middle, height / 2, knob, { fill: paint(color) });
    } else {
      if (back !== null && type !== 'Toggle') shapes.rect(0, 0, width, height, { fill: back, corner });
      if (type === 'ProgressBar' && part > 0) {
        shapes.rect(padding, padding, (width - 2 * padding) * part, height - 2 * padding, { fill: color, corner });
      }
    }
    if (type === 'Toggle') {
      const top = (height - fontSize) / 2;
      const line = Math.max(fontSize / 12, 1);
      const inset = line / 2;
      const style = { stroke: paint(color), lineWidth: line, corner: Math.min(corner, fontSize / 4) };
      shapes.rect(padding + inset, top + inset, fontSize - line, fontSize - line, {
        ...style,
        ...(back === null ? {} : { fill: back }),
      });
      if (checked) {
        const spot = (x: number, y: number): [number, number] => [padding + x * fontSize, top + y * fontSize];
        shapes.line([spot(0.24, 0.52), spot(0.43, 0.72), spot(0.77, 0.3)], { stroke: paint(color), lineWidth: 2 * line });
      }
    }
    const room = height - 2 * padding;
    if (type === 'ScrollArea' && box.contentHeight > room + 0.5) {
      // Beside what is in it, if there is any padding.
      const length = Math.max((room * room) / box.contentHeight, 12);
      const top = padding + ((room - length) * box.scrollY) / (box.contentHeight - room);
      shapes.rect(width - BAR - 1, top, BAR, length, { fill: color, fillAlpha: 0.5, corner: BAR / 2 });
    }
    if (focused) {
      shapes.rect(-3, -3, width + 6, height + 6, { stroke: RING, lineWidth: 2, corner: corner === 0 ? 0 : corner + 3 });
    }
  }

  #words(list: DrawList, element: ElementState, alpha: number): void {
    const { box, type, align, padding, color, fontSize } = element;
    const { width, height } = box;
    const at = placeOf(list, element);
    const { words } = element;
    if (width === 0 || height === 0) return;
    words.color = color;
    const start = padding + (type === 'Toggle' ? fontSize + toggleGap(element) : 0);
    const x = align === 'left' || type === 'Toggle' ? start : align === 'right' ? width - padding : width / 2;
    write(list, words, at, x, height / 2, alpha);
  }

  #input(list: DrawList, look: Look, element: ElementState, alpha: number, caret: Caret | null): void {
    const { box, padding, text, placeholder, color, fontSize } = element;
    const { width, height } = box;
    const at = placeOf(list, element);
    const { line, font } = element;
    if (line.font !== font) line.font = font;
    line.size = fontSize;
    line.align = 'left';
    const room = width - 2 * padding;
    const widthOf = (from: number, to: number): number => line.widthOf(text.slice(from, to));

    // The cursor has to be in the part that is shown.
    const cursor = caret?.to ?? 0;
    let first = caret === null ? 0 : Math.min(look.first, cursor, text.length);
    while (first < cursor && widthOf(first, cursor) > room) first += 1;
    while (first > 0 && widthOf(first - 1, text.length) <= room) first -= 1;
    look.first = first;
    let last = text.length;
    while (last > first && widthOf(first, last) > room) last -= 1;

    const { caret: marks } = look;
    marks.clear();
    if (caret !== null) {
      const at = (letter: number): number => padding + widthOf(first, Math.min(Math.max(letter, first), last));
      const [from, to] = [at(Math.min(caret.from, caret.to)), at(Math.max(caret.from, caret.to))];
      const top = (height - fontSize) / 2;
      if (to > from) marks.rect(from, top, to - from, fontSize, { fill: RING, fillAlpha: 0.4 });
      else if (caret.visible) marks.rect(from, top, Math.max(fontSize / 12, 1), fontSize, { fill: color });
    }
    const isEmpty = text === '';
    line.text = isEmpty ? placeholder : text.slice(first, last);
    line.color = isEmpty ? GRAY : color;
    if (line.text !== '') write(list, line, at, padding, height / 2, alpha);
    marks.alpha = alpha;
    marks.draw(list, at, 0);
  }

  /** Before which letter of an input a point of the picture is. */
  letterAt(element: ElementState, x: number, y: number): number {
    const { box, text, padding } = element;
    const { first } = this.#lookOf(element);
    const { line } = box;
    const inside: Placement = { x: 0, y: 0, rotation: 0 };
    if (line === null || !poseToLocal(inside, box.at, { x, y, rotation: 0 })) return text.length;
    let letter = first;
    // The middle of a letter decides.
    while (letter < text.length) {
      const width = line.widthOf(text.slice(first, letter)) + line.widthOf(text.slice(first, letter + 1));
      if (padding + width / 2 > inside.x) break;
      letter += 1;
    }
    return letter;
  }
}

/** The same place, but further to the right and further down inside it. */
function moved(at: Readonly<Affine>, x: number, y: number): Affine {
  return { ...at, tx: at.a * x + at.c * y + at.tx, ty: at.b * x + at.d * y + at.ty };
}

/** Where an element is drawn. */
function placeOf({ grid }: DrawList, { box: { at, width, height } }: ElementState): Readonly<Affine> {
  return grid > 0 ? { ...snapCorner(at, { x: 0, y: 0, width, height }, grid) } : at;
}

/** Puts text at a point inside an element, on whole pixels of the canvas so that it is sharp. */
function write(list: DrawList, words: TextBlock, at: Readonly<Affine>, x: number, y: number, alpha: number): void {
  const { sharpness } = list.eye;
  const lines = words.isBitmap && list.grid > 0 ? 1 / list.grid : sharpness;
  const place = moved(at, x, y);
  const mesh = words.mesh(sharpness * Math.hypot(at.a, at.b));
  if (at.b === 0 && at.c === 0) {
    // What has to be on a whole pixel is the top left corner, which is half a text away from the middle.
    const snap = (value: number, offset: number): number => Math.round((value + offset) * lines) / lines - offset;
    place.tx = snap(place.tx, mesh.minX * at.a);
    place.ty = snap(place.ty, mesh.minY * at.d);
  }
  list.mesh(mesh, place, 0, words.tint, alpha);
  words.settle();
}

function isIn({ bounds }: ElementState, clip: Rect): boolean {
  return Rect.overlaps(bounds, clip);
}

function sameRect(one: Rect | null, other: Rect | null): boolean {
  if (one === null || other === null) return one === other;
  return one.x === other.x && one.y === other.y && one.width === other.width && one.height === other.height;
}

/** The canvas can only be cut at whole pixels, and what is drawn has to fit that exactly. */
function onPixels({ x, y, width, height }: Rect, density: number): Rect {
  const round = (value: number): number => Math.round(value * density) / density;
  const left = round(x);
  const top = round(y);
  return { x: left, y: top, width: round(x + width) - left, height: round(y + height) - top };
}
