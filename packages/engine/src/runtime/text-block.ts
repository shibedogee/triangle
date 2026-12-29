import type { Texture } from '../render/types.ts';
import type { Assets } from './assets.ts';
import { kindOf } from './files/files.ts';
import type { BitmapFont } from './files/font-file.ts';
import { MeshBuilder } from './quads.ts';

/** Where lines of text are: they begin at the place of the text, are centered on it, or end there. */
export type TextAlign = 'left' | 'center' | 'right';

export interface Outline {
  /** 0xRRGGBB. */
  readonly color: number;
  /** How far it reaches out of the letters, in the units of the text. */
  readonly width: number;
}

/** The part of a 2D canvas that writes text. */
export interface TextCanvas {
  width: number;
  height: number;
  getContext(kind: '2d', options: { willReadFrequently: boolean }): OffscreenCanvasRenderingContext2D | null;
}

/** A line of text, as wide as it is without the space at its end. */
interface Line {
  readonly letters: readonly string[];
  readonly width: number;
}

/** The size of the letters, as part of the height of a line. */
const LETTERS = 1 / 1.2;

/** Text is measured at this size in pixels, where rounding doesn't matter. */
const MEASURED = 100;

/** Textures larger than this don't work everywhere. */
const MAX_PIXELS = 4096;

const segmenter =
  typeof Intl === 'object' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** What a reader sees as letters. One can be several characters long, such as an emoji. */
