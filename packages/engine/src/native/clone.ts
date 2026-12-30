import { decodeUtf8, encodeUtf8 } from './utf8.ts';

/**
 * Writes values as bytes, for `structuredClone` and for saved games: all that browsers copy that way, apart from
 * what only a page has. What is in a value twice, or in itself, is so again when it is read.
 *
 * Each value begins with a letter that says what it is. Numbers are little-endian.
 */
const LAYOUTS = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array, DataView };
type LayoutName = keyof typeof LAYOUTS;
const ERRORS = { Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError };

const tagOf = (value: object): string => Object.prototype.toString.call(value).slice(8, -1);

class Writer {
  #bytes = new Uint8Array(256);
  #view = new DataView(this.#bytes.buffer);
  #length = 0;
  readonly #known = new Map<object, number>();

  /** Gives where the bytes go. It may replace `#bytes` and `#view`, so it has to run before they are read. */
  #room(count: number): number {
    const at = this.#length;
    this.#length += count;
    if (this.#length > this.#bytes.length) {
      const larger = new Uint8Array(Math.max(this.#length, 2 * this.#bytes.length));
      larger.set(this.#bytes.subarray(0, at));
      this.#bytes = larger;
      this.#view = new DataView(larger.buffer);
    }
    return at;
  }

  #mark(letter: string): void {
    const at = this.#room(1);
    this.#bytes[at] = letter.charCodeAt(0);
  }

  #count(count: number): void {
    const at = this.#room(4);
    this.#view.setUint32(at, count, true);
  }

  #number(number: number): void {
    const at = this.#room(8);
    this.#view.setFloat64(at, number, true);
  }

  #copy(bytes: Uint8Array): void {
    this.#count(bytes.length);
    const at = this.#room(bytes.length);
    this.#bytes.set(bytes, at);
  }

  #text(text: string): void {
    this.#copy(encodeUtf8(text));
  }

  write(value: unknown): void {
    switch (typeof value) {
      case 'undefined':
        return this.#mark('u');
      case 'boolean':
        return this.#mark(value ? 't' : 'f');
      case 'number':
        this.#mark('n');
        return this.#number(value);
      case 'string':
        // A half of a pair of characters would be lost in UTF-8.
        if (value.isWellFormed()) {
          this.#mark('s');
          return this.#text(value);
        }
        this.#mark('w');
        return this.#copy(new Uint8Array(Uint16Array.from({ length: value.length }, (_, i) => value.charCodeAt(i)).buffer));
      case 'bigint':
        this.#mark('i');
        return this.#text(String(value));
      case 'object':
        if (value === null) return this.#mark('0');
        return this.#object(value);
      default:
        throw new TypeError(`${typeof value === 'symbol' ? String(value) : typeof value === 'function' ? value.name || 'A function' : 'This'} could not be cloned`);
    }
  }

  #object(value: object): void {
    const known = this.#known.get(value);
    if (known !== undefined) {
      this.#mark('=');
      return this.#count(known);
    }
    this.#known.set(value, this.#known.size);
    const tag = tagOf(value);
    if (value instanceof Date) {
      this.#mark('d');
      this.#number(value.getTime());
    } else if (value instanceof RegExp) {
      this.#mark('r');
      this.#text(value.source);
      this.#text(value.flags);
    } else if (value instanceof Map) {
      const entries = [...value];
      this.#mark('m');
      this.#count(entries.length);
      for (const [key, each] of entries) {
        this.write(key);
        this.write(each);
      }
    } else if (value instanceof Set) {
      const entries = [...value];
      this.#mark('S');
      this.#count(entries.length);
      for (const each of entries) this.write(each);
    } else if (value instanceof ArrayBuffer) {
      this.#mark('b');
      this.#copy(new Uint8Array(value));
    } else if (ArrayBuffer.isView(value)) {
      this.#mark('v');
      this.#text(value instanceof DataView ? 'DataView' : tag);
      this.#count(value.byteOffset);
      this.#count(value instanceof DataView ? value.byteLength : (value as Uint8Array).length);
      this.write(value.buffer);
    } else if (value instanceof Number || value instanceof String || value instanceof Boolean) {
      this.#mark('o');
      this.write(value.valueOf());
    } else if (value instanceof Error) {
      const { name, message, stack = '', cause } = value;
      this.#mark('e');
      this.#text(name in ERRORS ? name : 'Error');
      this.#text(message);
      this.#text(stack);
      this.write(cause);
    } else if (value instanceof WeakMap || value instanceof WeakSet || value instanceof WeakRef || value instanceof Promise) {
      throw new TypeError(`#<${tag}> could not be cloned`);
    } else {
      const keys = Object.keys(value);
      this.#mark(Array.isArray(value) ? 'a' : '{');
      if (Array.isArray(value)) this.#count(value.length);
      this.#count(keys.length);
      for (const key of keys) {
        this.#text(key);
        this.write((value as Record<string, unknown>)[key]);
      }
    }
  }

  get bytes(): Uint8Array<ArrayBuffer> {
    return this.#bytes.slice(0, this.#length);
  }
}

