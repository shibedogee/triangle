import type { GamepadState, InputState } from './input.ts';

/** What the input needs of the browser's `window`. */
export interface InputWindow extends EventTarget {
  readonly document: EventTarget & { readonly hidden: boolean; hasFocus(): boolean };
  readonly navigator: { getGamepads?(): readonly (GamepadState | null)[] };
}

export interface InputConnection {
  /** Reads the gamepads, which have no events for their buttons and sticks. */
  poll(): void;
  disconnect(): void;
}

type KeyEvent = Pick<
  KeyboardEvent,
  'code' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey' | 'target' | 'preventDefault'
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

/** Feeds the keys and gamepads of a page to the game's input. */
export function connectInput(input: InputState, window: InputWindow): InputConnection {
  const { document, navigator } = window;
  const listeners = new AbortController();
  const { signal } = listeners;

  window.addEventListener(
    'keydown',
    (event) => {
      const key = event as Event & KeyEvent;
      if (!input.isBound(key.code) || isTextField(key.target) || isShortcut(key, input)) return;
      key.preventDefault();
      // A key that was held while the focus came back repeats too, but nobody pressed it.
      if (!key.repeat) input.setKey(key.code, true);
    },
    { signal },
  );
  window.addEventListener(
    'keyup',
    (event) => {
      const { code } = event as Event & KeyEvent;
      // macOS doesn't tell of keys that are let go while Command is held.
      if (code.startsWith('Meta')) input.releaseAll();
      else input.setKey(code, false);
    },
    { signal },
  );
  const release = (): void => input.releaseAll();
  window.addEventListener('blur', release, { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) release();
    },
    { signal },
  );

  return {
    poll() {
      if (input.usesGamepad && document.hasFocus()) {
        input.setGamepads(navigator.getGamepads?.() ?? []);
      }
    },
    disconnect() {
      listeners.abort();
    },
  };
}
