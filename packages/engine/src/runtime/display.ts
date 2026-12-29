import { current } from './running.ts';
import { Signal, type Unsubscribe } from './signal.ts';
import type { Edges } from './sprite.ts';

/** What the game asks the page and the device about. `browser-page.ts` answers in a browser. */
export interface Page {
  /** Whether the player sees the page, and not another tab. */
  readonly visible: boolean;
  readonly fullscreen: boolean;
  setFullscreen(on: boolean): Promise<boolean>;
  readonly orientation: 'landscape' | 'portrait';
  /** What a notch or a rounded corner can cover, as parts of the picture, 0 to 1. */
  readonly safeArea: Edges;
  readonly touch: boolean;
  readonly languages: readonly string[];
  readonly reducedMotion: boolean;
  readonly online: boolean;
  /** A CSS cursor. */
  cursor: string;
  vibrate(seconds: number): void;
  openUrl(url: string): void;
  copyText(text: string): Promise<boolean>;
  /** Called after `visible`, `fullscreen` or `safeArea` have changed. */
  onChange: (() => void) | null;
  disconnect(): void;
}

/** The picture of one game on its page. */
export class DisplayState {
  readonly width: number;
  readonly height: number;
  readonly page: Page;
  readonly resized = new Signal<void>();
  readonly shown = new Signal<boolean>();
  #visible: boolean;
  #area = '';

  constructor(size: { readonly width: number; readonly height: number }, page: Page) {
    this.width = size.width;
    this.height = size.height;
    this.page = page;
    this.#visible = page.visible;
    this.#area = JSON.stringify(page.safeArea);
  }

  get safeArea(): Edges {
    const { left, top, right, bottom } = this.page.safeArea;
    const { width, height } = this;
    return { left: left * width, top: top * height, right: right * width, bottom: bottom * height };
  }

  /** Tells scripts what the page has changed. */
  refresh(): void {
    const area = JSON.stringify(this.page.safeArea);
    if (area !== this.#area) {
      this.#area = area;
      this.resized.emit();
    }
    const { visible } = this.page;
    if (visible === this.#visible) return;
    this.#visible = visible;
    this.shown.emit(visible);
  }
}

const display = (): DisplayState => current('Display').display;
const page = (): Page => current('Device').display.page;

/** The game's picture on the page. */
export const Display = Object.freeze({
  /** Pixels of the game's resolution. */
  get width(): number {
    return display().width;
  },
  get height(): number {
    return display().height;
  },
  /** Pixels at each side that a notch or a rounded corner can cover. */
  get safeArea(): Edges {
    return display().safeArea;
  },
  onResize: (listener: () => void): Unsubscribe => display().resized.on(listener),
  get fullscreen(): boolean {
    return display().page.fullscreen;
  },
  /** Browsers allow it only from a click or key press. The promise gives whether it worked. */
  setFullscreen: (on: boolean): Promise<boolean> => display().page.setFullscreen(on),
  get orientation(): 'landscape' | 'portrait' {
    return display().page.orientation;
  },
  /** False while the player looks at another tab. */
  get visible(): boolean {
    return display().page.visible;
  },
  onVisibleChange: (listener: (visible: boolean) => void): Unsubscribe => display().shown.on(listener),
});

/** The player's browser and device. */
export const Device = Object.freeze({
  get touch(): boolean {
    return page().touch;
  },
  get languages(): readonly string[] {
    return page().languages;
  },
  get reducedMotion(): boolean {
    return page().reducedMotion;
  },
  get online(): boolean {
    return page().online;
  },
  vibrate: (seconds: number): void => page().vibrate(seconds),
  openUrl: (url: string): void => page().openUrl(url),
  copyText: (text: string): Promise<boolean> => page().copyText(text),
});