export function lettersOf(text: string): string[] {
  // Most text has only plain letters, for which this is much faster.
  if (/^[\x20-\x7e]*$/.test(text) || segmenter === null) return Array.from(text);
  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

/** Breaks text into lines, at its line breaks and where a line gets longer than `wrap`. */
export function breakLines(text: string, wrap: number | null, measure: (text: string) => number): Line[] {
  const lines: Line[] = [];
  const add = (line: string): void => {
    const kept = line.trimEnd();
    lines.push({ letters: lettersOf(kept), width: measure(kept) });
  };
  for (const paragraph of text.split('\n')) {
    if (wrap === null || measure(paragraph) <= wrap) {
      add(paragraph);
      continue;
    }
    let line = '';
    for (const word of paragraph.match(/\S+\s*|\s+/g) ?? []) {
      if (line !== '' && measure((line + word).trimEnd()) > wrap) {
        add(line);
        line = '';
      }
      line += word;
      // A word that is too long for a line, or a language without spaces, is broken anywhere.
      while (measure(line.trimEnd()) > wrap) {
        const letters = lettersOf(line);
        let count = letters.length - 1;
        while (count > 1 && measure(letters.slice(0, count).join('')) > wrap) count -= 1;
        if (count < 1) break;
        add(letters.slice(0, count).join(''));
        line = letters.slice(count).join('');
      }
    }
    add(line);
  }
  return lines;
}

/**
 * Text as a mesh around the point (0, 0), in the units of its `size`: meters in the world, pixels
 * in the user interface. A canvas writes it into a texture of its own, as sharp as it is shown.
 * With a bitmap font, each letter is a part of the font's image.
 */
export class TextBlock {
  text = '';
  /** Height of a line. */
  size: number;
  color = 0xffffff;
  align: TextAlign = 'center';
  wrap: number | null = null;
  visibleLetters: number | null = null;
  /** Not for bitmap fonts. */
  outline: Outline | null = null;

  readonly #assets: Assets;
  #font: string;
  /** What `font` stands for. */
  #face!: string | BitmapFont;
  readonly #mesh = new MeshBuilder(true, false);
  #lines: readonly Line[] = [];
  #width = 0;
  #layoutKey = '';
  #fullKey = '';
  #fullWidth = 0;
  #texture: Texture | null = null;
  #textureKey = '';
  /** Pixels per unit that the texture was made for, and those that it has, which can be fewer. */
  #asked = 0;
  #density = 0;
  /** Pixels between the edge of the texture and the letters. */
  #padding = 0;
  #rowHeight = 0;
  #meshKey = '';
  /** The highest density that was asked for since the last `settle`, and before that. */
  #wanted = 0;
  #wantedBefore = 0;

  constructor(assets: Assets, font: string, size: number) {
    this.#assets = assets;
    this.size = size;
    this.#font = font;
    this.font = font;
  }

  get font(): string {
    return this.#font;
  }

  /** Whether its letters are pictures of pixels. */
  get isBitmap(): boolean {
    return typeof this.#face !== 'string';
  }

  /** The path of a font file that is loaded, or the name of a font that the browser knows. */
  set font(font: string) {
    const kind = kindOf(font);
    this.#face = kind === 'font' || kind === 'bitmapFont' ? this.#assets.font(font) : font;
    this.#font = font;
    this.#layoutKey = '';
    this.#fullKey = '';
    this.#textureKey = '';
  }

  /** The color for the mesh. The texture has its own colors when there is an outline. */
  get tint(): number {
    return this.#isPainted ? 0xffffff : this.color;
  }

  get #isPainted(): boolean {
    return this.outline !== null && typeof this.#face === 'string';
  }

  get width(): number {
    this.#layOut();
    return this.#width;
  }

  get height(): number {
    this.#layOut();
    return this.#lines.length * this.size;
  }

  /** How many letters there are to show with `visibleLetters`. */
  get letterCount(): number {
    this.#layOut();
    return this.#lines.reduce((sum, { letters }) => sum + letters.length, 0);
  }

  /** How wide the text would be if no line was broken. */
  get fullWidth(): number {
    const key = `${this.size} ${this.text}`;
    if (key !== this.#fullKey) {
      this.#fullKey = key;
      this.#fullWidth = Math.max(...this.text.split('\n').map((line) => this.#measure(line.trimEnd())));
    }
    return this.#fullWidth;
  }

  /** How wide a part of the text is, for the cursor of an input. */
  widthOf(part: string): number {
    return this.#measure(part);
  }

  #context(size: number): OffscreenCanvasRenderingContext2D {
    const context = this.#assets.textCanvas.getContext('2d', { willReadFrequently: true });
    if (context === null) throw new Error('This browser has no canvas to write text with');
    const family = this.#face as string;
    // Names from files have spaces, and generic ones such as sans-serif only work without quotes.
    context.font = `${size}px ${/^[\w-]+$|[,"]/.test(family) ? family : `"${family}"`}`;
    context.textRendering = 'geometricPrecision';
    context.textBaseline = 'alphabetic';
    return context;
  }

  #measure(text: string): number {
    const { size } = this;
    if (typeof this.#face === 'string') {
      return (this.#context(MEASURED).measureText(text).width / MEASURED) * size * LETTERS;
    }
    const { glyphs, kerning, lineHeight } = this.#face;
    let width = 0;
    let before = '';
    for (const letter of text) {
      width += (glyphs.get(letter)?.advance ?? 0) + (kerning.get(before + letter) ?? 0);
      before = letter;
    }
    return (width / lineHeight) * size;
  }

  #layOut(): void {
    const { text, size, wrap } = this;
    const key = `${size} ${wrap} ${text}`;
    if (key === this.#layoutKey) return;
    this.#layoutKey = key;
    this.#lines = breakLines(text, wrap, (part) => this.#measure(part));
    this.#width = this.#lines.reduce((most, { width }) => Math.max(most, width), 0);
    this.#textureKey = '';
    this.#meshKey = '';
  }

  /** The text as it is now. `density` is how many pixels of the canvas make a unit. */
  mesh(density: number): MeshBuilder {
    this.#layOut();
    this.#wanted = Math.max(this.#wanted, density);
    if (typeof this.#face === 'string') this.#paint();
    const key = `${this.align} ${this.visibleLetters}`;
    if (key !== this.#meshKey) {
      this.#meshKey = key;
      if (typeof this.#face === 'string') this.#buildLines();
      else this.#buildLetters(this.#face);
    }
    return this.#mesh;
  }

  /**
   * Call between two pictures. When the camera zooms, the text is written again in the new size,
   * but not in each picture while the size still changes.
   */
  settle(): void {
    const wanted = this.#wanted;
    if (wanted === 0 || typeof this.#face !== 'string') return;
    const isSteady = wanted === this.#wantedBefore;
    this.#wantedBefore = wanted;
    this.#wanted = 0;
    const ratio = wanted / this.#asked;
    if (ratio !== 1 && (isSteady || ratio > 1.5 || ratio < 0.3)) this.#textureKey = '';
  }

  /** Writes the text into the texture, if it isn't there already. */
  #paint(): void {
    const { outline, size } = this;
    const key = this.#isPainted ? `${this.color} ${outline?.color} ${outline?.width}` : 'white';
    if (key === this.#textureKey) return;
    this.#textureKey = key;
    this.#meshKey = '';
    this.#texture?.destroy();
    this.#texture = null;
    const rows = this.#lines.length;
    if (this.#width === 0) return;

    // Letters can reach out of their line, as some accents and slanted ones do.
    const margin = size * 0.3 + (outline?.width ?? 0);
    this.#asked = Math.max(this.#wanted, this.#wantedBefore);
    const density = Math.min(
      this.#asked,
      (MAX_PIXELS - 4) / (this.#width + 2 * margin),
      (MAX_PIXELS / rows - 4) / (size + 2 * margin),
    );
    const padding = Math.ceil(margin * density) + 1;
    const rowHeight = Math.ceil(size * density) + 2 * padding;
    this.#density = density;
    this.#padding = padding;
    this.#rowHeight = rowHeight;

    const canvas = this.#assets.textCanvas;
    canvas.width = Math.ceil(this.#width * density) + 2 * padding;
    canvas.height = rowHeight * rows;
    // A canvas forgets its settings when its size changes.
    const context = this.#context(size * LETTERS * density);
    const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = context.measureText('');
    const baseline = padding + (size * density - ascent - descent) / 2 + ascent;
    context.fillStyle = cssColor(this.#isPainted ? this.color : 0xffffff);
    context.strokeStyle = cssColor(outline?.color ?? 0);
    context.lineWidth = 2 * (outline?.width ?? 0) * density;
    context.lineJoin = 'round';
    this.#lines.forEach(({ letters }, row) => {
      const y = row * rowHeight + baseline;
      const line = letters.join('');
      if (outline !== null && outline.width > 0) context.strokeText(line, padding, y);
      context.fillText(line, padding, y);
    });
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    this.#texture = this.#assets.createOwnTexture(pixels, 'linear');
  }

  #lineStart(width: number): number {
    return this.align === 'left' ? 0 : this.align === 'right' ? -width : -width / 2;
  }

  /** One rectangle for each line. */
  #buildLines(): void {
    const mesh = this.#mesh.begin(this.#texture);
    const scale = 1 / this.#density;
    const top = -this.height / 2;
    let left = this.visibleLetters ?? Infinity;
    if (this.#texture !== null) {
      this.#lines.forEach(({ letters, width }, row) => {
        const shown = Math.min(letters.length, Math.max(Math.floor(left), 0));
        left -= letters.length;
        if (shown === 0) return;
        const pixels =
          shown === letters.length
            ? Math.ceil(width * this.#density) + 2 * this.#padding
            : this.#padding + this.#measure(letters.slice(0, shown).join('')) * this.#density;
        const height = this.#rowHeight;
        mesh.quad(
          pixels * scale, 0, 0, height * scale,
          this.#lineStart(width) - this.#padding * scale,
          top + row * this.size - this.#padding * scale,
          { x: 0, y: row * height, width: pixels, height },
        );
      });
    }
    mesh.end();
  }

  /** One rectangle for each letter. */
  #buildLetters({ page, glyphs, kerning, lineHeight }: BitmapFont): void {
    const mesh = this.#mesh.begin(this.#assets.texture(page));
    const scale = this.size / lineHeight;
    let top = -this.height / 2;
    let left = this.visibleLetters ?? Infinity;
    for (const { letters, width } of this.#lines) {
      // Lines in the middle keep whole pixels of the font between them.
      const inset = this.align === 'center' ? Math.floor((this.#width - width) / 2 / scale + 1e-6) * scale : 0;
      let x = this.align === 'center' ? inset - this.#width / 2 : this.#lineStart(width);
      let before = '';
      for (const letter of letters) {
        if (left < 1) break;
        left -= 1;
        const glyph = glyphs.get(letter);
        if (glyph === undefined) continue;
        x += (kerning.get(before + letter) ?? 0) * scale;
        before = letter;
        const { frame, offsetX, offsetY, advance } = glyph;
        if (frame.width > 0 && frame.height > 0) {
          mesh.quad(frame.width * scale, 0, 0, frame.height * scale, x + offsetX * scale, top + offsetY * scale, frame);
        }
        x += advance * scale;
      }
      top += this.size;
    }
    mesh.end();
  }

  /** Frees the texture. It is made again if the text is shown again. */
  free(): void {
    this.#texture?.destroy();
    this.#texture = null;
    this.#textureKey = '';
  }
}

function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
