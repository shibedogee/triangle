import { lettersOf } from '../runtime/text-block.ts';
import type { TextField } from '../runtime/display.ts';

/** The keys that leave a text field or say that it is done. */
const LEAVING = new Map([['Enter', 'Enter'], ['NumpadEnter', 'Enter'], ['Escape', 'Escape'], ['Tab', 'Tab'], ['ArrowUp', 'ArrowUp'], ['ArrowDown', 'ArrowDown']]);

const isWord = (letter: string): boolean => /[\p{L}\p{N}_]/u.test(letter);

/** What the player types into, with the keys that browsers have for it. */
export class NativeField implements TextField {
  readonly #maxLength: number;
  readonly #ended: (field: NativeField) => void;
  readonly #placed: (bounds: Parameters<TextField['place']>[0]) => void;
  #text: string;
  /** The end of the selection that stays, and the one that moves. */
  #anchor: number;
  #cursor: number;
  #keys: string[] = [];

  constructor(
    { text, maxLength }: { readonly text: string; readonly maxLength: number },
    placed: (bounds: Parameters<TextField['place']>[0]) => void,
    ended: (field: NativeField) => void,
  ) {
    this.#maxLength = maxLength;
    this.#text = text;
    this.#anchor = this.#cursor = text.length;
    this.#placed = placed;
    this.#ended = ended;
  }

  get text(): string {
    return this.#text;
  }

  set text(text: string) {
    this.#text = text;
    this.#anchor = this.#cursor = text.length;
  }

  get selection(): readonly [number, number] {
    return [Math.min(this.#anchor, this.#cursor), Math.max(this.#anchor, this.#cursor)];
  }

  set selection([from, to]: readonly [number, number]) {
    const inside = (place: number): number => Math.min(Math.max(place, 0), this.#text.length);
    this.#anchor = inside(from);
    this.#cursor = inside(to);
  }

  takeKeys(): readonly string[] {
    return this.#keys.splice(0);
  }

  place(bounds: Parameters<TextField['place']>[0]): void {
    this.#placed(bounds);
  }

  close(): void {
    this.#ended(this);
  }

  /** What the player has typed or pasted, instead of what is chosen. */
  type(typed: string): void {
    const [from, to] = this.selection;
    const room = this.#maxLength - (this.#text.length - (to - from));
    let text = '';
    // The field has only one line.
    for (const letter of lettersOf(typed.replaceAll(/[\r\n\t]+/g, ' '))) {
      if (text.length + letter.length > room) break;
      text += letter;
    }
    this.#replace(from, to, text);
  }

  #replace(from: number, to: number, text: string): void {
    this.#text = this.#text.slice(0, from) + text + this.#text.slice(to);
    this.#anchor = this.#cursor = from + text.length;
  }

  leave(): void {
    this.#keys.push('Escape');
  }

  /** `code` is as in `KeyboardEvent`. `command` is Ctrl, or Command on a Mac. */
  press(code: string, shift: boolean, command: boolean): void {
    const leaving = LEAVING.get(code);
    if (leaving !== undefined) {
      this.#keys.push(leaving === 'Tab' && shift ? 'BackTab' : leaving);
      return;
    }
    const [from, to] = this.selection;
    const isChosen = from < to;
    switch (code) {
      case 'ArrowLeft':
        return this.#move(isChosen && !shift ? from : this.#step(-1, command), shift);
      case 'ArrowRight':
        return this.#move(isChosen && !shift ? to : this.#step(1, command), shift);
      case 'Home':
        return this.#move(0, shift);
      case 'End':
        return this.#move(this.#text.length, shift);
      case 'Backspace':
        return isChosen ? this.#replace(from, to, '') : this.#replace(this.#step(-1, command), this.#cursor, '');
      case 'Delete':
        return isChosen ? this.#replace(from, to, '') : this.#replace(this.#cursor, this.#step(1, command), '');
      case 'KeyA':
        if (command) this.selection = [0, this.#text.length];
        return;
      case 'KeyC':
        if (command && isChosen) nativeCopy(this.#text.slice(from, to));
        return;
      case 'KeyX':
        if (!command || !isChosen) return;
        nativeCopy(this.#text.slice(from, to));
        this.#replace(from, to, '');
    }
  }

  #move(to: number, extends_: boolean): void {
    this.#cursor = to;
    if (!extends_) this.#anchor = to;
  }

  /** Where one letter or word further is. */
  #step(direction: 1 | -1, byWord: boolean): number {
    const letters = lettersOf(direction > 0 ? this.#text.slice(this.#cursor) : this.#text.slice(0, this.#cursor));
    if (direction < 0) letters.reverse();
    let count = Math.min(letters.length, 1);
    if (byWord) {
      count = 0;
      while (count < letters.length && !isWord(letters[count]!)) count++;
      while (count < letters.length && isWord(letters[count]!)) count++;
    }
    return this.#cursor + direction * letters.slice(0, count).join('').length;
  }
}
