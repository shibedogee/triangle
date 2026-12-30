import { expect, test } from 'vitest';
import { clone, fromBytes, toBytes } from '../../src/native/clone.ts';
import { decodeUtf8, encodeUtf8 } from '../../src/native/utf8.ts';

test('copies everything that browsers copy', () => {
  const buffer = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
  const value = {
    nothing: [undefined, null, true, false, 0, -0, NaN, Infinity, 1.5, 12345678901234567890n, -3n],
    texts: ['', 'Grüße 👋', '\ud83d', '\ufeffmark', 'a\0b'],
    sparse: Object.assign(new Array(4), { 2: 'two' }),
    date: new Date(1234567890123),
    noDate: new Date(NaN),
    pattern: /a(b)+/giu,
    map: new Map<unknown, unknown>([['a', 1], [{ key: 1 }, new Set([1, 'two'])]]),
    views: [new Uint16Array(buffer, 2, 2), new DataView(buffer, 1, 3), new Float32Array([0.5]), new BigInt64Array([-1n])],
    boxed: [Object(1), Object('text'), Object(false)],
  };
  expect(clone(value)).toStrictEqual(structuredClone(value));
  expect(Object.is((clone(value).nothing as number[])[5], -0)).toBe(true);
  expect(clone('text')).toBe('text');
});

test('what is in a value twice or in itself is so in the copy too', () => {
  const shared = { name: 'shared' };
  const buffer = new ArrayBuffer(8);
  const value: Record<string, unknown> = { one: shared, two: shared, bytes: new Uint8Array(buffer), words: new Uint32Array(buffer), last: shared };
  value.self = value;
  value.map = new Map([['value', value]]);
  const copy = clone(value) as any;
  expect(copy.one).not.toBe(shared);
  expect(copy.one).toBe(copy.two);
  expect(copy.last).toBe(copy.one);
  expect(copy.self).toBe(copy);
  expect(copy.map.get('value')).toBe(copy);
  expect(copy.words.buffer).toBe(copy.bytes.buffer);
});

test('errors keep their kind, their text and their cause', () => {
  const copy = clone(new RangeError('Too far', { cause: { by: 3 } }));
  expect(copy).toBeInstanceOf(RangeError);
  expect([copy.message, copy.cause]).toEqual(['Too far', { by: 3 }]);
  class Own extends Error {
    override name = 'Own';
  }
  expect(clone(new Own('Mine')).constructor).toBe(Error);
});

test('objects of a class become plain, and `__proto__` is a name like others', () => {
  class Point {
    x = 1;
    get twice(): number {
      return 2 * this.x;
    }
  }
  expect(Object.getPrototypeOf(clone(new Point()))).toBe(Object.prototype);
  const odd = JSON.parse('{ "__proto__": { "evil": true } }') as Record<string, unknown>;
  const copy = clone(odd) as { evil?: boolean };
  expect(copy.evil).toBeUndefined();
  expect(Object.keys(copy)).toEqual(['__proto__']);
});

test('what can’t be copied is an error, as in browsers', () => {
  for (const value of [() => 1, { inside: [Symbol('one')] }, new WeakMap(), Promise.resolve()]) expect(() => clone(value)).toThrow('could not be cloned');
});

test('damaged bytes are an error and not a wrong value', () => {
  const bytes = toBytes({ name: 'text', list: [1, 2, 3] });
  for (let length = 0; length < bytes.length; length++) expect(() => fromBytes(bytes.subarray(0, length))).toThrow(RangeError);
  expect(() => fromBytes(new Uint8Array([1]))).toThrow('damaged');
});

test('texts are the same bytes as in browsers', () => {
  for (const text of ['', 'abc', 'Grüße', '€', '👋🏽', '\ud83d', '\udc4b', '\ud83dx', '\udc4b\ud83d', 'x'.repeat(10_000) + '👋'.repeat(9000)]) {
    expect(encodeUtf8(text)).toEqual(new Uint8Array(new TextEncoder().encode(text)));
    expect(decodeUtf8(encodeUtf8(text))).toBe(text.toWellFormed());
  }
});

test('bytes that aren’t UTF-8 are read as in browsers', () => {
  let seed = 7;
  const pick = (count: number): number => (seed = (seed * 16807) % 2147483647) % count;
  // Mostly bytes that begin or go on with something.
  const kinds = [0x41, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc2, 0xdf, 0xe0, 0xe1, 0xed, 0xef, 0xbb, 0xf0, 0xf1, 0xf4, 0xf5, 0xff];
  for (let run = 0; run < 3000; run++) {
    const bytes = Uint8Array.from({ length: pick(8) }, () => kinds[pick(kinds.length)]!);
    expect(decodeUtf8(bytes), String(bytes)).toBe(new TextDecoder().decode(bytes));
  }
});
