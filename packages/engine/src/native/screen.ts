import type { Rect } from '../math.ts';
import { fitPicture, placeInBox } from '../runtime/aspect.ts';
import { fitInside } from '../runtime/canvas-size.ts';
import type { Page } from '../runtime/display.ts';
import type { GamepadState } from '../runtime/input/gamepad.ts';
import type { GameScreen, ScreenOptions } from '../runtime/screen.ts';
import type { Edges } from '../runtime/sprite.ts';
import { eventKind, type NativeEvent } from './calls.ts';
import { NativeField } from './field.ts';
import { codeOf } from './keys.ts';
import { nativeWindow, windowChanged } from './page.ts';

const NO_EDGES: Edges = Object.freeze({ left: 0, top: 0, right: 0, bottom: 0 });
const POINTERS = ['mouse', 'touch', 'pen'] as const;
/** From here on, a button of a gamepad counts as pressed, as in browsers. */
const PRESSED = 0.5;

/** What the player holds down. Events before the game starts count too. */
let connected: NativeScreen | null = null;
const page = { focused: true, visible: true, online: true };

/** Connects a game to the window. There is one of both. */
export function connectNative(options: ScreenOptions): GameScreen {
  return (connected = new NativeScreen(options));
}

class NativeScreen implements GameScreen {
  readonly page: Page;
  readonly #options: ScreenOptions;
  readonly #pads: (GamepadState | null)[] = [];
  #resize: Parameters<GameScreen['follow']>[0] | null = null;
  #field: NativeField | null = null;
  /** Letters that keys give while a text field is open belong to that. */
  #cursor = '';

