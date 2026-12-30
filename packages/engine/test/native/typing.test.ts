import { afterEach, expect, test, vi } from 'vitest';
import { NativeField } from '../../src/native/field.ts';
import { codeOf } from '../../src/native/keys.ts';

afterEach(() => vi.unstubAllGlobals());

const field = (text = '', maxLength = 100): NativeField => new NativeField({ text, maxLength }, () => {}, () => {});

test('types where the cursor is, and instead of what is chosen', () => {
  const name = field('Hello');
  name.press('ArrowLeft', false, false);
  name.type('XY');
  expect([name.text, name.selection]).toEqual(['HellXYo', [6, 6]]);
  name.press('Home', true, false);
  name.type('J');
  expect([name.text, name.selection]).toEqual(['Jo', [1, 1]]);
});

test('moves and deletes by letters as people see them, and by words', () => {
  const name = field('one two 👋🏽');
  name.press('Backspace', false, false);
  expect(name.text).toBe('one two ');
  name.press('ArrowLeft', false, true);
  expect(name.selection).toEqual([4, 4]);
  name.press('Backspace', false, true);
  expect(name.text).toBe('two ');
  name.press('Delete', false, false);
  expect(name.text).toBe('wo ');
  name.press('End', false, false);
  name.press('Delete', false, false);
  expect(name.text).toBe('wo ');
});

test('an arrow without Shift goes to the side of what was chosen', () => {
  const name = field('abcdef');
  name.selection = [4, 1];
  name.press('ArrowRight', false, false);
  expect(name.selection).toEqual([4, 4]);
  name.selection = [1, 4];
  name.press('ArrowLeft', false, false);
  expect(name.selection).toEqual([1, 1]);
  name.press('ArrowRight', true, false);
  name.press('ArrowRight', true, false);
  expect(name.selection).toEqual([1, 3]);
});

test('copies, cuts and chooses all', () => {
  const copied = vi.fn();
  vi.stubGlobal('nativeCopy', copied);
  const name = field('abc');
  name.press('KeyC', false, true);
  expect(copied).not.toHaveBeenCalled();
  name.press('KeyA', false, true);
  name.press('KeyC', false, true);
  name.press('KeyX', false, false);
  expect(name.text).toBe('abc');
  name.press('KeyX', false, true);
  expect([name.text, copied.mock.calls]).toEqual(['', [['abc'], ['abc']]]);
});

test('takes no more than fits, no half letters and no second line', () => {
  const name = field('ab', 5);
  name.type('c👋👋');
  expect(name.text).toBe('abc👋');
  const lines = field();
  lines.type('one\r\ntwo');
  expect(lines.text).toBe('one two');
});

test('tells which keys leave it', () => {
  const name = field('a');
  for (const [code, shift] of [['Enter', false], ['Tab', true], ['Tab', false], ['KeyB', false]] as const) name.press(code, shift, false);
  name.leave();
  expect(name.takeKeys()).toEqual(['Enter', 'BackTab', 'Tab', 'Escape']);
  expect(name.takeKeys()).toEqual([]);
});

test('keys have the names of browsers', () => {
  // From the table of USB: A, 1, Enter, F12, up, 0 on the number pad, left Ctrl.
  expect([0x04, 0x1e, 0x28, 0x45, 0x52, 0x62, 0xe0, 0x31, 0x64].map(codeOf)).toEqual(['KeyA', 'Digit1', 'Enter', 'F12', 'ArrowUp', 'Numpad0', 'ControlLeft', 'Backslash', 'IntlBackslash']);
  expect(codeOf(0)).toBe('');
});
