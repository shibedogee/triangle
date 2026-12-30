/** What browsers call the keys (`KeyboardEvent.code`), by the numbers that USB gives to their places. */
const NAMES: readonly (readonly [first: number, names: string])[] = [
  [0x04, 'KeyA KeyB KeyC KeyD KeyE KeyF KeyG KeyH KeyI KeyJ KeyK KeyL KeyM KeyN KeyO KeyP KeyQ KeyR KeyS KeyT KeyU KeyV KeyW KeyX KeyY KeyZ'],
  [0x1e, 'Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0'],
  [0x28, 'Enter Escape Backspace Tab Space Minus Equal BracketLeft BracketRight Backslash Backslash Semicolon Quote Backquote Comma Period Slash CapsLock'],
  [0x3a, 'F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 PrintScreen ScrollLock Pause Insert Home PageUp Delete End PageDown'],
  [0x4f, 'ArrowRight ArrowLeft ArrowDown ArrowUp NumLock NumpadDivide NumpadMultiply NumpadSubtract NumpadAdd NumpadEnter'],
  [0x59, 'Numpad1 Numpad2 Numpad3 Numpad4 Numpad5 Numpad6 Numpad7 Numpad8 Numpad9 Numpad0 NumpadDecimal IntlBackslash ContextMenu Power NumpadEqual'],
  [0x68, 'F13 F14 F15 F16 F17 F18 F19 F20 F21 F22 F23 F24'],
  [0x7f, 'AudioVolumeMute AudioVolumeUp AudioVolumeDown'],
  [0x85, 'NumpadComma'],
  [0x87, 'IntlRo KanaMode IntlYen Convert NonConvert'],
  [0x90, 'Lang1 Lang2 Lang3 Lang4 Lang5'],
  [0xe0, 'ControlLeft ShiftLeft AltLeft MetaLeft ControlRight ShiftRight AltRight MetaRight'],
];

const CODES = new Map(NAMES.flatMap(([first, names]) => names.split(' ').map((name, index) => [first + index, name] as const)));

/** '' for a key that browsers have no name for. */
export const codeOf = (usage: number): string => CODES.get(usage) ?? '';
