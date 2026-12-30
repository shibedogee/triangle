import { clone } from './clone.ts';
import { fetchFile, NativeBlob } from './files.ts';
import { matchMedia, NativeSearchParams, nativeLocation } from './page.ts';
import * as turns from './turns.ts';
import { NativeUrl } from './url.ts';
import { decodeUtf8, encodeUtf8 } from './utf8.ts';

/** What the engine and scripts expect of the place that they run in, and JavaScript itself doesn't have. */

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function atob(text: string): string {
  const letters = text.replaceAll(/[\t\n\f\r ]/g, '').replace(/={1,2}$/, '');
  let result = '';
  let bits = 0;
  let count = 0;
  for (const letter of letters) {
    const value = LETTERS.indexOf(letter);
    if (value < 0) throw new TypeError('The text isn’t base64');
    bits = ((bits << 6) | value) & 0xffff;
    count += 6;
    if (count >= 8) result += String.fromCharCode((bits >> (count -= 8)) & 0xff);
  }
  return result;
}

function btoa(text: string): string {
  let result = '';
  for (let i = 0; i < text.length; i += 3) {
    const bytes = [0, 1, 2].map((k) => text.charCodeAt(i + k));
    if (bytes.some((byte) => byte > 255)) throw new TypeError('The text has characters that aren’t a byte');
    const bits = ((bytes[0]! || 0) << 16) | ((bytes[1]! || 0) << 8) | (bytes[2]! || 0);
    const left = text.length - i;
    result += [18, 12, 6, 0].map((shift, k) => (k > left ? '=' : LETTERS[(bits >> shift) & 63]!)).join('');
  }
  return result;
}

class NativeTextEncoder {
  readonly encoding = 'utf-8';
  encode = (text = ''): Uint8Array => encodeUtf8(String(text));
}

class NativeTextDecoder {
  readonly encoding = 'utf-8';

  constructor(name = 'utf-8') {
    if (!/^utf-?8$/i.test(name)) throw new RangeError(`Only UTF-8 can be read here, and not ${name}`);
  }

  decode(bytes?: ArrayBuffer | ArrayBufferView): string {
    if (bytes === undefined) return '';
    return decodeUtf8(ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes));
  }
}

/** A value as a console shows it. */
export function describe(value: unknown, depth = 0): string {
  if (typeof value === 'string') return depth === 0 ? value : JSON.stringify(value);
  if (typeof value === 'function') return `[function ${value.name || '(without a name)'}]`;
  if (typeof value !== 'object' || value === null) return typeof value === 'bigint' ? `${value}n` : String(value);
  if (value instanceof Error) {
    const { stack = '', message, cause } = value;
    const text = stack.includes(message) ? stack : `${value.name}: ${message}${stack === '' ? '' : `\n${stack}`}`;
    return cause === undefined ? text : `${text}\nbecause of ${describe(cause, depth + 1)}`;
  }
  const { name = '' } = (value.constructor ?? {}) as { readonly name?: string };
  if (depth > 2) return Array.isArray(value) ? '[…]' : `${name} {…}`;
  const inside = (each: unknown): string => describe(each, depth + 1);
  const list = (parts: readonly string[], most = 100): string => [...parts.slice(0, most), ...(parts.length > most ? [`… ${parts.length - most} more`] : [])].join(', ');
  if (Array.isArray(value)) return `[${list(value.slice(0, 101).map(inside))}]`;
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return `${name} [${list(Array.from(value as Uint8Array).slice(0, 101).map(String))}]`;
  if (value instanceof Map) return `Map {${list([...value].map(([key, each]) => `${inside(key)} => ${inside(each)}`))}}`;
  if (value instanceof Set) return `Set {${list([...value].map(inside))}}`;
  if (value instanceof Date) return value.toISOString();
  const entries = Object.entries(value).map(([key, each]) => `${key}: ${inside(each)}`);
  return `${name === 'Object' || name === '' ? '' : `${name} `}{${entries.length === 0 ? '' : ` ${list(entries)} `}}`;
}

const write = (level: number) => (...values: readonly unknown[]): void => nativeLog(level, values.map((value) => describe(value)).join(' '));

const counts = new Map<string, number>();
const console = {
  debug: write(0),
  log: write(1),
  info: write(1),
  warn: write(2),
  error: write(3),
  trace: write(0),
  dir: write(1),
  table: write(1),
  group: write(1),
  groupCollapsed: write(1),
  groupEnd: (): void => {},
  assert: (isTrue: unknown, ...values: readonly unknown[]): void => { if (!isTrue) write(3)('Assertion failed:', ...values); },
  count(label = 'default'): void {
    counts.set(label, (counts.get(label) ?? 0) + 1);
    write(1)(`${label}: ${counts.get(label)}`);
  },
};

const nothing = (): void => {};

export function installGlobals(): void {
  const { now, setTimeout, setInterval, clearTimeout, requestAnimationFrame, cancelAnimationFrame } = turns;
  Object.assign(globalThis, {
    ...{ setTimeout, setInterval, clearTimeout, clearInterval: clearTimeout, requestAnimationFrame, cancelAnimationFrame },
    window: globalThis,
    self: globalThis,
    // Nothing happens to a page here. What the runtime tells comes through `screen.ts`.
    ...{ addEventListener: nothing, removeEventListener: nothing },
    console,
    performance: { now, timeOrigin: Date.now() - now(), mark: nothing, measure: nothing },
    ...{ atob, btoa, structuredClone: clone, fetch: fetchFile },
    ...{ matchMedia, location: nativeLocation, URLSearchParams: NativeSearchParams },
    ...{ URL: NativeUrl, Blob: NativeBlob, TextEncoder: NativeTextEncoder, TextDecoder: NativeTextDecoder },
    queueMicrotask: (run: () => void) => void Promise.resolve().then(run).catch(turns.report),
  });
}