class Reader {
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  #at = 0;
  readonly #known: unknown[] = [];

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  #next(count: number): number {
    const at = this.#at;
    this.#at += count;
    if (this.#at > this.#bytes.length) throw new RangeError('What was saved is damaged');
    return at;
  }

  #count(): number {
    return this.#view.getUint32(this.#next(4), true);
  }

  #number(): number {
    return this.#view.getFloat64(this.#next(8), true);
  }

  #copy(): Uint8Array<ArrayBuffer> {
    const count = this.#count();
    const at = this.#next(count);
    return this.#bytes.slice(at, at + count) as Uint8Array<ArrayBuffer>;
  }

  #text(): string {
    const count = this.#count();
    const at = this.#next(count);
    const bytes = this.#bytes.subarray(at, at + count);
    // Decoding leaves out this mark at the start of a file, but here it is a part of the text.
    return (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? '\ufeff' : '') + decodeUtf8(bytes);
  }

  /** What is inside may refer to it, so it is known before that is read. */
  #keep<T>(value: T): T {
    this.#known.push(value);
    return value;
  }

  read(): any {
    const letter = String.fromCharCode(this.#bytes[this.#next(1)]!);
    switch (letter) {
      case 'u':
        return undefined;
      case 't':
        return true;
      case 'f':
        return false;
      case '0':
        return null;
      case 'n':
        return this.#number();
      case 's':
        return this.#text();
      case 'w':
        return Array.from(new Uint16Array(this.#copy().buffer), (code) => String.fromCharCode(code)).join('');
      case 'i':
        return BigInt(this.#text());
      case '=':
        return this.#known[this.#count()];
      case 'd':
        return this.#keep(new Date(this.#number()));
      case 'r':
        return this.#keep(new RegExp(this.#text(), this.#text()));
      case 'b':
        return this.#keep(this.#copy().buffer);
      case 'm': {
        const map = this.#keep(new Map());
        for (let left = this.#count(); left > 0; left--) map.set(this.read(), this.read());
        return map;
      }
      case 'S': {
        const set = this.#keep(new Set());
        for (let left = this.#count(); left > 0; left--) set.add(this.read());
        return set;
      }
      case 'v': {
        const place = this.#known.push(null) - 1;
        const layout = LAYOUTS[this.#text() as LayoutName] as new (buffer: ArrayBuffer, offset: number, length: number) => ArrayBufferView;
        const [offset, length] = [this.#count(), this.#count()];
        return (this.#known[place] = new layout(this.read(), offset, length));
      }
      case 'o': {
        const place = this.#known.push(null) - 1;
        return (this.#known[place] = Object(this.read()));
      }
      case 'e': {
        const type = ERRORS[this.#text() as keyof typeof ERRORS] ?? Error;
        const error = this.#keep(new type(this.#text()));
        const stack = this.#text();
        if (stack !== '') Object.defineProperty(error, 'stack', { value: stack, configurable: true, writable: true });
        const cause = this.read();
        if (cause !== undefined) error.cause = cause;
        return error;
      }
      case 'a':
      case '{': {
        const result = this.#keep(letter === 'a' ? new Array(this.#count()) : {}) as Record<string, unknown>;
        for (let left = this.#count(); left > 0; left--) {
          const key = this.#text();
          const value: unknown = this.read();
          // `__proto__` must stay an ordinary name.
          Object.defineProperty(result, key, { value, configurable: true, enumerable: true, writable: true });
        }
        return result;
      }
      default:
        throw new RangeError('What was saved is damaged');
    }
  }
}

export function toBytes(value: unknown): Uint8Array<ArrayBuffer> {
  const writer = new Writer();
  writer.write(value);
  return writer.bytes;
}

export const fromBytes = (bytes: Uint8Array): unknown => new Reader(bytes).read();

export const clone = <T>(value: T): T => (typeof value === 'object' || typeof value === 'function' ? (fromBytes(toBytes(value)) as T) : value);
