/**
 * What scripts ask the page of a game for, as far as a window has an answer too. This is only for scripts: the engine asks
 * its `Platform`. `ONLY_IN_BROWSERS` of `@triangle/scripts` has the names that native games go without.
 */
import { GAME } from './files.ts';
import { attempt } from './turns.ts';

/** The window, as the runtime told of it last. */
export const nativeWindow = { width: nativeAsk('width'), height: nativeAsk('height'), fullscreen: nativeAsk('fullscreen') !== 0 };

const isTouched = (): boolean => nativeAsk('touch') !== 0;

/** What a feature of a media query is now, as the word that stands for it. The first one is what it is without a word. */
const FEATURES: Readonly<Record<string, () => string>> = {
  pointer: () => (isTouched() ? 'coarse' : 'fine'),
  'any-pointer': () => (isTouched() ? 'coarse' : 'fine'),
  hover: () => (isTouched() ? 'none' : 'hover'),
  'any-hover': () => (isTouched() ? 'none' : 'hover'),
  'prefers-reduced-motion': () => (nativeAsk('reducedMotion') === 0 ? 'no-preference' : 'reduce'),
  orientation: () => (nativeWindow.width > nativeWindow.height ? 'landscape' : 'portrait'),
};
/** The words that mean that there is nothing of it. */
const NOTHING = ['none', 'no-preference'];

/** Null if nobody knows here. */
function hasFeature(text: string): boolean | null {
  const [, name = '', value] = /^\(\s*([a-z-]+)\s*(?::\s*([\w.-]+)\s*)?\)$/.exec(text) ?? [];
  const [, side, size] = /^(min|max)-(width|height)$/.exec(name) ?? [];
  if (side !== undefined) {
    const [, pixels] = /^([\d.]+)px$/.exec(value ?? '') ?? [];
    if (pixels === undefined) return null;
    const now = nativeWindow[size as 'width' | 'height'];
    return side === 'min' ? now >= Number(pixels) : now <= Number(pixels);
  }
  if (!Object.hasOwn(FEATURES, name)) return null;
  const now = FEATURES[name]!();
  return value === undefined ? !NOTHING.includes(now) : now === value;
}

function isTrue(query: string): boolean {
  return query.toLowerCase().split(',').some((one) => {
    const [, turned, rest = ''] = /^(not\s+|only\s+)?(.*)$/s.exec(one.trim())!;
    const parts = rest.split(/\s+and\s+/).map((part) => (part === '' || part === 'all' || part === 'screen' ? true : /^[a-z]+$/.test(part) ? false : hasFeature(part)));
    return !parts.includes(null) && parts.every(Boolean) !== (turned?.startsWith('not') === true);
  });
}

type Listener = (event: { readonly media: string; readonly matches: boolean }) => void;

/** Those that somebody listens to, with what they were last. */
const heard = new Map<NativeQuery, boolean>();

class NativeQuery {
  readonly media: string;
  readonly #listeners = new Set<Listener>();
  #onchange: Listener | null = null;

  constructor(media: string) {
    this.media = media;
  }

  get matches(): boolean {
    return isTrue(this.media);
  }

  get onchange(): Listener | null {
    return this.#onchange;
  }

  set onchange(listener: Listener | null) {
    this.#onchange = listener;
    this.#listen();
  }

  addEventListener(_type: 'change', listener: Listener): void {
    this.#listeners.add(listener);
    this.#listen();
  }

  removeEventListener(_type: 'change', listener: Listener): void {
    this.#listeners.delete(listener);
    this.#listen();
  }

  #listen(): void {
    if (this.#listeners.size === 0 && this.#onchange === null) heard.delete(this);
    else if (!heard.has(this)) heard.set(this, this.matches);
  }

  tell(): void {
    const { media, matches } = this;
    if (heard.get(this) === matches) return;
    heard.set(this, matches);
    for (const listener of [...this.#listeners, ...(this.#onchange === null ? [] : [this.#onchange])]) attempt(() => listener({ media, matches }));
  }
}

export const matchMedia = (query: string): NativeQuery => new NativeQuery(query);

/** Has to be called when `nativeWindow` is another size. */
export function windowChanged(): void {
  for (const query of [...heard.keys()]) query.tell();
}

/** There is no page that somebody could give anything along to, so what comes after the path is empty. */
export const nativeLocation = Object.freeze({
  ...{ href: GAME, origin: GAME.replace(/\/$/, ''), protocol: 'game:', host: 'files', hostname: 'files', port: '', pathname: '/', search: '', hash: '' },
  toString: () => GAME,
});

const read = (text: string): string => {
  const plain = text.replaceAll('+', ' ');
  try {
    return decodeURIComponent(plain);
  } catch {
    // Browsers leave what isn't a character as it is.
    return plain.replace(/(?:%[\da-f]{2})+/gi, (bytes) => {
      try {
        return decodeURIComponent(bytes);
      } catch {
        return bytes;
      }
    });
  }
};
const write = (text: string): string =>
  encodeURIComponent(text).replace(/[!'()~]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`).replaceAll('%20', '+');

/** The parts of a query, as `URLSearchParams` of a browser. */
export class NativeSearchParams {
  #parts: [name: string, value: string][];

  constructor(from: string | Iterable<readonly [string, string]> | Readonly<Record<string, string>> = '') {
    if (typeof from === 'string') {
      this.#parts = from.replace(/^\?/, '').split('&').filter((part) => part !== '').map((part) => {
        const at = part.indexOf('=');
        return at < 0 ? [read(part), ''] : [read(part.slice(0, at)), read(part.slice(at + 1))];
      });
    } else this.#parts = [...(Symbol.iterator in from ? (from as Iterable<readonly [string, string]>) : Object.entries(from))].map(([name, value]) => [String(name), String(value)]);
  }

  get size(): number {
    return this.#parts.length;
  }

  get(name: string): string | null {
    return this.#parts.find(([each]) => each === name)?.[1] ?? null;
  }

  getAll(name: string): string[] {
    return this.#parts.filter(([each]) => each === name).map(([, value]) => value);
  }

  has(name: string): boolean {
    return this.get(name) !== null;
  }

  append(name: string, value: string): void {
    this.#parts.push([name, String(value)]);
  }

  set(name: string, value: string): void {
    const at = this.#parts.findIndex(([each]) => each === name);
    if (at < 0) return this.append(name, value);
    this.#parts = this.#parts.filter(([each], index) => index <= at || each !== name);
    this.#parts[at] = [name, String(value)];
  }

  delete(name: string): void {
    this.#parts = this.#parts.filter(([each]) => each !== name);
  }

  forEach(run: (value: string, name: string) => void): void {
    for (const [name, value] of this) run(value, name);
  }

  *entries(): IterableIterator<[string, string]> {
    for (const [name, value] of this.#parts) yield [name, value];
  }

  *keys(): IterableIterator<string> {
    for (const [name] of this.#parts) yield name;
  }

  *values(): IterableIterator<string> {
    for (const [, value] of this.#parts) yield value;
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }

  toString(): string {
    return this.#parts.map(([name, value]) => `${write(name)}=${write(value)}`).join('&');
  }
}
