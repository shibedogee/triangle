import { type FittedPicture, placeInBox } from '../aspect.ts';
import type { GamepadState } from './gamepad.ts';
import type { InputState } from './input.ts';
import type { PointerKind } from './pointer.ts';

/** What the input needs of the browser's `window`. */
export interface InputWindow extends EventTarget {
  readonly document: EventTarget & { readonly hidden: boolean; hasFocus(): boolean };
  readonly navigator: {
    getGamepads?(): readonly (GamepadState | null)[];
    /** Only Chrome and Edge have it. */
    readonly keyboard?: { getLayoutMap?(): Promise<ReadonlyMap<string, string>> };
  };
  matchMedia?(query: string): { readonly matches: boolean };
}

/** Where the game is shown. */
export interface InputScreen {
  readonly canvas: HTMLCanvasElement;
  /** Pixels of the game's resolution. It can change. */
  readonly size: FittedPicture;
  /** With `focus`, keys count only while the canvas has it. Default `page`. */
  readonly keys?: 'page' | 'focus';
}

export interface InputConnection {
  /** Reads the gamepads, which have no events for their buttons and sticks. */
  poll(): void;
  disconnect(): void;
}

type KeyEvent = Pick<
  KeyboardEvent,
  'code' | 'repeat' | 'timeStamp' | 'ctrlKey' | 'metaKey' | 'altKey' | 'target' | 'preventDefault'
>;

const MODIFIERS = [
  ['ctrlKey', 'Control'],
  ['metaKey', 'Meta'],
  ['altKey', 'Alt'],
] as const;

/** Whether the player is typing or choosing something in a form of the page. */
function isTextField(target: EventTarget | null): boolean {
  const { tagName, isContentEditable } = (target ?? {}) as Partial<HTMLElement>;
  return isContentEditable === true || /^(input|textarea|select)$/i.test(tagName ?? '');
}

/** Whether a key is part of a shortcut like Ctrl+R, unless the game uses that modifier itself. */
function isShortcut(event: KeyEvent, input: InputState): boolean {
  return MODIFIERS.some(
    ([flag, key]) => event[flag] && !input.isBound(`${key}Left`) && !input.isBound(`${key}Right`),
  );
}

/** Feeds the keys, pointers and gamepads of a page to the game's input. */
export function connectInput(input: InputState, window: InputWindow, screen: InputScreen | null = null): InputConnection {
  const { document, navigator } = window;
  const listeners = new AbortController();
  const { signal } = listeners;
  const onlyFrom = screen?.keys === 'focus' ? screen.canvas : null;

  window.addEventListener(
    'keydown',
    (event) => {
      const key = event as Event & KeyEvent;
      if (onlyFrom !== null && key.target !== onlyFrom) return;
      if (isTextField(key.target) || isShortcut(key, input)) return;
      if (input.isBound(key.code)) key.preventDefault();
      // A key that was held while the focus came back repeats too, but nobody pressed it.
      if (!key.repeat) input.setKey(key.code, true, key.timeStamp);
    },
    { signal },
  );
  window.addEventListener(
    'keyup',
    (event) => {
      const { code, timeStamp } = event as Event & KeyEvent;
      // macOS doesn't tell of keys that are let go while Command is held.
      if (code.startsWith('Meta')) input.releaseAll();
      else input.setKey(code, false, timeStamp);
    },
    { signal },
  );
  const release = (): void => input.releaseAll();
  window.addEventListener('blur', release, { signal });
  onlyFrom?.addEventListener('blur', release, { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) release();
    },
    { signal },
  );
  if (screen !== null) connectPointers(input, screen, signal);
  if (window.matchMedia?.('(hover: none)').matches) input.device = 'touch';
  navigator.keyboard
    ?.getLayoutMap?.()
    // Pages inside other pages may not ask. English names do as well.
    .then((names) => (input.keyNames = names), () => {});

  /** Whether the browser lets the page read gamepads. */
  let allowed = navigator.getGamepads !== undefined;
  /** Returns whether there is one. */
  const readPads = (): boolean => {
    if (!allowed || !document.hasFocus()) return false;
    try {
      const pads = navigator.getGamepads!();
      input.setGamepads(pads);
      return pads.some((pad) => pad !== null);
    } catch {
      allowed = false;
      return false;
    }
  };
  let next: ReturnType<typeof setTimeout> | undefined;
  /** Reads them until the next frame too, or it would only know of the last press before it. */
  const readOn = (times: number): void => {
    next = setTimeout(() => {
      if (readPads() && times > 1) readOn(times - 1);
    }, PAD_WAIT);
  };
  return {
    poll() {
      clearTimeout(next);
      if (readPads() && input.usesEvents) readOn(MOST_READS);
    },
    disconnect() {
      clearTimeout(next);
      listeners.abort();
    },
  };
}

/** Milliseconds between two looks at the gamepads. Browsers don't know their buttons much better. */
const PAD_WAIT = 4;
/** How many looks a frame gets. A game that stands still has no more frames, and reads nothing. */
const MOST_READS = 8;

/** How many pixels the wheel means by one step, for each of its units: pixels, lines and pages. */
const WHEEL_UNITS = [1, 100 / 3, 800];

function connectPointers(input: InputState, { canvas, size }: InputScreen, signal: AbortSignal): void {
  // Otherwise the browser scrolls and zooms the page, and selects its text.
  canvas.style.touchAction = 'none';
  canvas.style.userSelect = 'none';

  /** The picture is in the middle of the canvas's box if that has another shape. */
  const place = (event: PointerEvent): readonly [number, number] => {
    const { left, top, scale } = placeInBox(canvas.getBoundingClientRect(), size);
    return scale > 0 ? [(event.clientX - left) / scale, (event.clientY - top) / scale] : [0, 0];
  };
  const listen = <K extends keyof HTMLElementEventMap>(type: K, act: (event: HTMLElementEventMap[K]) => void): void =>
    canvas.addEventListener(type, act as EventListener, { signal, passive: false });

  const update = (event: PointerEvent, buttons = event.buttons): void => {
    const [x, y] = place(event);
    input.width = size.width;
    input.setPointer(event.pointerId, event.pointerType as PointerKind, x, y, buttons, event.timeStamp);
  };
  listen('pointerdown', (event) => {
    // So that the game hears when the button is let go beside the canvas.
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is gone already, or was made up by a test.
    }
    update(event);
  });
  listen('pointermove', (event) => update(event));
  listen('pointerup', (event) => update(event));
  listen('pointercancel', (event) => update(event, 0));
  listen('pointerleave', (event) => input.exitPointer(event.pointerId));
  listen('contextmenu', (event) => event.preventDefault());
  listen('wheel', (event) => {
    if (!input.usesWheel && !input.scrolls) return;
    event.preventDefault();
    input.turnWheel(event.deltaY * (WHEEL_UNITS[event.deltaMode] ?? 1));
  });
}
