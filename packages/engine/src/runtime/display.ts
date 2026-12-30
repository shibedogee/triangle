import type { Rect } from '../math.ts';
import type { FittedPicture } from './aspect.ts';
import { current } from './running.ts';
import { Signal, type Unsubscribe } from './signal.ts';
import type { Edges } from './sprite.ts';

/** What a player types into, which the browser keeps so that all its keyboards and languages work. */
export interface TextField {
  text: string;
  /** The first letter that is chosen, and the one after the last. */
  selection: readonly [from: number, to: number];
  /** `Enter`, `Escape`, `Tab`, `BackTab`, `ArrowUp` and `ArrowDown` that came since the last call. */
  takeKeys(): readonly string[];
  /** Where it is in the picture, so that a phone keeps that part in view. Pixels of the game's resolution. */
  place(bounds: Rect): void;
  close(): void;
}

/** A file that the player has chosen. */
export interface PlayerFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  text(): string;
}

/** What the game asks the page and the device about. `browser-page.ts` answers in a browser. */
export interface Page {
  /** Whether the player sees the page, and not another tab. */
  readonly visible: boolean;
  readonly fullscreen: boolean;
  setFullscreen(on: boolean): Promise<boolean>;
  readonly orientation: 'landscape' | 'portrait';
  /** What a notch or a rounded corner can cover, as parts of the picture, 0 to 1. */
  readonly safeArea: Edges;
  /** Works out `safeArea` again, after the picture has got another shape. */
  measure(): void;
  readonly touch: boolean;
  readonly languages: readonly string[];
  readonly reducedMotion: boolean;
  readonly online: boolean;
  /** A CSS cursor. */
  cursor: string;
  vibrate(seconds: number): void;
  openUrl(url: string): void;
  copyText(text: string): Promise<boolean>;
  /** Null if the player chooses none. `endings` have no dots, and there are none if any file will do. */
  openFile(endings: readonly string[]): Promise<Pick<PlayerFile, 'name' | 'bytes'> | null>;
  saveFile(name: string, bytes: Uint8Array<ArrayBuffer>): Promise<boolean>;
  /** Opens the keyboard of a phone too. */
  openField(options: { readonly text: string; readonly maxLength: number }): TextField;
  /** Called after `visible`, `fullscreen` or `safeArea` have changed. */
  onChange: (() => void) | null;
  disconnect(): void;
}

/** The picture of one game on its page. */
export class DisplayState {
  readonly page: Page;
  readonly resized = new Signal<void>();
  readonly shown = new Signal<boolean>();
  /** The one object that everything has that needs the size of the picture. */
  readonly #size: { -readonly [K in keyof FittedPicture]: FittedPicture[K] };
  #visible: boolean;
  #area = '';

  constructor(size: FittedPicture, page: Page) {
    this.#size = size;
    this.page = page;
    this.#visible = page.visible;
    this.#area = JSON.stringify(page.safeArea);
  }

  get width(): number {
    return this.#size.width;
  }

  get height(): number {
    return this.#size.height;
  }

  /** Gives the picture another size. Returns whether it is another one, and then `resized` is due. */
  resize({ width, height, fill }: FittedPicture): boolean {
    if (width === this.width && height === this.height && fill === this.#size.fill) return false;
    Object.assign(this.#size, { width, height, fill });
    this.page.measure();
    this.#area = JSON.stringify(this.page.safeArea);
    return true;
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
  /** Pixels of the game's resolution. It changes with the screen if the project's aspect is adaptive. */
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

/** Letters that some system doesn't allow in the name of a file. */
const NOT_IN_NAMES = /[\\/:*?"<>|\p{Cc}]/gu;

async function openFile(endings: readonly string[] = []): Promise<PlayerFile | null> {
  const plain = endings.map((ending) => ending.trim().replace(/^\*?\./, '').toLowerCase());
  const wrong = plain.find((ending) => !/^\w[\w.-]*$/.test(ending));
  if (wrong !== undefined) throw new Error(`“${wrong}” is no ending of a file. One is “.csv”`);
  const file = await page().openFile(plain);
  return file && { ...file, text: () => new TextDecoder().decode(file.bytes) };
}

async function saveFile(name: string, data: string | Uint8Array): Promise<boolean> {
  const plain = name.replace(NOT_IN_NAMES, '_').replace(/^[. ]+|[. ]+$/g, '');
  return page().saveFile(plain === '' ? 'file' : plain, typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data));
}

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
  openFile,
  saveFile,
});
