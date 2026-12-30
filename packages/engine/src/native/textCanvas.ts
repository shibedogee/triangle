import type { TextCanvas } from '../runtime/text-block.ts';

/** The part of a 2D canvas that text is written with. */
export class NativeTextCanvas implements TextCanvas {
  #width = 1;
  #height = 1;
  readonly #context = new TextContext(this);

  get width(): number {
    return this.#width;
  }

  set width(width: number) {
    this.#width = Math.max(Math.trunc(width), 0);
    this.#context.reset();
  }

  get height(): number {
    return this.#height;
  }

  set height(height: number) {
    this.#height = Math.max(Math.trunc(height), 0);
    this.#context.reset();
  }

  getContext(): OffscreenCanvasRenderingContext2D {
    return this.#context as unknown as OffscreenCanvasRenderingContext2D;
  }
}

class TextContext {
  readonly #canvas: { readonly width: number; readonly height: number };
  readonly #numbers = new Float64Array(3);
  #pixels: Uint8ClampedArray<ArrayBuffer> | null = null;
  #family = 'sans-serif';
  #size = 10;
  #font = '10px sans-serif';
  fillStyle = '#000000';
  strokeStyle = '#000000';
  lineWidth = 1;

  constructor(canvas: { readonly width: number; readonly height: number }) {
    this.#canvas = canvas;
  }

  reset(): void {
    this.#pixels = null;
    this.font = '10px sans-serif';
    this.fillStyle = this.strokeStyle = '#000000';
    this.lineWidth = 1;
  }

  get font(): string {
    return this.#font;
  }

  set font(font: string) {
    if (font === this.#font) return;
    const [, size, family] = /^([\d.e+-]+)px (.+)$/.exec(font) ?? [];
    if (size === undefined || family === undefined) return;
    this.#font = font;
    this.#size = Number(size);
    this.#family = family.replaceAll('"', '');
  }

  measureText(text: string): Pick<TextMetrics, 'width' | 'fontBoundingBoxAscent' | 'fontBoundingBoxDescent'> {
    nativeMeasureText(this.#family, this.#size, text, this.#numbers);
    const [width, fontBoundingBoxAscent, fontBoundingBoxDescent] = this.#numbers as unknown as [number, number, number];
    return { width, fontBoundingBoxAscent, fontBoundingBoxDescent };
  }

  #write(text: string, x: number, y: number, outline: number, color: string): void {
    const { width, height } = this.#canvas;
    this.#pixels ??= new Uint8ClampedArray(width * height * 4);
    nativeWriteText(this.#family, this.#size, text, x, y, outline, Number.parseInt(color.slice(1), 16), this.#pixels, width, height);
  }

  fillText(text: string, x: number, y: number): void {
    this.#write(text, x, y, 0, this.fillStyle);
  }

  strokeText(text: string, x: number, y: number): void {
    if (this.lineWidth > 0) this.#write(text, x, y, this.lineWidth, this.strokeStyle);
  }

  /** Always all of it. */
  getImageData(): Pick<ImageData, 'data' | 'width' | 'height'> {
    const { width, height } = this.#canvas;
    return { data: this.#pixels ?? new Uint8ClampedArray(width * height * 4), width, height };
  }
}