  constructor(options: ScreenOptions) {
    this.#options = options;
    const setCursor = (cursor: string): void => {
      if (cursor === this.#cursor) return;
      this.#cursor = cursor;
      nativeCursor(cursor);
    };
    const getCursor = (): string => this.#cursor;
    this.page = {
      onChange: null,
      get visible() {
        return page.visible;
      },
      get fullscreen() {
        return nativeWindow.fullscreen;
      },
      async setFullscreen(on) {
        nativeFullscreen(on ? 1 : 0);
        return true;
      },
      get orientation() {
        return nativeWindow.width >= nativeWindow.height ? 'landscape' : 'portrait';
      },
      safeArea: NO_EDGES,
      measure() {},
      touch: nativeAsk('touch') !== 0,
      languages: nativeAsk('languages').split(',').filter((name) => name !== ''),
      reducedMotion: nativeAsk('reducedMotion') !== 0,
      get online() {
        return page.online;
      },
      get cursor() {
        return getCursor();
      },
      set cursor(cursor) {
        setCursor(cursor);
      },
      vibrate: (seconds) => nativeRumble(-1, 1, 1, Math.max(seconds, 0)),
      openUrl: (url) => nativeOpenUrl(new URL(url, 'https://game.invalid/').href),
      copyText: async (text) => nativeCopy(text) === 1,
      openFile: (endings) => askForFile(() => globalThis.nativeOpenFile?.(endings.join())),
      saveFile: async (name, bytes) => (await askForFile(() => globalThis.nativeSaveFile?.(name, bytes))) !== null,
      openField: (field) => this.#openField(field),
      disconnect: () => {
        if (connected === this) connected = null;
      },
    };
    if (this.page.touch) options.input.device = 'touch';
  }

  #openField(options: { readonly text: string; readonly maxLength: number }): NativeField {
    this.#field?.leave();
    const place = ({ x, y, width, height }: Rect): void => {
      const { left, top, scale } = placeInBox({ left: 0, top: 0, ...nativeWindow }, this.#options.picture);
      nativeTyping(1, left + x * scale, top + y * scale, width * scale, height * scale);
    };
    const field = new NativeField(options, place, (closed) => {
      if (this.#field !== closed) return;
      this.#field = null;
      nativeTyping(0, 0, 0, 0, 0);
    });
    nativeTyping(1, 0, 0, 0, 0);
    return (this.#field = field);
  }

  follow(resize: Parameters<GameScreen['follow']>[0]): void {
    this.#resize = resize;
    this.#fit();
  }

  #fit(): void {
    const { width, height } = nativeWindow;
    // A window that is made small has no size. The picture keeps the last one until it is back.
    if (this.#resize === null || width < 1 || height < 1) return;
    const picture = fitPicture({ width, height }, this.#options.rules);
    const size = picture.fill === undefined ? fitInside(width, height, picture.width / picture.height) : { width, height };
    this.#resize(size.width, size.height, picture);
  }

  poll(): void {
    this.#options.input.setGamepads(this.#pads);
  }

  disconnect(): void {
    this.#resize = null;
    this.#field = null;
    if (connected === this) connected = null;
  }

  // Events

  key(code: string, down: boolean, time: number): void {
    const { input } = this.#options;
    // The letters go into the text field, but the game still hears that a key is let go.
    if (this.#field !== null && down) return;
    if (code !== '') input.setKey(code, down, time);
  }

  type(text: string): void {
    this.#field?.type(text);
  }

  edit(code: string, shift: boolean, command: boolean): void {
    this.#field?.press(code, shift, command);
  }

  point(id: number, kind: number, x: number, y: number, buttons: number, time: number): void {
    const { input, picture } = this.#options;
    const { left, top, scale } = placeInBox({ left: 0, top: 0, ...nativeWindow }, picture);
    input.width = picture.width;
    input.setPointer(id, POINTERS[kind] ?? 'mouse', (x - left) / scale, (y - top) / scale, buttons, time);
  }

  leave(id: number): void {
    this.#options.input.exitPointer(id);
  }

  wheel(pixels: number): void {
    this.#options.input.turnWheel(pixels);
  }

  gamepad(index: number, on: boolean, name: string, values: readonly number[]): void {
    while (this.#pads.length <= index) this.#pads.push(null);
    this.#pads[index] = !on ? null : {
      id: name,
      mapping: 'standard',
      buttons: values.slice(0, 17).map((value) => ({ value, pressed: value >= PRESSED })),
      axes: values.slice(17),
      timestamp: nativeNow(),
      vibrationActuator: {
        playEffect: async (_type, { duration, strongMagnitude, weakMagnitude }) =>
          nativeRumble(index, strongMagnitude, weakMagnitude, duration / 1000),
      },
    };
    // The buttons count from now on, and not only from the next frame.
    if (page.focused) this.poll();
  }

  changed(kind: number): void {
    const { input } = this.#options;
    if (kind === eventKind.resize) this.#fit();
    if ((kind === eventKind.focus && !page.focused) || (kind === eventKind.visible && !page.visible)) input.releaseAll();
    if (kind === eventKind.focus) return;
    this.page.onChange?.();
  }
}

type ChosenFile = Awaited<ReturnType<Page['openFile']>>;
/** Waits for what the player chooses. There is one dialog at a time. */
let answerFile: ((file: ChosenFile) => void) | null = null;

/** Gives null if the player chooses nothing. Runtimes of one's own may have no dialogs. */
async function askForFile(ask: () => number | undefined): Promise<ChosenFile> {
  if (answerFile !== null) return null;
  const answer = new Promise<ChosenFile>((resolve) => { answerFile = resolve; });
  if (ask()) return answer;
  answerFile = null;
  console.warn('This runtime can’t ask the player for a file');
  return null;
}

function takeFile(on: boolean, name: string, length: number): void {
  const answer = answerFile;
  answerFile = null;
  if (!on) return answer?.(null);
  const bytes = new Uint8Array(length);
  nativeTakeFile(bytes);
  answer?.({ name, bytes });
}

/** Takes an event from the runtime. */
export function takeEvent(...[kind, time, on, code, x, y, width, height, , pointer, buttons, shift, command, text, length]: NativeEvent): void {
  switch (kind) {
    case eventKind.resize:
      nativeWindow.width = width;
      nativeWindow.height = height;
      windowChanged();
      break;
    case eventKind.fullscreen:
      nativeWindow.fullscreen = on !== 0;
      break;
    case eventKind.focus:
      page.focused = on !== 0;
      break;
    case eventKind.visible:
      page.visible = on !== 0;
      break;
    case eventKind.online:
      page.online = on !== 0;
      return;
    case eventKind.file:
      return takeFile(on !== 0, text, length);
    case eventKind.key:
      return connected?.key(codeOf(code), on !== 0, time);
    case eventKind.text:
      return connected?.type(text);
    case eventKind.edit:
      return connected?.edit(codeOf(code), shift !== 0, command !== 0);
    case eventKind.pointer:
      return connected?.point(pointer, code, x, y, buttons, time);
    case eventKind.pointerLeave:
      return connected?.leave(pointer);
    case eventKind.wheel:
      return connected?.wheel(y);
    default:
      return;
  }
  connected?.changed(kind);
}

export const takeGamepad = (index: number, on: number, name: string, ...values: number[]): void =>
  connected?.gamepad(index, on !== 0, name, values);
