import type { Rect } from '../math.ts';
import { multiplyColors } from '../color.ts';
import type { BlendMode } from '../render/types.ts';
import type { Affine } from './affine.ts';
import type { DrawList } from './draw-list.ts';
import { color, integer, notNegative, object, oneOf, optional, parseColor, type Place, positive, text, words } from './files/check.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks, Visual } from './parts.ts';
import { snapCorner } from './pixel-grid.ts';
import { type Outline, type TextAlign, TextBlock } from './text-block.ts';

export interface TextDef {
  /** `\n` starts a new line. */
  readonly text: string;
  /** Path of a font, or of a bitmap font. Default the project's font. */
  readonly font?: string;
  /** Height of a line in meters. Default 0.5. */
  readonly size?: number;
  /** `#RRGGBB`. Default white. */
  readonly color?: string;
  /** Default `center`. */
  readonly align?: TextAlign;
  /** Lines longer than this many meters go on in the next one. Default never. */
  readonly wrap?: number;
  /** Shows only so many letters. Default all. */
  readonly visibleLetters?: number;
  /** A line around the letters. Bitmap fonts have none. */
  readonly outline?: OutlineDef;
}

export interface OutlineDef {
  readonly color: string;
  readonly width: number;
}

export const checkOutline = object<OutlineDef>({ color, width: notNegative });

export const checkText = object<TextDef>({
  text: words,
  font: optional(text),
  size: optional(positive),
  color: optional(color),
  align: optional(oneOf('left', 'center', 'right')),
  wrap: optional(positive),
  visibleLetters: optional(integer(0, Infinity)),
  outline: optional(checkOutline),
});

/** Text in the world, around the node's place. */
export class Text implements Visual, PartHooks {
  tint = 0xffffff;
  alpha = 1;
  blend: BlendMode = 'normal';
  readonly #block: TextBlock;

  constructor(block: TextBlock) {
    this.#block = block;
  }

  get text(): string {
    return this.#block.text;
  }

  /** Takes numbers too, for scores. */
  set text(text: string) {
    this.#block.text = String(text);
  }

  get font(): string {
    return this.#block.font;
  }

  /** The file has to be loaded. */
  set font(font: string) {
    this.#block.font = font;
  }

  /** Height of a line in meters. */
  get size(): number {
    return this.#block.size;
  }

  set size(size: number) {
    if (!(size > 0)) throw new RangeError(`The size of text must be above 0, not ${size}`);
    this.#block.size = size;
  }

  get color(): number {
    return this.#block.color;
  }

  set color(color: number) {
    this.#block.color = color;
  }

  get align(): TextAlign {
    return this.#block.align;
  }

  set align(align: TextAlign) {
    this.#block.align = align;
  }

  /** Lines longer than this many meters go on in the next one. Null is never. */
  get wrap(): number | null {
    return this.#block.wrap;
  }

  set wrap(wrap: number | null) {
    this.#block.wrap = wrap;
  }

  /** Shows only so many letters. Null shows all. */
  get visibleLetters(): number | null {
    return this.#block.visibleLetters;
  }

  set visibleLetters(count: number | null) {
    this.#block.visibleLetters = count;
  }

  /** How many letters it has, for `visibleLetters`. */
  get letterCount(): number {
    return this.#block.letterCount;
  }

  /** A line around the letters, or null. */
  get outline(): Outline | null {
    return this.#block.outline;
  }

  set outline(outline: Outline | null) {
    this.#block.outline = outline;
  }

  /** How wide the text is now, in meters. */
  get width(): number {
    return this.#block.width;
  }

  /** How high the text is now, in meters. */
  get height(): number {
    return this.#block.height;
  }

  get bounds(): Rect {
    const { width, height, align } = this;
    return { x: align === 'left' ? 0 : align === 'right' ? -width : -width / 2, y: -height / 2, width, height };
  }

  tick(): void {
    this.#block.settle();
  }

  leave(): void {
    this.#block.free();
  }

  draw(list: DrawList, at: Readonly<Affine>, z: number): void {
    const scale = Math.max(Math.hypot(at.a, at.b), Math.hypot(at.c, at.d));
    if (scale === 0 || this.text === '') return;
    const mesh = this.#block.mesh(list.eye.sharpness * scale);
    // The letters of a font file are made in the pixels of the screen, and are sharp anywhere.
    const place = this.#block.isBitmap ? snapCorner(at, this.bounds, list.grid) : at;
    list.mesh(mesh, place, z, multiplyColors(this.#block.tint, this.tint), this.alpha, this.blend);
  }
}

export function readOutline(outline: OutlineDef | undefined): Outline | null {
  return outline === undefined ? null : { color: parseColor(outline.color), width: outline.width };
}

export function makeText(def: TextDef, _owner: NodeState, at: Place, { assets, project }: NodeContext): Text {
  // An addComponent call can leave everything out.
  if (def.text === undefined) at.key('text').fail('is missing');
  const block = new TextBlock(assets, def.font ?? project.text.font, def.size ?? 0.5);
  block.text = def.text;
  block.color = parseColor(def.color ?? '#ffffff');
  block.align = def.align ?? 'center';
  block.wrap = def.wrap ?? null;
  block.visibleLetters = def.visibleLetters ?? null;
  block.outline = readOutline(def.outline);
  return new Text(block);
}
